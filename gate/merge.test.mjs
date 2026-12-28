import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { merge } from './merge.mjs';

/** A real repository on disk, with a main branch and the branch of a pull request. */
async function createRepository() {
  const folder = await mkdtemp(join(tmpdir(), 'repository-'));
  const remote = join(folder, 'remote.git');
  const local = join(folder, 'local');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const here = (...args) => git('-C', local, ...args);
  git('init', '--quiet', '--bare', '-b', 'main', remote);
  git('init', '--quiet', '-b', 'main', local);
  here('remote', 'add', 'origin', remote);
  const commit = async (file, content) => {
    await writeFile(join(local, file), content);
    here('add', '.');
    here('commit', '--quiet', '-m', file);
    return here('rev-parse', 'HEAD');
  };
  const base = await commit('a.txt', 'one\n');
  here('push', '--quiet', 'origin', 'main');
  here('switch', '--quiet', '-c', 'claude/x');
  const sha = await commit('b.txt', 'two\n');
  here('push', '--quiet', 'origin', 'claude/x');
  here('switch', '--quiet', 'main');
  return { remote, here, commit, base, sha, head: () => git('--git-dir', remote, 'log', '-1', '--format=%P|%s', 'main') };
}
const shared = { key: 'key', hostKeys: [], message: 'feat: x (#7)\n\nCloses #4' };

test('merges the checked commit into main', async () => {
  const { remote, base, sha, head } = await createRepository();
  assert.equal(await merge({ ...shared, address: remote, base, sha }), true);
  assert.equal(head(), `${base} ${sha}|feat: x (#7)`);
});

test('refuses to merge when main is no longer what was checked', async () => {
  const { remote, base, sha, here, commit, head } = await createRepository();
  await commit('c.txt', 'three\n');
  here('push', '--quiet', 'origin', 'main');
  const before = head();
  assert.equal(await merge({ ...shared, address: remote, base, sha }), false);
  assert.equal(head(), before);
});
