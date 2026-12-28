// First step of the gate: the fixed rules, without running anything from the pull request.

import { lireConditions } from './conditions.mjs';
import { ouvrirPr } from './pr.mjs';
import { examiner } from './regles.mjs';

/** @returns {Promise<{ resultat: string, dossier?: object }>} dossier: what the next steps need, if they must run. */
export async function preparer(numero, { github, depot, etat, lien }) {
  const ici = `repos/${depot}`;
  const pr = github.api('GET', `${ici}/pulls/${numero}`);
  const sha = pr.head.sha;
  if (pr.state !== 'open' || pr.draft || pr.base.ref !== 'main') return { resultat: 'PR fermée, en brouillon ou hors de main : rien à faire.' };
  const { statut, publier, lireAvis } = ouvrirPr({ github, depot, numero, sha, lien });
  if (etat !== 'actif') return { resultat: statut('pending', 'Projet en pause : la fusion reprendra avec lui.') };
  if (pr.mergeable === false) return { resultat: statut('failure', 'Conflit avec main : mets la branche à jour.') };

  const base = github.api('GET', `${ici}/git/ref/heads/main`).object.sha;
  const contenu = (path, ref) => {
    const file = github.chercher(`${ici}/contents/${path}?ref=${ref}`);
    return file ? Buffer.from(file.content, 'base64').toString() : '';
  };
  const conditions = lireConditions(contenu('conditions.json', base));
  const fichiers = [];
  for (let page = 1; page === 1 || fichiers.length === (page - 1) * 100; page += 1) {
    fichiers.push(...github.api('GET', `${ici}/pulls/${numero}/files?per_page=100&page=${page}`));
  }
  const { refus, sensible } = examiner({
    // A renamed file counts at both places: moving a test away changes it too.
    fichiers: fichiers.flatMap(({ filename, previous_filename: ancien, changes }) => [
      { path: filename, lignes: changes },
      ...(ancien ? [{ path: ancien, lignes: 0 }] : []),
    ]),
    description: pr.body ?? '',
    attenteAvant: JSON.parse(contenu('specs/en-attente.json', base) || '[]'),
    attenteApres: JSON.parse(contenu('specs/en-attente.json', sha) || '[]'),
    codeowners: contenu('.github/CODEOWNERS', base),
    robot: pr.user.login === 'dependabot[bot]',
    lignesMax: conditions.lignesMax,
  });
  if (refus.length > 0) {
    const reviews = github.api('GET', `${ici}/pulls/${numero}/reviews?per_page=100`);
    if (!lireAvis(reviews).some((avis) => avis.sha === sha && avis.refus)) publier(`### Règles non respectées\n\n- ${refus.join('\n- ')}`, { refus: true });
    return { resultat: statut('failure', `Règles non respectées : ${refus.length}. Voir la PR.`) };
  }
  if (!conditions.fusionAuto) sensible.push('fusion automatique pas encore activée sur ce projet');

  const paths = fichiers.map(({ filename }) => filename);
  const cibles = paths.some((path) => !/^(docs|specs|\.github|\.claude)\/|\.md$/.test(path)) ? ['preprod'] : [];
  if (paths.includes('package.json')) {
    const version = (ref) => JSON.parse(contenu('package.json', ref)).version;
    if (version(base) !== version(sha)) cibles.push('production');
  }
  statut('pending', 'Vérification des conditions en cours.');
  return {
    resultat: 'Règles respectées.',
    dossier: { numero, sha, base, commandes: conditions.commandes, relecturesMax: conditions.relecturesMax, sensible, cibles },
  };
}
