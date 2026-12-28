// Asks Claude to review a pull request. It can only read, and never sees any secret but its own sign-in.

import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const texte = { type: 'string' };
export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'problemes', 'sensible', 'raison', 'resume'],
  properties: {
    verdict: { type: 'string', enum: ['ok', 'a-corriger'] },
    problemes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['fichier', 'ligne', 'probleme', 'preuve', 'correction'],
        properties: { fichier: texte, ligne: { type: 'integer' }, probleme: texte, preuve: texte, correction: texte },
      },
    },
    sensible: { type: 'boolean' },
    raison: texte,
    resume: texte,
  },
};

/** Tells a used-up quota, which only needs time, from a real failure. */
export function lireReponse(stdout, stderr = '') {
  let reponse;
  try {
    reponse = JSON.parse(stdout);
  } catch {
    return { erreur: (stderr || stdout || 'aucune réponse').trim().slice(0, 300) };
  }
  if (reponse.is_error) {
    const message = String(reponse.result ?? '');
    return /\blimit\b|\b429\b/i.test(message) ? { quota: message.slice(0, 200) } : { erreur: message.slice(0, 300) || 'erreur inconnue' };
  }
  const avis = reponse.structured_output;
  if (!avis) return { erreur: 'réponse sans verdict' };
  // The verdict must match the list, whatever the model wrote.
  return { ...avis, verdict: avis.problemes.length > 0 ? 'a-corriger' : 'ok' };
}

/** A symbolic link in the reviewed code could lead the reviewer to the files of the runner. */
export async function supprimerLiens(dossier) {
  const entries = await readdir(dossier, { recursive: true, withFileTypes: true });
  await Promise.all(entries.filter((entry) => entry.isSymbolicLink()).map((entry) => rm(join(entry.parentPath, entry.name))));
}

export async function relire({ archive, mission, description, diff }, { modele, effort, claudeCode }) {
  const dossier = await mkdtemp(join(tmpdir(), 'relecture-'));
  await mkdir(join(dossier, 'code'));
  await Promise.all([
    writeFile(join(dossier, 'mission.md'), mission),
    writeFile(join(dossier, 'pr.md'), description),
    writeFile(join(dossier, 'modifications.diff'), diff),
    writeFile(join(dossier, 'code.tar.gz'), archive),
  ]);
  const tar = spawnSync('tar', ['-xzf', 'code.tar.gz', '-C', 'code', '--strip-components=1'], { cwd: dossier, encoding: 'utf8' });
  if (tar.status !== 0) throw new Error(`Archive illisible : ${tar.stderr}`);
  await supprimerLiens(join(dossier, 'code'));

  const { PATH, HOME, CLAUDE_CODE_OAUTH_TOKEN } = process.env;
  const { stdout, stderr, error } = spawnSync(
    'npx',
    [
      '--yes', `@anthropic-ai/claude-code@${claudeCode}`,
      '-p', 'Relis cette pull request.',
      '--system-prompt-file', fileURLToPath(new URL('relecteur.md', import.meta.url)),
      '--model', modele,
      '--effort', effort,
      '--tools', 'Read,Grep,Glob',
      '--restricted', // File tools stay inside this folder,
      '--permission-mode', 'dontAsk', // and whatever would need a permission is refused.
      '--setting-sources', 'user', // Ignores the settings, hooks and instructions of the code under review.
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--output-format', 'json',
      '--json-schema', JSON.stringify(SCHEMA),
    ],
    { cwd: dossier, encoding: 'utf8', timeout: 11 * 60_000, maxBuffer: 32 * 1024 * 1024, env: { PATH, HOME, CLAUDE_CODE_OAUTH_TOKEN } },
  );
  if (error) return { erreur: error.code === 'ETIMEDOUT' ? 'relecture trop longue' : error.message };
  return lireReponse(stdout, stderr);
}
