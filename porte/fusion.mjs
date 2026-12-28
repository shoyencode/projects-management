// Merges with the gate's own key. A ruleset refuses every other way to change main, even for the owner.

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** @returns {Promise<boolean>} false when main is no longer the commit that was checked. */
export async function fusionner({ adresse, cle, hotes, base, sha, message }) {
  const dossier = await mkdtemp(join(tmpdir(), 'fusion-'));
  const chemin = (nom) => join(dossier, nom).replaceAll('\\', '/');
  try {
    await writeFile(join(dossier, 'cle'), cle.endsWith('\n') ? cle : `${cle}\n`, { mode: 0o600 });
    await writeFile(join(dossier, 'hotes'), hotes.map((hote) => `github.com ${hote}\n`).join(''));
    const env = {
      ...process.env,
      GIT_SSH_COMMAND: `ssh -i "${chemin('cle')}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="${chemin('hotes')}"`,
      GIT_AUTHOR_NAME: 'porte', GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
      GIT_COMMITTER_NAME: 'porte', GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
    };
    const git = (...args) => execFileSync('git', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('clone', '--quiet', adresse, join(dossier, 'repo'));
    const ici = ['-C', join(dossier, 'repo')];
    if (git(...ici, 'rev-parse', 'origin/main') !== base) return false;
    git(...ici, 'checkout', '--quiet', '-B', 'main', base);
    // A real merge commit, so that GitHub shows the pull request as merged.
    git(...ici, 'merge', '--quiet', '--no-ff', '-m', message.trim(), sha);
    try {
      git(...ici, 'push', '--quiet', 'origin', 'main');
    } catch (error) {
      if (/fetch first|non-fast-forward|cannot lock ref/.test(error.stderr)) return false;
      throw error;
    }
    return true;
  } finally {
    await rm(dossier, { recursive: true, force: true });
  }
}
