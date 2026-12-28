# Projects Management

Une équipe d'agents Claude Code qui fait avancer tes projets en continu, dans le cloud. Tu parles à un seul interlocuteur : le Projet Claude « Gestion Projets ».

## Où en est la construction

| Étape | État |
|---|---|
| 1. Préparation : consignes des Projets, veille, installation guidée | Fait |
| 2. Installation unique | Fait |
| 3. Essai des liaisons entre les Projets, GitHub et Claude | Fait |
| 4. Usine, porte de fusion et hébergement, nécessaires aux projets avec du code | Fait |
| 5. Projet pilote | **À toi** : donne ton idée au coordinateur |
| 6. Audit et amélioration chaque semaine | À venir |

Le détail est dans [docs/PLAN.md](docs/PLAN.md).

## Installer

Une seule fois, dans un terminal PowerShell ouvert dans ce dossier :

```powershell
.\installation.ps1
```

Le script te guide en 6 étapes et reprend là où tu t'es arrêté. `-Etat` montre ce qui est fait, `-Etape 3` refait une étape.

## Ce que tu peux dire au coordinateur

| Tu dis | Ce qui se passe |
|---|---|
| « Nouveau projet : … » | Il pose ses questions, puis propose les grandes lignes à valider |
| « Démarre X » | Un Projet de la réserve prend le relais et les agents commencent |
| « Mets X en pause » | Les agents enregistrent leur travail et s'arrêtent |
| « Redémarre X » | Il fait le point, puis les agents reprennent |
| « Clôture X » | Bilan final, sauvegarde de la base, repo en lecture seule. Rien n'est supprimé |
| « X a besoin de code » | Le projet reçoit un repo, avec ses protections et son hébergement |
| « Mets tout en pause » | Tous les projets s'arrêtent, amélioration comprise |
| « Où en sont mes projets ? » | Un tableau : état, travail en cours, ce qui attend ta réponse |
| Une idée pour améliorer cet outil | Il l'étudie et revient avec une recommandation |

## Ce qui se passe pour le code

1. Chaque travail arrive dans une PR. La porte applique ses règles, vérifie elle-même les conditions de réussite du projet, puis Claude relit.
2. Un changement ordinaire fusionne seul et part en préproduction. Le lien s'affiche dans la PR.
3. Un changement sensible (connexion, données, argent, dépendances, règles des agents, plus de 400 lignes) attend ton bouton « Approve » dans GitHub. Une nouvelle version en production aussi. Après chaque accord, le coordinateur te confirme la fusion, puis la mise en production avec le numéro de version et le lien.
4. Pour un nouveau projet, tout attend d'abord ton accord. Tu demandes la fusion automatique quand tu es prêt.

## Les conditions de réussite

Chaque repo a un fichier `conditions.json` : les commandes qui doivent réussir, le nombre de lignes avant de te demander, et si la fusion est automatique. Pour en ajouter une, demande-la au coordinateur, par exemple « exige que la page d'accueil de X se charge en moins de 2 secondes ». Le changement attend ton « Approve ».

Un agent ne peut ni contourner ce fichier ni inventer un résultat : la porte lit la version de `main`, lance les commandes elle-même, et possède seule la clé qui permet de modifier `main`.

**Limite à connaître.** Un agent peut encore écrire du mauvais code ou un test qui ne prouve rien. Il ne peut plus le cacher : tout passe par la relecture de Claude, qui peut se tromper.

## Supprimer une application

Ajoute toi-même l'étiquette `supprimer-application` sur la fiche du projet. L'usine sauvegarde la base dans les versions du repo, puis supprime l'application et la base.

## À qui tu parles

Seulement au Projet « Gestion Projets ». Les autres lui posent leurs questions, et il te les transmet. Il te reste deux gestes ailleurs : le bouton « Approve » dans GitHub, et la création de Projets vides pour la réserve.

## Tout arrêter tout de suite

Dans chaque Projet Claude concerné : réglages, puis « Avancé », puis « Pause ». Pour repartir, « Reprendre » au même endroit, puis dis-le au coordinateur.

## Recréer la réserve

Claude ne peut pas créer un Projet lui-même : il se sert dans une réserve de Projets vides. Le coordinateur te prévient quand il n'en reste qu'un.

1. Crée un Projet nommé « Réserve 4 », puis 5, 6…
2. Colle dans sa conversation tout le contenu de [projet/reserve.md](projet/reserve.md).
3. Dis au coordinateur : « Réserve 4 est prête ». Réponds « Toujours autoriser » quand il lui écrit.

## Remplacer un jeton expiré

Le jeton de l'usine et celui de Claude durent un an. Pour les remplacer : `.\installation.ps1 -Etape 3`.
