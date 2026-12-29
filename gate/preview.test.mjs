import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRepository, writeList } from '../testing/pending-repository.mjs';
import { readAfterMerge, readForReview } from './preview.mjs';
import { examine } from './rules.mjs';

const path = 'specs/pending.json';
const TITLES = ['A', 'B', 'C', 'D', 'E', 'F'];

async function preview(t, branch, main) {
  const { address, base, sha } = await createRepository(t, branch, main, TITLES);
  const { files, ...rest } = await readAfterMerge({ address, base, sha, path });
  return rest;
}

/** The list after main and the branch each rewrote it, from the same start. */
async function merge(t, main, branch) {
  const { conflict, content } = await preview(t, (at) => writeList(at, branch), (at) => writeList(at, main));
  return conflict ? 'conflict' : JSON.parse(content);
}

test('a title that only main removed does not come back', async (t) => {
  assert.deepEqual(await merge(t, ['A', 'B', 'C'], TITLES), ['A', 'B', 'C']);
  assert.deepEqual(await merge(t, ['A', 'B', 'C', 'D', 'E'], ['B', 'C', 'D', 'E', 'F']), ['B', 'C', 'D', 'E']);
});

test('a title that the branch adds, or moves to save it from main, is still there', async (t) => {
  assert.deepEqual(await merge(t, ['A', 'B', 'C', 'D', 'E'], ['new', ...TITLES]), ['new', 'A', 'B', 'C', 'D', 'E']);
  assert.ok((await merge(t, ['A', 'B', 'C', 'D', 'F'], ['E', ...TITLES])).includes('E'));
});

test('says when the two sides conflict', async (t) => {
  assert.equal(await merge(t, ['A', 'B', 'C'], [...TITLES, 'new']), 'conflict');
});

test('only reads a normal file, in a normal folder', async (t) => {
  assert.deepEqual(await preview(t, (at) => chmod(at(path), 0o755)), { normal: false });
  // A submodule in place of the folder.
  const submodule = async (at, git) => {
    await rm(at('specs'), { recursive: true });
    git('rm', '--quiet', '-r', '--cached', 'specs');
    git('init', '--quiet', at('specs'));
    git('-C', at('specs'), 'commit', '--quiet', '--allow-empty', '-m', 'inside');
  };
  assert.deepEqual(await preview(t, submodule), { normal: false });
});

test('a list that main deleted is empty', async (t) => {
  assert.deepEqual(await preview(t, () => {}, (at) => rm(at('specs', 'pending.json'))), { normal: true, content: '', testsBefore: [], tests: [] });
});

test('gives the programs and the links of specs/', async (t) => {
  const { tests } = await preview(t, async (at) => {
    await mkdir(at('specs', 'pages'));
    await writeFile(at('specs', 'pages', 'é.spec.ts'), 'one');
    await writeFile(at('specs', 'help.mjs'), 'two');
    await writeFile(at('specs', 'odd\t\n"name.spec.ts'), 'four');
    await writeFile(at('specs', 'picture.png'), 'three');
    await symlink('../docs/home.ts', at('specs', 'home.spec.ts'));
  });
  assert.deepEqual(tests, [{ path: 'specs/help.mjs', content: 'two' }, { path: 'specs/home.spec.ts' }, { path: 'specs/odd\t\n"name.spec.ts', content: 'four' }, { path: 'specs/pages/é.spec.ts', content: 'one' }]);
});

test('lists every file that the merge changes, and shows it whole to the reviewer', async (t) => {
  const start = async (at) => {
    await mkdir(at('src'));
    await writeFile(at('src', '.gitattributes'), '* -diff\n');
    for (const name of ['old', 'gone', 'shared']) await writeFile(at('src', name), `${name}\n`.repeat(20));
  };
  const { address, base: first } = await createRepository(t, () => {}, start);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: address, encoding: 'utf8' }).trim();
  const at = (...path) => join(address, ...path);
  const commit = () => { git('add', '.'); git('commit', '--quiet', '-m', 'change'); return git('rev-parse', 'HEAD'); };
  git('switch', '--quiet', '-c', 'change');
  await rename(at('src', 'old'), at('src', 'new'));
  await rm(at('src', 'gone'));
  await writeFile(at('src', 'shared'), 'hidden\n'.repeat(3));
  await writeFile(at('odd\t\n"name'), 'one\n');
  await writeFile(at('.empty'), '');
  await writeFile(at('picture.PNG'), Buffer.from([0, 1, 2]));
  await symlink('src', at('link'));
  git('init', '--quiet', at('module'));
  git('-C', at('module'), 'commit', '--quiet', '--allow-empty', '-m', 'inside');
  const sha = commit();
  git('switch', '--quiet', '-f', 'main');
  await rm(at('module'), { recursive: true }); // Git leaves it there.
  await writeFile(at('later'), 'only main has it\n');
  const base = commit();
  assert.notEqual(base, first);

  const { files } = await readAfterMerge({ address, base, sha, path });
  const short = files.map((file) => `${file.path} ${file.lines}${file.removed ? ' removed' : ''}`).sort();
  assert.deepEqual(short, ['.empty 0', 'link 1', 'module 1', 'odd\t\n"name 1', 'picture.PNG 0', 'src/gone 20 removed', 'src/new 0', 'src/old 0 removed', 'src/shared 23']);
  const { diff } = await readForReview({ address, base, sha });
  assert.match(diff, /\+hidden/); // Whatever .gitattributes says.
  assert.match(diff, /rename from src\/old/);
  assert.doesNotMatch(diff, /later/);
  // A commit that GitHub no longer gives: nothing is read elsewhere.
  await assert.rejects(readForReview({ address, base, sha: '1'.repeat(40) }));
});

const PROGRAM = `// \0\n${'run();\n'.repeat(600)}`;
const DESCRIPTION = 'Closes #4\n\n## Verified\nAll.\n\n## Not verified\nNothing.\n';

/** What the owner is asked, then what the reviewer gets. */
async function judge(t, branch, main) {
  const commits = await createRepository(t, branch, main);
  const { files } = await readAfterMerge({ ...commits, path });
  const { sensitive } = examine({ files, description: DESCRIPTION, pendingBefore: [], pendingAfter: [], testsBefore: [], tests: [], codeowners: '', robot: false, maxLines: 400 });
  return { files, sensitive, ...(await readForReview(commits)) };
}

test('a program with a null character counts all its lines, and is shown', async (t) => {
  const { files, sensitive, diff } = await judge(t, async (at) => {
    await writeFile(at('b.ts'), PROGRAM);
    await writeFile(at('c.data'), PROGRAM);
  });
  assert.deepEqual(files.map(({ path, lines }) => [path, lines]), [['b.ts', 601], ['c.data', 601]]);
  assert.deepEqual(sensitive, ['1202 changed lines, over the limit of 400']);
  assert.equal(diff.match(/^\+run\(\);$/gm).length, 1200);
  assert.ok(!diff.includes('\0'));
});

/** What the gate reads when a branch changes a file that main already has. */
async function change(t, [name, content], ...command) {
  const { address, base } = await createRepository(t, () => {}, (at) => writeFile(at(name), content));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: address, encoding: 'utf8' }).trim();
  git(...command);
  git('commit', '--quiet', '-m', 'change');
  const commits = { address, base, sha: git('rev-parse', 'HEAD') };
  return { ...(await readAfterMerge({ ...commits, path })), ...(await readForReview(commits)) };
}

test('an image renamed into a program counts as a new file, and is shown', async (t) => {
  for (const name of ['logo.ts', 'png']) {
    const { files, diff } = await change(t, ['logo.png', PROGRAM], 'mv', 'logo.png', name);
    assert.deepEqual(files, [{ path: 'logo.png', lines: 0, removed: true }, { path: name, lines: 601, removed: false }]);
    assert.match(diff, /^\+run\(\);$/m);
  }
});

test('images, fonts, sounds and videos keep counting no line', async (t) => {
  const names = ['a.HEIC', 'b.icns', 'c.woff2', 'd.flac', 'e.mov'];
  const { files } = await judge(t, async (at) => { for (const name of names) await writeFile(at(name), PROGRAM); });
  assert.deepEqual(files.map(({ path, lines }) => [path, lines]), names.map((name) => [name, 0]));
});

test('a large file can be deleted', async (t) => {
  const { files } = await change(t, ['large.zip', Buffer.alloc(70 * 2 ** 20, 'x')], 'rm', '--quiet', 'large.zip');
  assert.deepEqual(files, [{ path: 'large.zip', lines: 1, removed: true }]);
});

test('the copy for the reviewer holds every file as merged, whatever .gitattributes says', async (t) => {
  const contents = { 'hidden.ts': 'one\n', 'id.ts': '$Id$ $Format:%H$\n', 'end.ts': 'two\n', 'folder/in.ts': 'three\n' };
  const { archive } = await judge(t, async (at, git) => {
    await mkdir(at('src', 'folder'), { recursive: true });
    for (const [name, content] of Object.entries(contents)) await writeFile(at('src', name), content);
    git('add', '.');
    await writeFile(at('src', '.gitattributes'), 'hidden.ts export-ignore\nfolder export-ignore\nid.ts ident export-subst\nend.ts text eol=crlf\n');
  }, (at) => writeFile(at('later.ts'), 'main moved on\n'));
  const read = (name) => execFileSync('tar', ['-xzO', `code/${name}`], { input: archive, encoding: 'utf8' });
  for (const [name, content] of Object.entries(contents)) assert.equal(read(`src/${name}`), content, name);
  assert.equal(read('later.ts'), 'main moved on\n');
});
