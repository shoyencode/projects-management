// Applies the state of a project (label on its sheet) to its repository.

import { MARQUE } from './creer-repo.mjs';

export const ETATS = ['prêt', 'actif', 'pause', 'clôturé'];

function ouvrir(github, repo) {
  const infos = github.chercher(`repos/${repo}`);
  if (!infos?.topics?.includes(MARQUE)) throw new Error(`Le repo ${repo} n'a pas été créé par l'usine : je n'y touche pas.`);
  // An archived repository is read-only: it must reopen before anything else can change.
  if (infos.archived) github.api('PATCH', `repos/${repo}`, { archived: false });
  return infos.archived;
}

async function sauvegarder({ github, hebergeur }, repo, date, notes) {
  const fichiers = await hebergeur.sauvegarder(repo.split('/')[1]);
  if (fichiers.length === 0) return 'Aucune base à sauvegarder.';
  github.publier(repo, { tag: `sauvegarde-${date}`, titre: `Sauvegarde du ${date}`, notes, fichiers });
  return `${fichiers.length} base(s) sauvegardée(s) dans les versions du repo.`;
}

/** Only on the owner's own request: the workflow checks who asked. */
export async function supprimerApplication(outils, { repo, date }) {
  const archive = ouvrir(outils.github, repo);
  const sauvegarde = await sauvegarder(outils, repo, date, 'Bases de données avant suppression.');
  const supprimees = await outils.hebergeur.supprimer(repo.split('/')[1]);
  if (archive) outils.github.api('PATCH', `repos/${repo}`, { archived: true });
  return `${sauvegarde} Supprimé : ${supprimees.join(', ') || 'rien, l’application n’était pas en ligne'}. Le repo reste là.`;
}

export async function changerEtat(outils, { repo, etat, date }) {
  const { github } = outils;
  ouvrir(github, repo);
  github.variable(repo, 'ETAT', etat);

  if (etat === 'clôturé') {
    const sauvegarde = await sauvegarder(outils, repo, date, 'Bases de données à la clôture du projet.');
    github.api('PATCH', `repos/${repo}`, { archived: true });
    return `Repo archivé, en lecture seule. ${sauvegarde} L’application reste en ligne.`;
  }
  if (etat === 'pause') return 'Projet en pause : plus rien ne fusionne. L’application reste en ligne.';
  if (etat !== 'actif') return `État « ${etat} » enregistré.`;

  // The gate left the open pull requests alone during the pause: have it look at them again.
  const ouvertes = github.api('GET', `repos/${repo}/pulls?state=open&per_page=100`);
  for (const { number } of ouvertes) {
    github.api('POST', `repos/${repo}/actions/workflows/porte.yml/dispatches`, { ref: 'main', inputs: { pr: String(number) } });
  }
  return `Projet actif. PR reprises : ${ouvertes.length}.`;
}
