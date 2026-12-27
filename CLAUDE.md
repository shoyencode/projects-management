# projects-management

L'outil qui encadre tous les projets du propriétaire : consignes des Projets Claude, veille, puis usine, porte de fusion et hébergement. `README.md` explique l'usage, `docs/PLAN.md` la conception.

## Où est quoi

- `projet/*.md` : un message à coller dans un Projet Claude, la ligne `=====`, puis les consignes de ce Projet (16 000 caractères au plus).
- `veille/collecter.mjs` : collecte des sources, sans IA. Le résultat est publié dans la branche `donnees`, fichier `veille/derniere.md`.
- `reglages.json` : ce qui doit pouvoir changer sans toucher au code.
- `installation.ps1` : installation unique, lancée par le propriétaire sur Windows.

## Vérifier

- `npm test` lance tous les tests. Il n'y a aucune dépendance à installer.
- `npm run veille` affiche une vraie collecte. Dans une session cloud, une partie des sources est bloquée par le réseau : c'est normal.

## Règles

- Une PR = un sujet, moins de 400 lignes. Tout changement attend l'accord du propriétaire dans GitHub.
- Une règle et ce qui la mesure ne changent jamais dans la même PR.
- Un mot entre crochets (`[PAUSE]`…) ajouté ou retiré dans un fichier de `projet/` change aussi dans les autres. Un test le vérifie.
- Code, commentaires et messages de commit en anglais (`type(scope): summary`). Textes lus par le propriétaire en français simple et court.
- Pas de dépendance quand Node suffit. Pas de code « au cas où ».
- `installation.ps1` reste compatible avec Windows PowerShell 5.1, donc enregistré en UTF-8 avec BOM.

