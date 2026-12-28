#!/usr/bin/env node
// The merge gate. It runs in the repository of a project, from its main branch, once its checks are green:
// fixed rules, then a review by Claude, then the merge, unless the owner must approve first.

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { connexion } from '../usine/github.mjs';
import { examiner } from './regles.mjs';
import { relire } from './relecture.mjs';

const ROBOT = 'github-actions[bot]';
const MARQUEUR = /<!-- porte: (\{.*?\}) -->/;

/** Verdicts the gate already gave on this pull request. Anyone could copy the marker, so the author matters. */
export function lireAvis(reviews) {
  return reviews
    .filter((review) => review.user?.login === ROBOT && MARQUEUR.test(review.body))
    .map((review) => JSON.parse(review.body.match(MARQUEUR)[1]));
}

export function estApprouvee(reviews, proprietaire, sha) {
  const derniere = reviews.filter((review) => review.user?.login === proprietaire && review.state !== 'COMMENTED').at(-1);
  return derniere?.state === 'APPROVED' && derniere.commit_id === sha;
}

function redigerAvis(avis, tour, max) {
  if (avis.verdict === 'ok') return `### Relecture : rien à corriger\n\n${avis.resume}`;
  const points = avis.problemes.map(
    ({ fichier, ligne, probleme, preuve, correction }, index) =>
      `${index + 1}. **\`${fichier}:${ligne}\`** : ${probleme}\n   - Preuve : ${preuve}\n   - Correction : ${correction}`,
  );
  return `### Relecture : à corriger (${tour} sur ${max})\n\n${points.join('\n')}`;
}

/** @returns {Promise<string>} what was decided, for the log. */
export async function passer(numero, { github, relecteur, telecharger, reglages, depot, proprietaire, etat, lien }) {
  const ici = `repos/${depot}`;
  const pr = github.api('GET', `${ici}/pulls/${numero}`);
  const sha = pr.head.sha;
  if (pr.state !== 'open' || pr.draft || pr.base.ref !== 'main') return 'PR fermée, en brouillon ou hors de main : rien à faire.';

  const statut = (state, description) => {
    github.api('POST', `${ici}/statuses/${sha}`, { state, context: 'porte', description: description.slice(0, 140), target_url: lien });
    return description;
  };
  // The text comes from a model that read untrusted code: it must not be able to write a marker of its own.
  const publier = (body, donnees) =>
    github.api('POST', `${ici}/pulls/${numero}/reviews`, {
      commit_id: sha,
      event: 'COMMENT',
      body: `${body.replaceAll('<!--', '&lt;!--')}\n\n<!-- porte: ${JSON.stringify({ sha, ...donnees }).replace(/[<>]/g, '')} -->`,
    });

  const { check_runs: controles } = github.api('GET', `${ici}/commits/${sha}/check-runs?check_name=${encodeURIComponent('ci / ci')}`);
  if (controles[0]?.conclusion !== 'success') return 'La CI de ce commit n’est pas verte : la porte attend.';
  if (etat !== 'actif') return statut('pending', 'Projet en pause : la fusion reprendra avec lui.');

  // 1. Fixed rules.
  const contenu = (path, ref) => {
    const file = github.chercher(`${ici}/contents/${path}?ref=${ref}`);
    return file ? Buffer.from(file.content, 'base64').toString() : '';
  };
  const fichiers = [];
  for (let page = 1; page === 1 || fichiers.length === (page - 1) * 100; page += 1) {
    fichiers.push(...github.api('GET', `${ici}/pulls/${numero}/files?per_page=100&page=${page}`));
  }
  const reviews = github.api('GET', `${ici}/pulls/${numero}/reviews?per_page=100`);
  const avisPrecedents = lireAvis(reviews);
  const robot = pr.user.login === 'dependabot[bot]';
  const { refus, sensible } = examiner({
    // A renamed file counts at both places: moving a test away changes it too.
    fichiers: fichiers.flatMap(({ filename, previous_filename: ancien, changes }) => [
      { path: filename, lignes: changes },
      ...(ancien ? [{ path: ancien, lignes: 0 }] : []),
    ]),
    description: pr.body ?? '',
    attenteAvant: JSON.parse(contenu('specs/en-attente.json', 'main') || '[]'),
    attenteApres: JSON.parse(contenu('specs/en-attente.json', sha) || '[]'),
    codeowners: contenu('.github/CODEOWNERS', 'main'),
    robot,
    lignesMax: reglages.lignesMax,
  });
  if (refus.length > 0) {
    if (!avisPrecedents.some((avis) => avis.sha === sha && avis.refus)) publier(`### Règles non respectées\n\n- ${refus.join('\n- ')}`, { refus: true });
    return statut('failure', `Règles non respectées : ${refus.length}. Voir la PR.`);
  }

  // 2. Review by Claude, once per commit.
  let avis = avisPrecedents.find((precedent) => precedent.sha === sha && precedent.verdict);
  if (!avis) {
    const tour = avisPrecedents.filter(({ verdict }) => verdict === 'a-corriger').length + 1;
    if (tour > reglages.relecturesMax) {
      github.api('POST', `${ici}/issues/${numero}/labels`, { labels: ['bloqué'] });
      return statut('failure', `Bloquée : ${reglages.relecturesMax} relectures sans accord.`);
    }
    const mission = pr.body?.match(/^(?:closes|refs) #(\d+)/im)?.[1];
    const issue = mission && github.chercher(`${ici}/issues/${mission}`);
    const reponse = await relecteur(
      {
        ...(await telecharger(numero, sha)),
        mission: issue ? `# ${issue.title}\n\n${issue.body ?? ''}` : 'Aucune mission : mise à jour automatique des dépendances.',
        description: `# ${pr.title}\n\n${pr.body ?? ''}`,
      },
      reglages,
    );
    if (reponse.quota) return statut('pending', 'Quota Claude épuisé : la prochaine relance reprendra la relecture.');
    if (reponse.erreur) return statut('error', `Relecture impossible : ${reponse.erreur}`);
    avis = { verdict: reponse.verdict, sensible: reponse.sensible ? reponse.raison || 'données ou accès' : '', points: reponse.problemes.length };
    publier(redigerAvis(reponse, tour, reglages.relecturesMax), avis);
  }
  if (avis.verdict !== 'ok') return statut('failure', `À corriger : ${avis.points} point(s). Voir la PR.`);

  // 3. The owner's approval, when it is needed.
  if (avis.sensible) sensible.push(avis.sensible);
  if (!reglages.fusionAuto.includes(depot.split('/')[1])) sensible.push('fusion automatique pas encore activée sur ce projet');
  if (sensible.length > 0 && !estApprouvee(reviews, proprietaire, sha)) return statut('pending', `À approuver par ${proprietaire} : ${sensible.join(' ; ')}`);

  // 4. Merge, then deploy: a merge made by GitHub Actions does not start any other workflow by itself.
  statut('success', sensible.length > 0 ? 'Relue, puis approuvée par le propriétaire.' : 'Relue : rien à corriger.');
  try {
    github.api('PUT', `${ici}/pulls/${numero}/merge`, { merge_method: 'squash', sha });
  } catch (error) {
    return statut('failure', /conflict|not mergeable/i.test(error.message) ? 'Conflit avec main : mets la branche à jour.' : `Fusion refusée par GitHub : ${error.message.split(' : ').at(-1)}`);
  }
  const deployer = (cible) => github.api('POST', `${ici}/actions/workflows/deploiement.yml/dispatches`, { ref: 'main', inputs: { cible } });
  const paths = fichiers.map(({ filename }) => filename);
  if (paths.some((path) => !/^(docs|specs|\.github|\.claude)\/|\.md$/.test(path))) deployer('preprod');
  if (paths.includes('package.json')) {
    const version = (ref) => JSON.parse(contenu('package.json', ref)).version;
    if (version(pr.base.sha) !== version(sha)) deployer('production');
  }
  return 'Fusionnée.';
}

async function main() {
  const { env } = process;
  const depot = env.GITHUB_REPOSITORY;
  const github = connexion(env.GITHUB_TOKEN);
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
  const { porte: reglages } = JSON.parse(await readFile(new URL('../reglages.json', import.meta.url), 'utf8'));

  let numero = event.inputs?.pr;
  if (!numero) {
    const [pr] = github.api('GET', `repos/${depot}/pulls?state=open&head=${env.GITHUB_REPOSITORY_OWNER}:${encodeURIComponent(event.workflow_run.head_branch)}`);
    numero = pr?.number;
  }
  if (!numero || !/^\d+$/.test(numero)) return console.log('Aucune PR ouverte pour cette branche.');

  const telecharger = async (_, sha) => {
    const lire = (path, accept) =>
      fetch(`${env.GITHUB_API_URL}/repos/${depot}/${path}`, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept } }).then((response) => {
        if (!response.ok) throw new Error(`GitHub, ${path} : réponse ${response.status}`);
        return response;
      });
    const [archive, diff] = await Promise.all([
      lire(`tarball/${sha}`, 'application/vnd.github+json').then((response) => response.arrayBuffer()),
      lire(`pulls/${numero}`, 'application/vnd.github.diff').then((response) => response.text()),
    ]);
    return { archive: Buffer.from(archive), diff };
  };
  const resultat = await passer(Number(numero), {
    github,
    relecteur: relire,
    telecharger,
    reglages,
    depot,
    proprietaire: env.GITHUB_REPOSITORY_OWNER,
    etat: env.ETAT,
    lien: `${env.GITHUB_SERVER_URL}/${depot}/actions/runs/${env.GITHUB_RUN_ID}`,
  });
  console.log(`PR ${numero} : ${resultat}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
