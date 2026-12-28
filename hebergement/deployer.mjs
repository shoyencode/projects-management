#!/usr/bin/env node
// Puts a project online, from its own folder. Production only ships the version that the owner approved.

import { execFileSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { connexion } from '../usine/github.mjs';
import { choisirHebergeur } from './index.mjs';

const SECRETS = ['CLOUDFLARE_API_TOKEN', 'GITHUB_TOKEN'];

/**
 * The merge that brought this version into main, which is what the gate checked, or null when it is already out.
 * The branch of the agent may lack what was merged while it waited. Whatever came later waits for the next version.
 */
export function commitDeVersion(git, version) {
  if (version === '0.0.0') throw new Error('Aucune version approuvée : le projet en est encore à 0.0.0.');
  if (git('tag', '--list', `v${version}`)) return null;
  return git('log', '-1', '--first-parent', '--format=%H', `-S"version": "${version}"`, '--', 'package.json');
}

export function notesDeVersion(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.startsWith('## ') && line.includes(version));
  if (start === -1) return '';
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}

async function main() {
  // The code of the project runs during the build: take the secrets out of its reach first.
  const env = { ...process.env };
  for (const name of SECRETS) delete process.env[name];

  const depot = env.GITHUB_REPOSITORY;
  const nom = depot.split('/')[1];
  const { hebergeur: choix } = JSON.parse(await readFile(new URL('../reglages.json', import.meta.url), 'utf8'));
  const hebergeur = choisirHebergeur(choix, env);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

  let version;
  let commit;
  let fichiers = [];
  if (env.CIBLE === 'production') {
    ({ version } = JSON.parse(await readFile('package.json', 'utf8')));
    commit = commitDeVersion(git, version);
    if (!commit) return console.log(`La version ${version} est déjà en production.`);
    git('checkout', '--quiet', commit);
    fichiers = await hebergeur.sauvegarder(nom);
  }

  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { stdio: 'inherit' });
  const url = await hebergeur.deployer(nom, env.CIBLE);
  await appendFile(env.GITHUB_OUTPUT, `url=${url}\nversion=${version ?? ''}\n`);
  console.log(`En ligne : ${url}`);

  if (version) {
    const notes = `${notesDeVersion(await readFile('CHANGELOG.md', 'utf8'), version)}\n\n${url}`;
    connexion(env.GITHUB_TOKEN).publier(depot, { tag: `v${version}`, titre: `Version ${version}`, notes, fichiers, commit });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
