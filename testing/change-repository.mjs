// A small repository with a change on a branch, to see what a check says of it. For tests only.

import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A repository with these files on main, then a commit of a branch. null removes a file, a function does anything else. */
export async function changeRepository(t, before, after) {
  const folder = await mkdtemp(join(tmpdir(), 'chain-'));
  t.after(() => rm(folder, { recursive: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder, encoding: 'utf8' }).trim();
  const commit = async (files) => {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(folder, path)), { recursive: true });
      if (content === null) await rm(join(folder, path));
      else if (typeof content === 'function') await content(join(folder, path));
      else await writeFile(join(folder, path), content);
    }
    git('add', '-A');
    git('commit', '--quiet', '-m', 'x');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '-b', 'main');
  const base = await commit({ 'README.md': 'a\n', ...before });
  git('switch', '--quiet', '-c', 'claude/x');
  return { folder, git, base, sha: await commit(after), commit };
}
