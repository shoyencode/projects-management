import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readAfterMerge } from './preview.mjs';

const PATH = 'specs/pending.json';
const TITLES = ['A', 'B', 'C', 'D', 'E', 'F'];

/** A repository whose main and branch each rewrite the list, from the same start. */
async function preview(t, main, branch) {
  const folder = await mkdtemp(join(tmpdir(), 'preview-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = async (titles) => {
    await writeFile(join(folder, PATH), `${JSON.stringify(titles, null, 2)}\n`);
    git('add', '.');
    git('commit', '--quiet', '--allow-empty', '-m', 'list');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '-b', 'main');
  await mkdir(join(folder, 'specs'));
  await commit(TITLES);
  git('checkout', '--quiet', '-b', 'work');
  const sha = await commit(branch);
  git('checkout', '--quiet', 'main');
  const base = await commit(main);
  const text = await readAfterMerge({ address: folder, base, sha, path: PATH });
  return text && JSON.parse(text);
}

test('a title that only main removed does not come back', async (t) => {
  assert.deepEqual(await preview(t, ['A', 'B', 'C'], TITLES), ['A', 'B', 'C']);
  assert.deepEqual(await preview(t, ['A', 'B', 'C', 'D', 'E'], ['B', 'C', 'D', 'E', 'F']), ['B', 'C', 'D', 'E']);
});

test('a title that the branch adds, or moves to save it from main, is still there', async (t) => {
  assert.deepEqual(await preview(t, ['A', 'B', 'C', 'D', 'E'], ['new', ...TITLES]), ['new', 'A', 'B', 'C', 'D', 'E']);
  assert.ok((await preview(t, ['A', 'B', 'C', 'D', 'F'], ['E', ...TITLES])).includes('E'));
});

test('says when the two sides conflict', async (t) => {
  assert.equal(await preview(t, ['A', 'B', 'C'], [...TITLES, 'new']), null);
});
