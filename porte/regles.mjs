// The fixed rules of the merge gate, without any AI. They only look at what a pull request changes.

import { posix } from 'node:path';

const estTest = (path) => path.startsWith('specs/') && path.endsWith('.spec.ts');
const estCode = (path) => !path.startsWith('specs/') && !path.startsWith('docs/');

/** Patterns of CODEOWNERS: "/folder/", "/file" or "/name*.ext", all from the root of the repository. */
export function fichiersReserves(codeowners) {
  return codeowners
    .split('\n')
    .filter((line) => line.startsWith('/'))
    .map((line) => line.split(/\s+/)[0].slice(1))
    .map((pattern) => (pattern.endsWith('/') ? `${pattern}**` : pattern));
}

function rubrique(description, titre) {
  const contenu = description.replace(/<!--[\s\S]*?-->/g, '').match(new RegExp(`^## ${titre}\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm'));
  return contenu?.[1].trim() ?? '';
}

/**
 * @returns {{ refus: string[], sensible: string[] }} refus: what blocks the pull request.
 *   sensible: why the owner must approve it.
 */
export function examiner({ fichiers, description, attenteAvant, attenteApres, codeowners, robot, lignesMax }) {
  const paths = fichiers.map(({ path }) => path);
  const refus = [];
  const sensible = [];

  if (!robot) {
    if (!/^(closes|refs) #\d+/im.test(description)) refus.push('La description ne cite aucune mission. Commence-la par « Closes #numéro » ou « Refs #numéro ».');
    for (const titre of ['Vérifié', 'Pas vérifié']) {
      if (!rubrique(description, titre)) refus.push(`La rubrique « ${titre} » de la description est vide.`);
    }
  }
  if (paths.some(estTest) && paths.some(estCode)) {
    refus.push("Cette PR change des tests d'acceptation en même temps que le code. Fais deux PR : les tests d'abord, le code ensuite.");
  }
  const ajoutes = attenteApres.filter((titre) => !attenteAvant.includes(titre));
  if (ajoutes.length > 0 && paths.some(estCode)) {
    refus.push(`Une PR de code ne peut que raccourcir specs/en-attente.json. Ajouté : ${ajoutes.join(', ')}.`);
  }

  const reserves = fichiersReserves(codeowners);
  const touches = paths.filter((path) => reserves.some((pattern) => posix.matchesGlob(path, pattern)));
  if (touches.length > 0) sensible.push(`fichiers réservés (${touches.slice(0, 3).join(', ')}${touches.length > 3 ? '…' : ''})`);
  const lignes = fichiers.filter(({ path }) => path !== 'package-lock.json').reduce((total, { lignes: n }) => total + n, 0);
  if (lignes > lignesMax) sensible.push(`${lignes} lignes changées, au-delà de ${lignesMax}`);
  return { refus, sensible };
}
