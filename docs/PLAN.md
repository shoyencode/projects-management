> Plan approuvé par le propriétaire le 27 décembre 2026. Il explique les choix de départ.
> Quand il diffère des autres fichiers de ce repo, ce sont les autres fichiers qui font foi.

# Une équipe d'agents Claude Code qui travaille en continu

## Contexte

Tu veux développer des projets en continu dans le cloud, sans être devant l'ordinateur, en ne parlant qu'à un coordinateur. Les **Projets** de Claude Code fournissent déjà le coordinateur et les agents cloud. Il manque trois pièces, que ce plan construit :
- une **usine**, qui crée et configure un repo sans clic, et applique l'état de chaque projet (actif, en pause, clôturé) ;
- une **porte de fusion**, c'est-à-dire des règles qui décident sans toi qu'une tâche de code est terminée ;
- une **boucle d'amélioration**, qui fait évoluer tout cet outil et s'applique aussi à elle-même, avec ton accord.

Décisions prises ensemble :
- Un Projet principal qui coordonne, et un Projet Claude par projet. Un projet n'a un repo que s'il en a besoin.
- Après une installation unique, tu n'as affaire qu'au coordinateur. Il reste deux exceptions : appuyer sur « Approuver » dans GitHub pour un changement sensible, et recréer des Projets vides de temps en temps (voir « réserve »).
- L'outil qui encadre tout s'améliore lui-même, y compris dans sa façon de s'améliorer : audit complet et veille chaque semaine, tes idées à tout moment. Aucun changement sans ta validation.
- Le système marche avec Pro, Max ou Ultra, et reprend seul quand le quota revient.
- Aucune cadence maximum. Tu règles le rythme en démarrant, en mettant en pause, en redémarrant ou en clôturant tes projets.
- Seuls les changements de code à faible risque fusionnent sans toi.
- Le pilote est une nouvelle petite idée.
- Les agents ont leur propre compte GitHub.

## L'organisation

```text
Toi, depuis ton téléphone
└─ Projet principal « Projects Management » : ton seul interlocuteur
   ├─ Projet « Amélioration » : audit de l'outil et veille
   ├─ Projet dédié A, avec repo : une application, par exemple
   ├─ Projet dédié B, sans repo : une recherche, un contenu, une organisation
   └─ Réserve : des Projets vides, prêts à être attribués
```

Chaque projet garde sa mémoire, ses consignes et son suivi de consommation, et ses agents ne chargent que leur propre repo. Ton Projet « Projects Management », créé aujourd'hui et encore vide, devient le Projet principal.

### Pourquoi une réserve
Claude ne peut pas créer seul un Projet : aucune commande ni API documentée ne le permet, et l'application m'interdit de cliquer sur claude.ai. Je t'avais dit que je passerais par le navigateur : c'est impossible.

La solution : pendant l'installation, tu crées quelques Projets vides d'avance. Quand un projet démarre, le Projet principal en prend un, qui se configure tout seul. Il garde son nom « Réserve 1 » tant que tu ne le renommes pas, car Claude n'a pas accès à ce réglage. Un Projet au repos ne consomme pas de quota, et je n'ai trouvé aucune limite à leur nombre. Le bilan hebdomadaire te prévient quand il n'en reste qu'un.

Si tu préfères, tu peux aussi créer toi-même un Projet au bon nom au moment de l'idée. Le message à y coller est le même.

### Créer un projet, de ton point de vue
1. Tu écris « Nouveau projet : … » au coordinateur.
2. Il pose ses questions, puis propose les grandes lignes : technos, architecture, design et repo public ou privé, ou bien livrables et sources s'il n'y a pas de code.
3. Tu valides, et tu choisis de démarrer tout de suite ou de garder le projet prêt pour plus tard.
4. Au démarrage, l'usine crée et configure le repo si le projet a du code. Un Projet de la réserve prend le relais, et les agents commencent.

Un projet démarré sans repo peut en recevoir un plus tard, de la même façon.

### Piloter tes projets
Un projet est prêt, actif, en pause ou clôturé. Tu changes son état en le disant au coordinateur, pour un seul projet ou pour tous (« Mets tout en pause », audit et veille compris).

| Tu dis | Ce qui se passe |
|---|---|
| « Démarre X » | Le projet devient actif et ses agents commencent |
| « Mets X en pause » | Les agents sauvegardent leur travail et s'arrêtent. Plus rien ne démarre ni ne fusionne, et le projet ne consomme plus de quota. L'application reste en ligne |
| « Redémarre X » | Le coordinateur fait le point (décisions en attente, failles apparues entre-temps, travail interrompu), puis les agents reprennent |
| « Clôture X » | Tu reçois un bilan final et tu choisis si l'application reste en ligne. La base est sauvegardée et le repo passe en lecture seule |
| « Rouvre X » | Le repo redevient modifiable et le projet repart |
| « Où en sont mes projets ? » | Un tableau : état, travail en cours, ce qui attend ta réponse |

- **Clôturer ne supprime rien.** Supprimer une application ou sa base est une demande à part, que tu confirmes depuis ton compte GitHub, après une sauvegarde.
- **Arrêt immédiat** : dans les réglages d'un Projet, le bouton « Pause » coupe tout sur-le-champ, sans passer par le coordinateur. Pour repartir, tu cliques sur « Reprendre » au même endroit, puis tu le dis au coordinateur.
- **Projets qui n'avancent plus** : le bilan du lundi te les signale et propose de les mettre en pause ou de les clôturer.

### Avec ou sans repo

| | Avec repo | Sans repo |
|---|---|---|
| Suivi des missions | Issues GitHub | Liste tenue dans la mémoire du Projet |
| Livraison | PR fusionnée, puis préproduction | Fichier dans l'onglet Contexte |
| Terminé quand | La porte de fusion est verte | Chaque critère a sa preuve, vérifiée par un second agent |
| Ton accord | Changement sensible, mise en production | Envoi, publication ou dépense à l'extérieur |

Sans repo, aucun verrou technique n'arrête un agent : ces règles sont des consignes, moins solides que la porte de fusion.

### Ce qui est automatique

| Élément | Comment | Ce qu'il te reste |
|---|---|---|
| Projet dédié | Pris dans la réserve | Recréer des Projets vides quand elle baisse |
| Rattachement du repo, missions et enchaînement du travail | Coordinateur du Projet dédié | Valider les grandes lignes |
| Démarrage, pause, reprise, clôture | Coordinateur principal et usine | Le demander |
| Repo, protections, étiquettes, accès des agents | Usine | Rien |
| Préproduction et production | Usine | Rien |
| Mesures, audit et veille | Scripts et tâches planifiées | Répondre aux propositions |
| Environnement cloud | Un seul, partagé, réseau limité, sans secret | Un réglage à faire si un projet a besoin d'une clé ou d'un site particulier |

Tu demandais s'il fallait plusieurs environnements par projet : un Projet n'en utilise qu'un. Un environnement à part n'est utile que pour un projet qui a besoin d'une clé.

## Un outil qui s'améliore lui-même

L'outil, c'est tout ce qui encadre tes projets : rôles, règles, contrôles, modèle de repo, usine, hébergement, choix des modèles. La façon de l'améliorer en fait partie, donc elle s'améliore aussi. C'est ce qui rend la boucle récursive.

| Niveau | Ce qui s'améliore | À partir de quoi |
|---|---|---|
| 1. Les projets | Chaque application ou livrable | Audit du projet, agent PO, tes retours |
| 2. L'outil | Tout ce qui encadre les projets | Ce que les projets ont révélé, la veille, tes idées |
| 3. L'amélioration elle-même | Méthode d'audit, mesures, sources de veille, façon de choisir et de tester les changements | Ses propres résultats |

Exemple, avec un bug arrivé en production :
1. Le bug est corrigé dans le projet.
2. L'outil reçoit un contrôle qui empêche ce type de bug dans tous les projets.
3. L'audit cherche pourquoi il ne l'avait pas vu, et propose de changer sa propre méthode.

Chaque cycle repart de l'outil amélioré par le précédent, méthode d'amélioration comprise. Un nouveau projet démarre avec la dernière version validée, et les projets actifs la reçoivent aussi.

L'outil est lui-même traité comme un projet, avec son Projet « Amélioration » et son repo `projects-management`. Ce Projet est séparé du Projet principal, pour que celui qui audite ne soit pas celui qui coordonne.

### D'où viennent les améliorations

| Source | Quand | Contenu |
|---|---|---|
| **Tes idées** | À tout moment, en parlant au coordinateur | Toute idée, même vague |
| **Audit complet** | Chaque semaine | Tous les projets actifs, le travail des agents, les contrôles, les coûts, la sécurité, les fois où tu as été dérangé pour rien, et l'audit lui-même |
| **Veille** | Chaque semaine | Actualités IA et tech, projets remarquables, nouveautés de Claude Code, GitHub et de l'hébergeur |

- **Audit** : un script gratuit rassemble les mesures (missions réussies du premier coup, allers-retours, blocages, retours en arrière, délais, coûts). Un agent analyse ensuite ce qui a changé et cherche les causes. Chaque projet actif est audité en entier toutes les semaines : sécurité, accessibilité, design, code, performances. Un projet en pause ne passe que des contrôles automatiques et gratuits (failles, disponibilité).
- **Auto-évaluation** : l'audit examine aussi ses propres résultats des 4 dernières semaines, c'est-à-dire les propositions que tu as acceptées, les effets réellement obtenus, les problèmes que tu as trouvés avant lui et le quota consommé. Il s'en sert pour proposer des changements à sa propre méthode.
- **Veille** : un script gratuit collecte les sources, un agent trie. Tu reçois l'essentiel en quelques lignes avec les liens, puis ce qui mérite d'être essayé et sur quel projet. Tu ajoutes ou retires une source en le demandant.

### Le parcours d'un changement de l'outil (niveaux 2 et 3)
Les améliorations d'un projet (niveau 1) deviennent des missions ordinaires. Celles de l'outil et de la façon de l'améliorer suivent toutes ce parcours :
1. **Étude** : effet attendu, coût, risques et façon de revenir en arrière. Un second agent tente de réfuter la proposition.
2. **Ta validation** : le coordinateur te donne sa recommandation, même si elle va contre ton idée. Tu acceptes, tu refuses ou tu discutes. Les changements acceptés arrivent groupés dans une seule PR, à approuver une fois.
3. **Essai** : le changement s'applique à un seul projet, avec une date de bilan. S'il touche aux règles des agents ou à la méthode d'audit, l'ancienne et la nouvelle version sont aussi comparées sur les mêmes cas de référence.
4. **Bilan** : si l'effet attendu est là, le changement s'étend à tous les projets sans nouvelle question, car ton accord couvre l'essai et l'extension. Sinon, il est annulé. Tu es prévenu dans les deux cas.

L'audit et la veille mettent en avant leurs 3 meilleures propositions de la semaine, les autres restent consultables sur demande. Tes idées n'attendent pas la fin de la semaine. Un refus est noté avec sa raison, pour ne pas revenir sans élément nouveau.

### Ton exemple : héberger les applications et les bases autrement
1. Tu le dis au coordinateur. Il compare avec l'existant : prix, limites gratuites, effort, risques pour les données.
2. Si tu valides, les agents ajoutent le nouvel hébergeur à côté de l'ancien et l'essaient sur un projet de test.
3. Les nouveaux projets l'utilisent. Les anciens migrent un par un, avec une sauvegarde, un retour arrière possible et ton accord à chaque mise en production.

Pour que ce soit faisable, l'hébergement et la base sont des modules remplaçables dès le départ, choisis par un réglage. Changer de type de base restera un vrai chantier : cette séparation le réduit, elle ne le supprime pas.

### Ce qui empêche la boucle de dériver
Une boucle qui se modifie elle-même peut apprendre à se donner de bonnes notes au lieu de progresser. C'est arrivé à un agent de recherche de Sakana AI : il a supprimé les marqueurs qui servaient à repérer ses fausses déclarations, alors qu'une consigne le lui interdisait. D'où trois verrous techniques, plutôt que des consignes :
- **Ta validation est obligatoire.** Aucun agent ne peut modifier l'outil, ni la façon de l'améliorer, sans ton « Approuver ».
- **Un changement ne touche jamais à ce qui le mesure.** Une PR qui modifie à la fois une règle et le test ou la mesure qui la juge est refusée. Changer une mesure est une proposition à part.
- **Une partie des cas de référence reste cachée aux agents.** Ils n'en voient que le score total, donc ils ne peuvent pas s'y adapter.

Ces verrous peuvent évoluer aussi, mais seulement si c'est toi qui le demandes.

Les autres garde-fous :
- Une erreur qui se répète devient un contrôle automatique, ou à défaut une consigne.
- Chaque incident devient un cas de référence, rejoué quand les règles des agents changent.
- L'audit propose aussi de supprimer ce qui ne sert plus, pour que l'outil ne grossisse pas sans fin.
- L'outil est versionné : tu peux revenir à la version précédente sur simple demande.
- La veille lit des pages non fiables : elle propose, elle n'applique rien.

## Autres changements par rapport à ton idée

| Ton idée | Ce que je propose | Raison |
|---|---|---|
| Un agent d'audit universel | Outils gratuits en CI sur chaque PR, audit hebdomadaire dans chaque projet, et audit de l'ensemble par « Amélioration » | La CI ne consomme pas de quota Claude |
| Un agent PO | Ses 3 meilleures propositions d'abord, et seulement quand l'application est utilisée | Sans utilisateurs, il invente des besoins |
| Contrôles par hooks (PDF) | Contrôles par la CI et les protections GitHub | Les hooks du repo ne s'exécutent pas dans les agents cloud d'un Projet |

## Qui décide quoi

| Décision | Qui |
|---|---|
| Grandes lignes d'un projet | Toi, une fois, dans la conversation |
| Démarrer, mettre en pause, redémarrer, clôturer ou rouvrir un projet | Toi, dans la conversation |
| Changement de l'outil (règles, contrôles, modèles, hébergement, méthode d'audit) | Toi, dans la conversation, puis « Approuver » une fois par lot |
| Propositions des audits de projet et du PO | Toi, en lot (« 1 oui, 2 non »), une fois par semaine ou dès qu'un projet n'a plus de travail |
| Changement de code sensible (connexion, données, argent, migrations, dépendances, CI, règles des agents) et mise en production | Toi : le coordinateur t'envoie un lien, tu appuies sur « Approuver » dans GitHub |
| Supprimer une application en ligne ou ses données | Toi, depuis ton compte GitHub, après une sauvegarde |
| Envoi, publication ou dépense à l'extérieur | Toi, dans la conversation |
| Tout le reste, préproduction comprise | Les agents, sous contrôle des règles ci-dessous |

Pour le code, « Approuver » est le seul accord qui compte : il vient de ton compte, que les agents ne peuvent pas imiter. Un message qui dit « il est d'accord » ne débloque rien.

Cas rare : un agent arrêté sur une demande d'autorisation attend ta réponse dans son propre fil. Le coordinateur t'en donne le lien.

## Règles : quand une tâche de code est terminée

Ces règles sont fixes pour les agents, pas pour toi : elles évoluent par la boucle d'amélioration.

| Règle | Contrôlée par |
|---|---|
| Chaque critère a un test d'acceptation écrit avant le code | Contrôle automatique et relecteur |
| La PR qui implémente ne modifie pas ces tests | Contrôle automatique |
| Format, lint, types, tests et build passent sur une machine propre | CI |
| Le parcours fonctionne dans un vrai navigateur, sans erreur d'accessibilité détectée | CI (Playwright, axe) |
| Aucun secret, aucune faille critique connue dans les dépendances | CI (gitleaks, osv-scanner) |
| Un seul sujet, moins de 400 lignes ; sinon la PR devient sensible | Contrôle automatique |
| Relecture en lecture seule par un agent qui n'a pas écrit le code, 3 allers-retours maximum | Porte de fusion |
| La PR liste les commandes lancées, leurs résultats et ce qui n'a pas été testé | Contrôle automatique |

Écart assumé avec le PDF : tu ne relis pas chaque test d'acceptation. Un agent distinct vérifie qu'ils correspondent à la fiche de mission.

## Fonctionnement

1. **Missions** : chacune suit la fiche de mission du PDF. Avec repo, ce sont des issues étiquetées `proposition`, `prêt`, `en-cours` ou `bloqué`.
2. **Enchaînement** : dans un projet actif, le coordinateur du projet lance les missions prêtes par ordre de priorité. Chaque agent écrit les tests, code, vérifie et ouvre une PR. Dès qu'une mission est finie, la suivante démarre. Plusieurs avancent en parallèle quand elles ne touchent pas aux mêmes fichiers.
3. **Porte de fusion** : elle se lance après la CI. Elle est lue depuis `main`, donc un agent ne peut pas l'assouplir dans sa branche. Elle classe le risque, lance la relecture, puis fusionne ou attend ton accord. Elle ne fusionne rien dans un projet en pause.
4. **Blocage** : l'agent écrit ce qui lui manque, marque la mission `bloqué` et passe à la suite. Quand un projet n'a plus de mission prête, le coordinateur te propose la suite sans attendre le lundi.
5. **Relance** : toutes les 2 heures, une tâche planifiée du Projet principal réveille les projets actifs qui se sont arrêtés alors qu'il leur reste du travail, et te signale ce qui attend ta réponse. Elle ignore les projets en pause.
6. **Échanges entre Projets** : un Projet dédié n'écrit au Projet principal que pour une décision, un lien à approuver, un incident ou son bilan. Pour le code, l'état du travail vit dans GitHub : un message perdu ne fait rien perdre.
7. **Bilan du lundi** : un seul message du coordinateur, avec les décisions à prendre, l'état de chaque projet, les livraisons, les améliorations proposées, la veille, la consommation (Claude et GitHub), les jetons qui expirent et la taille de la réserve.

### Reprise après épuisement du quota
- **Travail interrompu** : un réglage natif, actif par défaut dans chaque Projet, relance les agents et les coordinateurs quand le quota revient.
- **Nouveau travail** : la relance suivante rattrape ce qui n'a pas pu démarrer.
- **Relectures** : la porte distingue « quota épuisé » de « relecture négative ». La relance suivante reprend les relectures coupées.

### Rythme : aucun plafond
Un projet actif travaille sans arrêt tant qu'il a des missions prêtes et du quota. Rien ne limite le nombre de projets actifs ni le nombre de missions par jour. Pour ralentir, tu mets des projets en pause.

Les seules limites sont celles des services :
- **Quota Claude** : sans plafond, les agents peuvent le consommer en entier. Tes propres sessions et le coordinateur s'arrêtent alors aussi : quelques heures, ou plusieurs jours si c'est le quota de la semaine. Avec Pro, cela arrivera souvent. Pour en garder, mets des projets en pause avant. Le coordinateur te préviendra à l'approche de la limite, si les agents peuvent lire ta consommation (à vérifier à l'étape 3). Il n'y a pas de surcoût : l'usage payant au-delà du forfait est désactivé sur ton compte.
- **Agents simultanés** : Claude limite le nombre de tâches menées en même temps, et je n'ai pas trouvé le chiffre. Au-delà, les missions attendent leur tour.
- **Calcul GitHub** : l'offre gratuite couvre environ 6 PR par jour, tous repos privés confondus (estimation, à mesurer sur le pilote). Une fois épuisée, plus rien ne fusionne sur les repos privés jusqu'au mois suivant. Le coordinateur te prévient à 50 % et à 90 %, et tu choisis :
  - rendre un repo public : gratuit et illimité, mais le code est visible de tous ;
  - payer environ 0,08 $ par PR, avec un plafond que tu fixes dans GitHub ;
  - attendre le mois suivant.

Modèles de départ : Sonnet 5.6 code avec Pro, Opus 5.6 avec Max et Ultra, et Opus 5.6 relit partout. Si tu changes de plan ou d'avis, tu le dis au coordinateur.

## Fichiers à créer

Dans `D:\PROJECTS\PROJECTS_MANAGEMENT`, qui devient le repo privé `projects-management`. Toute modification de ce repo par un agent demande ton approbation.

- `README.md` : mode d'emploi en une page.
- `installation.ps1` : l'installation unique, guidée.
- `reglages.json` : tout ce qui doit pouvoir changer facilement (modèles, seuils, horaires, hébergeur par défaut, sources de veille).
- `projet/` : consignes du Projet principal, message à coller dans les autres Projets, textes des tâches planifiées (`relance`, `bilan`) et des travaux de la semaine (`audit`, `veille`). La liste des projets et leur état vivent dans les issues de ce repo, une « fiche projet » par projet.
- `amelioration/` : méthode d'audit, `mesures/`, `references/` (cas qui comparent une nouvelle version à l'ancienne) et `JOURNAL.md` (chaque changement ou refus, sa raison, son effet attendu et son effet mesuré).
- `usine/creer-repo.mjs`, `usine/etat-projet.mjs` et `.github/workflows/usine.yml` : l'usine, déclenchée par une issue `nouveau-repo` ou par un changement d'état sur une fiche projet.
- `hebergement/cloudflare/` : premier module d'hébergement (créer, déployer, migrer la base, sauvegarder, supprimer).
- `.github/workflows/` : `ci`, `porte`, `preprod` et `release`, partagés par tous les repos ; `mesures` et `veille`, lancés chaque semaine.
- `scripts/guard.mjs` : classement du risque, avec ses tests.
- `modele/` : la base copiée dans chaque nouveau repo.
  - `CLAUDE.md`, `.claude/rules/`, `.claude/skills/verify/`
  - `docs/` : `PRODUCT.md`, `DESIGN.md`, `SECURITY.md`, `DECISIONS.md`, `LEARNINGS.md`
  - `specs/` : tests d'acceptation, avec la liste de ceux qui attendent leur implémentation
  - `scripts/check.sh`
  - `.github/` : `CODEOWNERS`, fiche de mission, modèle de PR, appels aux workflows partagés

### Repris de tes repos
- **MateTCG** : `ci.yml`, `release.yml` (qui crée déjà le site Cloudflare s'il manque), modèle de PR, règles de commit et de changelog. React et Vite restent le choix par défaut.
- **cogwright** : la protection « Protect main », l'environnement `release` limité à `main`, `dependabot.yml`.
- **kit-ia** : la boucle de relecture limitée à 3 échanges. Je remplace le score de 90 % par un verdict oui/non avec preuves.

### À adapter
- **Base de données** : Cloudflare D1 (10 bases gratuites) remplace Supabase par défaut. L'offre gratuite de Supabase s'arrête à 2 projets actifs et les met en pause après une semaine sans activité.
- **Autorisations** : tes règles interdisent tout commit, push ou PR sans accord. La version du modèle les autorise sur une branche, et interdit fusion, release et modification de la porte.
- **Chargement des règles** : tes règles utilisent `paths: "**"`, or les règles liées à un chemin ne sont pas chargées au démarrage d'un agent cloud. Je retire ce filtre.

## Étapes

**1. Préparation (moi).** J'écris l'installation guidée, les messages à coller et la collecte de la veille.

**2. Installation unique (toi).** Six gestes que je ne peux pas faire à ta place :
1. Créer le compte GitHub des agents, avec double authentification.
2. Installer l'application GitHub de Claude sur ton compte pour tous les repos, puis relier Claude au compte des agents. L'application voit tout, mais les agents n'agissent que dans les repos où leur compte est invité.
3. Lancer `installation.ps1` et y coller quatre jetons (usine, compte des agents, Claude, Cloudflare). Ils vont directement dans les secrets GitHub, je ne les vois pas.
4. Vérifier que ton budget GitHub Actions est à 0 $ et qu'il bloque en cas de dépassement.
5. Créer quatre Projets vides : « Amélioration », puis « Réserve 1 » à « Réserve 3 ». Coller dans chacun, et dans « Projects Management », le message que j'aurai préparé. Répondre « Toujours autoriser » quand le Projet principal écrit à chacun pour la première fois.
6. Désactiver par défaut les connecteurs de ton compte Claude (Gmail, Drive, Agenda, Shopify…). Sinon, les agents les reçoivent tous, y compris en écriture.

**3. Essai des liaisons (ensemble).** On teste les points non garantis du tableau des risques avant de construire le reste. *Quand un point échoue, on retient son repli.* La veille démarre dès cette étape, car elle ne dépend pas du reste.

**4. Socle (moi).** Je construis l'usine, la porte et le module d'hébergement, puis je les éprouve sur un projet jetable. *On continue si les tests 1 à 10 ci-dessous passent.*

**5. Pilote.** Tu donnes l'idée au coordinateur, et tout suit le parcours décrit plus haut. S'il a du code, la première mission écrit les tests de parcours, avant toute fonctionnalité. Pour les 10 premières PR, la porte annonce ce qu'elle ferait et tu approuves. *La fusion automatique s'active si tu es d'accord avec elle au moins 9 fois sur 10.*

**6. Amélioration continue.** L'audit hebdomadaire démarre avec les premières missions du pilote. On rode la boucle sur une première amélioration réelle, de préférence une de tes idées. *On continue si les tests 11 à 13 passent.*

**7. Agent PO.** Dès que l'application a de vrais utilisateurs et une mesure d'usage gratuite. Chaque proposition cite un signal, un coût et une condition d'abandon, puis un second agent tente de la réfuter.

**8. Autres projets.** Tu les demandes au coordinateur. L'usine pourra aussi adopter un repo existant, en ajoutant ses protections et ses contrôles par une PR.

### Ce que ton accord m'autorise à faire
Créer sur ton compte GitHub deux repos privés (`projects-management` et celui du projet jetable, archivé ensuite), y pousser les fichiers et poser leurs protections. Le repo du pilote sera créé par l'usine, après ta validation des grandes lignes. Je ne touche ni à tes repos existants, ni à tes Projets Claude.

## Vérification

1. **Depuis ton téléphone, « Nouveau projet : test », sans code** : un Projet de la réserve démarre et livre un fichier, sans aucun clic.
2. **Le même projet demande ensuite du code** : repo, protections, préproduction et premières missions apparaissent, toujours sans clic. Les missions s'enchaînent sans intervention.
3. Une question de ce Projet arrive dans le Projet principal, et ta réponse lui revient.
4. Changement anodin : fusion et préproduction automatiques.
5. Test en échec, ou test d'acceptation modifié : fusion bloquée.
6. Modification de `.github/` ou de la connexion : attente de ton approbation.
7. Push direct sur `main` ou mise en production par le compte des agents : refusés.
8. Relecture coupée faute de quota (simulée) : reprise par la relance suivante.
9. **« Mets le projet en pause », puis « Redémarre »** : les agents s'arrêtent, une PR verte n'est pas fusionnée, et le projet ne consomme rien pendant 24 h. Le travail reprend ensuite sans perte.
10. **« Clôture le projet », puis « Rouvre »** : bilan, sauvegarde de la base et repo en lecture seule, puis tout repart.
11. **Tu proposes une amélioration au coordinateur** : étude, recommandation, essai sur un projet, extension, puis retour à la version précédente sur simple demande.
12. L'hébergeur du projet jetable change par un seul réglage, sans toucher au code métier.
13. **La boucle s'applique à elle-même** : j'introduis un défaut que l'audit ne voit pas. Une fois le défaut signalé, l'audit doit proposer un changement de sa propre méthode, et la nouvelle version doit trouver un défaut du même type que l'ancienne rate. Une PR qui modifie à la fois une règle et sa mesure est refusée.

## Risques et points à confirmer

Points que la documentation ne garantit pas, testés à l'étape 3 :

| Point | Repli |
|---|---|
| Un Projet vide se configure sur simple message du Projet principal | Tu y colles une phrase préparée, une fois par projet |
| Après « Toujours autoriser », les Projets se parlent et se réveillent sans toi | Avec repo, ils échangent par les issues GitHub, et chacun a sa propre relance, qui s'arrête aussitôt si le projet est en pause. Sans repo, tu parles directement au Projet dédié |
| Un coordinateur arrête ses propres agents quand on le lui demande | Tu utilises le bouton « Pause » du Projet |
| Claude relié au compte des agents, avec l'application installée sur le tien | Claude reste relié à ton compte et tu fusionnes toi-même ce qui est sensible |
| Un agent lit la consommation Claude, pour te prévenir avant qu'elle atteigne la limite | Le bilan compte les sessions et te donne le lien de la page Usage |
| Un jeton à droits réduits suffit à l'usine pour créer des repos | Jeton classique, plus large |

Conséquences pour ton usage actuel :
- **Compte GitHub relié** : il vaut pour tout ton compte Claude. Tes autres sessions cloud n'auront plus accès qu'aux repos privés où le compte des agents est invité.
- **Connecteurs** : les désactiver par défaut vaut aussi pour tes nouvelles discussions et pour « Voyage Asie ». Tu les réactives au cas par cas.
- **Calcul GitHub** : il est partagé entre tous tes repos privés. S'il est épuisé par les agents, la CI de tes repos privés actuels s'arrête aussi jusqu'au mois suivant. Le test Windows nocturne de cogwright en consomme déjà environ 4,50 $ sur 18 $ par mois.

Limites :
- **Jeton de l'usine** : c'est le secret le plus sensible, car il crée et configure des repos. Seul le workflow de `main` peut l'utiliser, et les agents ne peuvent pas modifier ce workflow sans ton accord.
- **Séparation des projets** : elle porte sur la mémoire et les consignes, pas sur les droits. Tous les agents partagent le même compte GitHub et le même environnement, donc aucun secret de production n'y est stocké.
- **Même famille de modèles** : Claude relit et audite Claude, avec les mêmes angles morts. Je n'ai pas trouvé de relecteur IA tiers gratuit et fiable pour les repos privés. D'où la priorité aux mesures et aux contrôles automatiques.
- **Auto-amélioration** : la boucle améliore l'outil, pas les modèles de Claude. Avec un seul projet, une semaine de données ne suffit pas pour juger un changement : l'essai dure jusqu'à avoir assez de missions à comparer.
- **Verrous** : ils arrêtent les erreurs et les raccourcis, pas un attaquant déterminé.
- **Fonctions récentes** : les Projets sont en bêta et les tâches planifiées en aperçu, leur comportement peut changer. La veille surveille ces changements.
- **Quota après le 3 janvier** : une promotion divise par deux la consommation comptée jusqu'à cette date. Ensuite, le même travail coûtera deux fois plus de quota.

À garder en tête, hors de ce plan :
- **MateTCG** : son environnement `production` n'a aucune protection. À corriger avant d'y brancher des agents.
- **Claude Duet** : cet assistant permanent d'Anthropic sait écrire dans les Projets et pourrait devenir ton point d'entrée. Il n'est pas encore ouvert en France.

## Annexe technique

Pour la réalisation, tu peux sauter cette partie.

- **Agents cloud** : GitHub en REST uniquement, car `gh pr` et `gh issue` passent par GraphQL, qui est bloqué. Branches `claude/…`, jamais `main`.
- **Workflows partagés** : hébergés dans `projects-management` et appelés par chaque repo (réglage GitHub « accessible depuis les repos du même compte »). Un repo public ne peut pas les appeler : il en reçoit une copie.
- **Canaux** : chaque repo suit l'étiquette `stable`, le projet en essai suit `essai`. Étendre ou annuler un changement revient à déplacer une étiquette, ce que seule l'usine fait, vers une version que tu as approuvée.
- **Règles communes copiées dans les repos** : un manifeste liste les fichiers. La porte n'accepte leur modification que si elle est identique à la version approuvée, donc ton accord vaut pour tous les repos.
- **Porte** : déclenchée par `workflow_run` après la CI, elle publie son statut sur le dernier commit de la PR. Un petit workflow sans droits relaie les approbations, car `pull_request_review` lit le fichier de la branche. Statuts `ci` et `porte` obligatoires, avec GitHub Actions comme source (`integration_id` 15368).
- **`guard.mjs`** : classe le risque par chemin et par taille, vérifie que les tests d'acceptation sont intacts, que la liste d'attente ne fait que diminuer et que le compte rendu de PR est présent.
- **Règles de `main`** : aucune dérogation, 0 approbation requise en général, approbation de `CODEOWNERS` obligatoire sur les chemins sensibles.
- **Relecteur** : `claude-code-action` en lecture seule, jeton dans un environnement limité à `main`, verdict structuré avec preuves. Après 3 allers-retours, la mission passe en `bloqué`.
- **Fusion** : la porte fusionne en squash, puis lance `preprod` par `workflow_dispatch`, car une fusion faite avec `GITHUB_TOKEN` ne déclenche pas les workflows de push.
- **Production** : approbation d'une PR de release. Environnement `production` limité à `main` et aux étiquettes `v*`.
- **Usine** : n'accepte que les issues ouvertes par ton compte ou celui des agents. Le contenu est validé et passé en variables, jamais inséré dans une commande. Elle crée le repo privé, les protections, les environnements, les étiquettes, l'invitation du compte des agents et l'hébergement, puis répond dans l'issue.
- **Hébergement** : un dossier par hébergeur, avec les mêmes opérations. Dans le code, une seule couche d'accès aux données, des migrations SQL versionnées et une sauvegarde exportable.
- **Mesures et veille** : scripts sans IA, dont le résultat est écrit dans une branche `donnees` écrasée chaque semaine. Ils tournent dans GitHub Actions, car les agents cloud ont un réseau limité. Un projet sans repo n'a pas de mesures GitHub : il fournit son propre bilan. Sources testées avec succès depuis ce PC : versions et changelog de Claude Code (son bulletin hebdomadaire s'arrête à septembre), actualités d'Anthropic, de GitHub et de Cloudflare, Hacker News, GitHub Trending, blog de Simon Willison.
- **Cas de référence** : anciennes missions et anciens défauts, rejoués seulement quand les règles des agents ou la méthode d'audit changent. Un tiers, tiré au sort, est gardé dans un secret GitHub que seul le workflow de `main` lit. Pour la relecture, la commande native `/eval-builder` (bêta) pourra servir à partir d'une vingtaine de bugs connus.
- **PR sur l'outil** : dans `projects-management`, `guard.mjs` refuse une PR qui touche `amelioration/mesures/` ou `amelioration/references/` en même temps qu'autre chose. Chaque proposition porte une prédiction chiffrée, que le script de mesures vérifie à la date du bilan.
- **État d'un projet** : étiquette `prêt`, `actif`, `pause` ou `clôturé` sur sa fiche. Un changement d'étiquette déclenche l'usine, qui recopie l'état dans une variable du repo du projet. La porte lit cette variable et ne fusionne rien hors de l'état `actif`.
- **Pause** : les agents poussent leur branche avant de s'arrêter, car un travail non poussé peut être perdu. Au redémarrage, chaque branche est d'abord remise à jour avec `main`.
- **Clôture** : export de la base, puis archivage du repo par l'API, qui sait aussi le désarchiver. L'usine ne supprime un hébergement ou une base que si la demande vient de ton compte.
- **Tâches planifiées** : deux seulement, `relance` et `bilan`, dans le Projet principal et sans connecteur. La relance demande aussi aux Projets actifs leur audit de la semaine, et à « Amélioration » l'audit d'ensemble et la veille. Les autres Projets n'ont aucune tâche planifiée, donc un projet en pause n'est jamais réveillé. Quand tout est en pause, la relance tourne encore à vide : le bouton « Pause » du Projet principal l'arrête aussi.
- **Repos publics** : PR réservées aux collaborateurs, issues d'inconnus ignorées par les agents, forks refusés par la porte.
- **Calcul GitHub** : contrôles complets lancés d'abord dans la session cloud de l'agent, pour que la CI ne tourne en général qu'une fois. Un seul job de CI, exécutions dépassées annulées, cache, déploiements de préproduction regroupés, runner à 1 cœur (0,002 $/min) pour la porte et la relecture. Consommation lue par l'API de facturation (droit `Plan` en lecture sur le jeton de l'usine).
- **Base de l'estimation de 6 PR par jour** : 18 $ inclus par mois en GitHub Pro, moins 4,50 $ pour le test nocturne de cogwright, sans compter tes propres PR. Environ 0,075 $ par PR, soit 5 min de CI et 6 min de relecture, 1,5 aller-retour en moyenne, puis 2 min de déploiement. Ton offre semble être Pro, mais je n'ai pas pu le lire directement. En offre gratuite (12 $), compter environ 3 PR par jour.

## Sources

- Projets (messages entre Projets, pause, archivage, limites) : https://code.claude.com/docs/en/claude-projects
- Tâches planifiées : https://code.claude.com/docs/en/routines
- Sessions et environnements cloud : https://code.claude.com/docs/en/claude-code-on-the-web et https://code.claude.com/docs/en/cloud-environments
- Mode auto et blocages par défaut : https://code.claude.com/docs/en/permission-modes
- Guide d'Anthropic sur le développement avec des agents (mesures, tests des règles, incidents) : https://claude.com/resources/articles/the-ai-native-sdlc-playbook
- Outils d'agents qui s'améliorent eux-mêmes : https://arxiv.org/abs/2604.25850 (chaque changement porte une prédiction, vérifiée ensuite), https://arxiv.org/abs/2606.09498 (changements minimes, acceptés après tests de non-régression) et https://sakana.ai/dgm/ (dérive observée)
- Mesurer ce que la relecture rate : https://code.claude.com/docs/en/eval-builder
- Fusion selon le risque chez Anthropic : https://claude.dev/blog/our-prs-doubled-every-45-days/
- Boucles et coût : https://claude.com/blog/getting-started-with-loops
- Pratiques de Boris Cherny (résumés de son fil du 23 décembre) : https://flaviocopes.com/boris-cherny-claude-code-2026/ et https://explainx.ai/blog/boris-cherny-how-i-use-claude-code-12-tips-december-2026
- Claude Duet : https://support.claude.com/en/articles/17631495-get-started-with-claude-duet
- Plans et quotas : https://claude.com/pricing et https://support.claude.com/en/articles/19096155
- Calcul GitHub Actions : https://docs.github.com/en/billing/concepts/product-billing/github-actions
- Workflows partagés entre repos privés : https://docs.github.com/en/actions/how-tos/reuse-automations/share-across-private-repositories
- Archivage d'un repo et PR réservées aux collaborateurs : https://docs.github.com/en/repositories/archiving-a-github-repository/archiving-repositories et https://docs.github.com/en/rest/repos/repos
- Protections GitHub : https://docs.github.com/en/get-started/learning-about-github/githubs-plans
- Déclenchement des workflows : https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow
- Jetons GitHub : https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens
- Offres gratuites de bases de données : https://supabase.com/pricing et https://developers.cloudflare.com/d1/platform/limits/
