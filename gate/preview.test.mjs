import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRepository, writeList } from '../testing/pending-repository.mjs';
import { readAfterMerge, readDiff } from './preview.mjs';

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
  assert.deepEqual(await preview(t, () => {}, (at) => rm(at('specs', 'pending.json'))), { normal: true, content: '', tests: [] });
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
  await writeFile(at('picture'), Buffer.from([0, 1, 2]));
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
  assert.deepEqual(short, ['.empty 0', 'link 1', 'module 1', 'odd\t\n"name 1', 'picture 0', 'src/gone 20 removed', 'src/new 0', 'src/old 0 removed', 'src/shared 23']);
  const diff = await readDiff({ address, base, sha });
  assert.match(diff, /\+hidden/); // Whatever .gitattributes says.
  assert.match(diff, /rename from src\/old/);
  assert.doesNotMatch(diff, /later/);
  // A commit that GitHub no longer gives: nothing is read elsewhere.
  await assert.rejects(readDiff({ address, base, sha: '1'.repeat(40) }));
});
