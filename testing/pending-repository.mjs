// A real repository on disk, where main and a branch each change the list of pending tests. For tests only.

import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** @param {(at: (...path: string[]) => string, git: Function) => unknown} branch, main: what each side does to the files. */
export async function createRepository(t, branch, main = () => {}, start = []) {
  const folder = await mkdtemp(join(tmpdir(), 'pending-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder, encoding: 'utf8', stdio: 'pipe' }).trim();
  const at = (...path) => join(folder, ...path);
  const commit = async (change) => {
    await change(at, git);
    git('add', '.');
    git('commit', '--quiet', '--allow-empty', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '-b', 'main');
  await commit(async () => {
    await mkdir(at('specs'));
    await writeList(at, start);
  });
  git('switch', '--quiet', '-c', 'work');
  const sha = await commit(branch);
  git('switch', '--quiet', 'main');
  return { address: folder, sha, base: await commit(main) };
}

export const writeList = (at, titles) => writeFile(at('specs', 'pending.json'), `${JSON.stringify(titles, null, 2)}\n`);
