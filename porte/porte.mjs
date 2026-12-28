#!/usr/bin/env node
// The merge gate, in three jobs that all run from main (.github/workflows/projet-porte.yml):
//   preparer   fixed rules, nothing from the pull request is run
//   verifier   runs the conditions on the code, without any secret
//   decider    review by Claude, then the merge, with the only key that can change main

import { appendFile, readFile } from 'node:fs/promises';
import { connexion } from '../usine/github.mjs';
import { decider } from './decider.mjs';
import { fusionner } from './fusion.mjs';
import { ouvrirPr } from './pr.mjs';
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

async function commencer(numero) {
  const { resultat, dossier } = await preparer(numero, { ...commun, etat: env.ETAT });
  if (dossier) await appendFile(env.GITHUB_OUTPUT, `dossier=${JSON.stringify(dossier)}\n`);
  return resultat;
}

async function terminer(dossier) {
  const { porte: reglages } = JSON.parse(await readFile(new URL('../reglages.json', import.meta.url), 'utf8'));
  const cle = env.CLE_PORTE;
  if (!cle) throw new Error('la clé de la porte manque.');
  return decider(dossier, {
    ...commun,
    reglages,
    cle,
    telecharger,
    relecteur: relire,
    verification: env.VERIFICATION,
    proprietaire: env.GITHUB_REPOSITORY_OWNER,
    fusionner: (merge) => fusionner({ ...merge, cle, adresse: `git@github.com:${depot}.git`, hotes: github.api('GET', 'meta').ssh_keys }),
  });
}

const dossier = env.ETAPE === 'decider' ? JSON.parse(env.DOSSIER) : null;
const numero = dossier?.numero ?? Number(env.PR);
if (!Number.isInteger(numero) || numero < 1) {
  console.log('Aucune PR à traiter.');
} else {
  try {
    console.log(`PR ${numero} : ${await (dossier ? terminer(dossier) : commencer(numero))}`);
  } catch (error) {
    // Never leave a pull request waiting without a word.
    const sha = dossier?.sha ?? github.api('GET', `repos/${depot}/pulls/${numero}`).head.sha;
    ouvrirPr({ ...commun, numero, sha }).statut('error', `La porte a échoué : ${error.message.split('\n')[0]}`);
    throw error;
  }
}
