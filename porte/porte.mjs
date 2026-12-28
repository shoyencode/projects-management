#!/usr/bin/env node
// The merge gate, in three jobs that all run from main (.github/workflows/projet-porte.yml):
//   preparer   fixed rules, nothing from the pull request is run
//   verifier   runs the conditions on the code, without any secret
//   decider    review by Claude, then the merge, with the only key that can change main

import { appendFile, readFile } from 'node:fs/promises';
import { connexion } from '../usine/github.mjs';
import { decider } from './decider.mjs';
import { fusionner } from './fusion.mjs';
import { preparer } from './preparer.mjs';
import { relire } from './relecture.mjs';

const { env } = process;
const depot = env.GITHUB_REPOSITORY;
const github = connexion(env.GITHUB_TOKEN);
const commun = { github, depot, lien: `${env.GITHUB_SERVER_URL}/${depot}/actions/runs/${env.GITHUB_RUN_ID}` };

async function telecharger(numero, sha) {
  const lire = async (path, accept) => {
    const response = await fetch(`${env.GITHUB_API_URL}/repos/${depot}/${path}`, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept } });
    if (!response.ok) throw new Error(`GitHub, ${path} : réponse ${response.status}`);
    return response;
  };
  const [archive, diff] = await Promise.all([
    lire(`tarball/${sha}`, 'application/vnd.github+json').then((response) => response.arrayBuffer()),
    lire(`pulls/${numero}`, 'application/vnd.github.diff').then((response) => response.text()),
  ]);
  return { archive: Buffer.from(archive), diff };
}

if (env.ETAPE === 'preparer') {
  if (!/^\d+$/.test(env.PR ?? '')) console.log('Aucune PR à traiter.');
  else {
    const { resultat, dossier } = await preparer(Number(env.PR), { ...commun, etat: env.ETAT });
    console.log(`PR ${env.PR} : ${resultat}`);
    if (dossier) await appendFile(env.GITHUB_OUTPUT, `dossier=${JSON.stringify(dossier)}\n`);
  }
} else {
  const { porte: reglages } = JSON.parse(await readFile(new URL('../reglages.json', import.meta.url), 'utf8'));
  const cle = env.CLE_PORTE;
  if (!cle) throw new Error('La clé de la porte manque.');
  const dossier = JSON.parse(env.DOSSIER);
  const resultat = await decider(dossier, {
    ...commun,
    reglages,
    cle,
    telecharger,
    relecteur: relire,
    verification: env.VERIFICATION,
    proprietaire: env.GITHUB_REPOSITORY_OWNER,
    fusionner: (merge) => fusionner({ ...merge, cle, adresse: `git@github.com:${depot}.git`, hotes: github.api('GET', 'meta').ssh_keys }),
  });
  console.log(`PR ${dossier.numero} : ${resultat}`);
}
