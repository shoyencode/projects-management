import assert from 'node:assert/strict';
import { chmod, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createRepository, writeList } from '../testing/pending-repository.mjs';
import { readAfterMerge } from './preview.mjs';

const path = 'specs/pending.json';
const TITLES = ['A', 'B', 'C', 'D', 'E', 'F'];

async function preview(t, branch, main) {
  const { address, base, sha } = await createRepository(t, branch, main, TITLES);
  return readAfterMerge({ address, base, sha, path });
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
