import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fusionner } from './fusion.mjs';

/** A real repository on disk, with a main branch and the branch of a pull request. */
async function depot() {
  const dossier = await mkdtemp(join(tmpdir(), 'depot-'));
  const distant = join(dossier, 'distant.git');
  const local = join(dossier, 'local');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const ici = (...args) => git('-C', local, ...args);
  git('init', '--quiet', '--bare', '-b', 'main', distant);
  git('init', '--quiet', '-b', 'main', local);
  ici('remote', 'add', 'origin', distant);
  const valider = async (fichier, contenu) => {
    await writeFile(join(local, fichier), contenu);
    ici('add', '.');
    ici('commit', '--quiet', '-m', fichier);
    return ici('rev-parse', 'HEAD');
  };
  const base = await valider('a.txt', 'un\n');
  ici('push', '--quiet', 'origin', 'main');
  ici('switch', '--quiet', '-c', 'claude/x');
  const sha = await valider('b.txt', 'deux\n');
  ici('push', '--quiet', 'origin', 'claude/x');
  ici('switch', '--quiet', 'main');
  return { distant, ici, valider, base, sha, tete: () => git('--git-dir', distant, 'log', '-1', '--format=%P|%s', 'main') };
}
const commun = { cle: 'clé', hotes: [], message: 'feat: x (#7)\n\nCloses #4' };

test('merges the checked commit into main', async () => {
  const { distant, base, sha, tete } = await depot();
  assert.equal(await fusionner({ ...commun, adresse: distant, base, sha }), true);
  assert.equal(tete(), `${base} ${sha}|feat: x (#7)`);
});

test('refuses to merge when main is no longer what was checked', async () => {
  const { distant, base, sha, ici, valider, tete } = await depot();
  await valider('c.txt', 'trois\n');
  ici('push', '--quiet', 'origin', 'main');
  const avant = tete();
  assert.equal(await fusionner({ ...commun, adresse: distant, base, sha }), false);
  assert.equal(tete(), avant);
});
