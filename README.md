# Projects Management

Une équipe d'agents Claude Code qui fait avancer tes projets en continu, dans le cloud. Tu parles à un seul interlocuteur : le Projet Claude « Gestion Projets ».

## Où en est la construction

| Étape | État |
|---|---|
| 1. Préparation : consignes des Projets, veille, installation guidée | Fait |
| 2. Installation unique | Fait |
| 3. Essai des liaisons entre les Projets, GitHub et Claude | Fait |
| 4. Usine, porte de fusion et hébergement, nécessaires aux projets avec du code | En cours |
| 5. Projet pilote | À venir |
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

1. Chaque travail arrive dans une PR. La CI la vérifie, puis la porte applique ses règles et Claude la relit.
2. Un changement ordinaire fusionne seul et part en préproduction.
3. Un changement sensible (connexion, données, argent, dépendances, règles des agents, plus de 400 lignes) attend ton bouton « Approve » dans GitHub. Une nouvelle version en production aussi.
4. Pour un nouveau projet, tout attend d'abord ton accord. La fusion automatique s'active ensuite, dans `reglages.json`.

**Limite à connaître.** Ces verrous arrêtent les erreurs et les raccourcis. Un agent décidé à tricher pourrait encore fabriquer un faux contrôle vert pour un changement ordinaire : GitHub ne permet pas de l'empêcher sur un compte personnel. Les fichiers sensibles, eux, exigent toujours ton « Approve ».

## Supprimer une application

Ajoute toi-même l'étiquette `supprimer-application` sur la fiche du projet. L'usine sauvegarde la base dans les versions du repo, puis supprime l'application et la base.

## Tout arrêter tout de suite

Dans chaque Projet Claude concerné : réglages, puis « Avancé », puis « Pause ». Pour repartir, « Reprendre » au même endroit, puis dis-le au coordinateur.

## Recréer la réserve

Claude ne peut pas créer un Projet lui-même : il se sert dans une réserve de Projets vides. Le coordinateur te prévient quand il n'en reste qu'un.

1. Crée un Projet nommé « Réserve 4 », puis 5, 6…
2. Colle dans sa conversation tout le contenu de [projet/reserve.md](projet/reserve.md).
3. Dis au coordinateur : « Réserve 4 est prête ». Réponds « Toujours autoriser » quand il lui écrit.

## Remplacer un jeton expiré

Le jeton de l'usine et celui de Claude durent un an. Pour les remplacer : `.\installation.ps1 -Etape 3`.
