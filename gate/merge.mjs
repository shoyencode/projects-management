// Merges with the gate's own key. A ruleset refuses every other way to change main, even for the owner.

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** @returns {Promise<boolean>} false when main is no longer the commit that was checked. */
export async function merge({ address, key, hostKeys, base, sha, message }) {
  const folder = await mkdtemp(join(tmpdir(), 'merge-'));
  const path = (name) => join(folder, name).replaceAll('\\', '/');
  try {
    await writeFile(join(folder, 'key'), key.endsWith('\n') ? key : `${key}\n`, { mode: 0o600 });
    await writeFile(join(folder, 'hosts'), hostKeys.map((hostKey) => `github.com ${hostKey}\n`).join(''));
    const env = {
      ...process.env,
      GIT_SSH_COMMAND: `ssh -i "${path('key')}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="${path('hosts')}"`,
      GIT_AUTHOR_NAME: 'gate', GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
      GIT_COMMITTER_NAME: 'gate', GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
    };
    const git = (...args) => execFileSync('git', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('clone', '--quiet', address, join(folder, 'repo'));
    const here = ['-C', join(folder, 'repo')];
    if (git(...here, 'rev-parse', 'origin/main') !== base) return false;
    git(...here, 'checkout', '--quiet', '-B', 'main', base);
    // A real merge commit, so that GitHub shows the pull request as merged.
    git(...here, 'merge', '--quiet', '--no-ff', '-m', message.trim(), sha);
    try {
      git(...here, 'push', '--quiet', 'origin', 'main');
    } catch (error) {
      if (/fetch first|non-fast-forward|cannot lock ref/.test(error.stderr)) return false;
      throw error;
    }
    return true;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
