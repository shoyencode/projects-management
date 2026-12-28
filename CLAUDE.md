# projects-management

L'outil qui encadre tous les projets du propriétaire : consignes des Projets Claude, usine à repos, porte de fusion, hébergement et veille. `README.md` explique l'usage, `docs/PLAN.md` la conception.

## Où est quoi

- `projet/` : `principal.md`, `reserve.md` et `amelioration.md` contiennent un message à coller dans un Projet Claude, la ligne `=====`, puis les consignes de ce Projet (16 000 caractères au plus). `relance.md` et `bilan.md` sont les textes des tâches planifiées.
- `usine/` : crée le repo d'un projet et applique son état. Lancée par une étiquette sur une issue (`.github/workflows/usine.yml`).
- `modele/` : les fichiers de départ de chaque nouveau repo. Les mots entre doubles accolades sont remplis par `usine/modele.mjs`.
- `porte/` : la porte de fusion, en trois étapes. `preparer.mjs` : règles fixes. Puis le travail « verifier » de `projet-porte.yml` lance les conditions du projet (`conditions.json`), sans aucun secret. `decider.mjs` : relecture par Claude (`relecteur.md`), puis fusion avec la clé de la porte, la seule à pouvoir modifier `main`.
- `hebergement/` : un fichier par hébergeur, avec les mêmes opérations.
- `.github/workflows/projet-*.yml` : contrôles partagés par les repos de tous les projets.
- `veille/collecter.mjs` : collecte des sources, sans IA. Le résultat est publié dans la branche `donnees`, fichier `veille/derniere.md`.
- `reglages.json` : ce qui doit pouvoir changer sans toucher au code.
- `installation.ps1` : installation unique, lancée par le propriétaire sur Windows.

## Vérifier

- `npm test` lance tous les tests. Il n'y a aucune dépendance à installer.
- Après un changement dans `modele/` : le rendre dans un dossier temporaire avec `lireModele`, puis y lancer `npm install` et `npm run check`.
- `npm run veille` affiche une vraie collecte. Dans une session cloud, une partie des sources est bloquée par le réseau : c'est normal.

## Règles

- Une PR = un sujet, moins de 400 lignes. Tout changement attend l'accord du propriétaire dans GitHub.
- Les projets utilisent l'étiquette `stable`, qui suit `main` après chaque fusion : une erreur fusionnée ici touche tous les projets.
- Une règle et ce qui la mesure ne changent jamais dans la même PR.
- Un mot entre crochets (`[PAUSE]`…) ajouté ou retiré dans un fichier de `projet/` change aussi dans les autres. Un test le vérifie.
- Code, commentaires et messages de commit en anglais (`type(scope): summary`). Textes lus par le propriétaire en français simple et court.
- Pas de dépendance quand Node suffit. Pas de code « au cas où ».
- `installation.ps1` reste compatible avec Windows PowerShell 5.1, donc enregistré en UTF-8 avec BOM.
