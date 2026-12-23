# ReviseLibre

Plateforme de révision gratuite pour le collège et le lycée : fiches de cours, QCM, exercices qui se corrigent seuls, contrôles blancs, répétition espacée, planning, suivi de progression et carnets manuscrits. Chacun l'héberge où il veut, pour un usage non commercial.

> **Projet indépendant, non officiel.** Les contenus d'exemple ont été écrits par une IA (Claude, d'Anthropic) et **n'ont pas été relus par un enseignant**. Relis-les avant de t'en servir avec des élèves.

![Démonstration : choisir sa classe, ouvrir une matière, lire la fiche, répondre au QCM et faire un exercice corrigé automatiquement](docs/demo.gif)

| Les matières d'une classe | Une fiche de cours |
| :---: | :---: |
| ![Les matières de quatrième](docs/captures/matieres.png) | ![La fiche sur le théorème de Pythagore](docs/captures/cours.png) |
| **Un QCM expliqué** | **Un exercice corrigé tout seul** |
| ![Une question de QCM avec sa correction](docs/captures/qcm.png) | ![Un exercice à trous noté 100 %](docs/captures/exercice.png) |

## Carnets manuscrits

Écris à la main dans le site, au stylet, au doigt ou à la souris, comme dans un cahier.

![Un carnet ouvert : le théorème de Pythagore écrit à la main avec un triangle, des couleurs et un surligneur](docs/captures/carnets.png)

- Carnets, dossiers, modèles de pages, stylos, surligneur, gomme, lasso, formes, tableaux, texte, images, annuler et rétablir.
- Annoter un PDF, exporter en PDF, sauvegarder dans un fichier `.carnets` et le restaurer.
- **Les notes restent sur tes appareils** : le site ne les reçoit pas et ne les enregistre pas.
- **Synchronisation directe** entre deux appareils du même compte : ouvre « Carnets » sur les deux, sur le même Wi-Fi, touche « Synchroniser », puis « Accepter » sur les deux. Le serveur sert seulement à les mettre en relation.
- **Depuis une tablette** : mets `HOST=0.0.0.0` dans `.env`, relance, puis ouvre `http://adresse-IP-de-ton-ordinateur:4000`. Les appareils du même réseau atteignent alors la page de connexion.

Bon à savoir : les notes sont rangées par adresse de site (changer d'adresse donne un rangement vide : passe par une sauvegarde), et un navigateur peut effacer des données s'il manque de place, alors sauvegarde de temps en temps. Essayé dans Chrome avec un stylet et un doigt simulés, pas encore sur une vraie tablette.

## Créer ta plateforme avec tes cours

Le dépôt contient un guide pour assistant IA : il te pose les questions, rédige les fiches et les exercices à partir de tes cours, vérifie, lance le site et t'aide à le mettre en ligne, **étape par étape**.

**Avec [Claude Code](https://claude.com/claude-code), dépôt cloné** : ouvre le dossier et demande « crée ma plateforme » (ou tape `/creer-ma-plateforme`).

**Avec Claude Code, sans rien cloner** : installe le plugin, puis demande « crée ma plateforme ». Dans la discussion (application ou terminal) :

```text
/plugin marketplace add amrxyz/ReviseLibrement
/plugin install reviselibre@reviselibre
```

**Avec un autre assistant** (Codex, Gemini, Cursor, opencode…) qui sait lire des fichiers et lancer des commandes, colle-lui ceci :

```text
Clone https://github.com/amrxyz/ReviseLibrement.git, lis AGENTS.md et guide-moi pas à pas pour créer ma plateforme de révision.
```

Avec une simple discussion sans terminal, donne-lui le contenu de [SKILL.md](.claude/skills/creer-ma-plateforme/SKILL.md) : il te dictera les commandes une par une.

Une fois installé, un double-clic sur `Lancer.bat` (Windows) ou `Lancer.command` (Mac) rallume le site et ouvre le navigateur.

Perdu en route ? Cette commande dit où tu en es et quoi faire ensuite :

```bash
node scripts/plateforme.mjs suivant
```

À la main, les mêmes outils :

```bash
node scripts/plateforme.mjs etat                 # ce que contient le site
node scripts/plateforme.mjs garder 3e 2de --oui  # ne garder que certaines classes
node scripts/plateforme.mjs vider --oui          # partir de zéro
node scripts/plateforme.mjs nom "Mon site"       # le renommer
```

Ce qui sort du site est déplacé dans `data/corbeille/`. Les cours d'un professeur ou d'un manuel restent pour un usage privé : ne les publie pas, et garde alors ton dépôt privé.

## Démarrer

Il faut Node 22.18 ou plus récent.

```bash
npm install
npm run build
npm start        # http://127.0.0.1:4000
```

Le premier compte créé devient administrateur. Les inscriptions sont ensuite **fermées** par défaut : voir `.env.example` (`SIGNUP`, `INVITE_CODE`).

| Commande | Rôle |
| --- | --- |
| `npm run dev` | développement avec rechargement (http://localhost:5173) |
| `npm run content:check` | valide les fiches et rejoue les vérifications de calcul |
| `npm run programmes` | met à jour la liste des programmes officiels |
| `npm test` / `npm run typecheck` | tests et types |

## Contenu fourni

Soixante-neuf matières, de la 6e à la terminale (voie générale). Chaque matière affiche la liste de ses chapitres ; **les 575 chapitres prévus, de la 6e à la terminale, sont rédigés** (fiche, QCM, exercice par chapitre). Textes non relus par un professeur. Chaque élève choisit sa classe sur l’accueil.

## Ajouter du contenu

```
content/subjects/<matière>.yaml      nom, classe (level), couleur, coefficient
content/<matière>/NN-titre.yaml      une fiche : sections, questions, exercices
content/examens/<nom>.yaml           un contrôle blanc
server/verify/*.ts                   recalcule les résultats marqués « trust: calcul »
```

Le plus simple est de copier `content/maths4e/01-pythagore.yaml`. Voir [CONTRIBUTING.md](CONTRIBUTING.md).

## Sources et droits

- **Programmes** : `web/public/programmes-officiels.json` vient des jeux de données [programmes](https://data.education.gouv.fr/explore/dataset/fr-en-programmes-enseignement-2nd-degre/) et [compléments](https://data.education.gouv.fr/explore/dataset/fr-en-complements-programmes-second-degre/) du ministère de l'Éducation nationale, sous Licence Ouverte 2.0. Ce sont des liens vers les textes officiels, pas des cours ni des exercices.
- **Cours et exercices** : il n'existe pas, à notre connaissance, de base officielle d'exercices librement réutilisable. Avant de reprendre une ressource, vérifie sa licence.

| Ressource | Ce qu'on peut en faire (vérifié en décembre 2026) |
| --- | --- |
| [Wikiversité](https://fr.wikiversity.org) | textes sous CC BY-SA 4.0 : réutilisables en les créditant, mais ils gardent leur licence |
| [CoopMaths / MathALÉA](https://coopmaths.fr/www/mentions_legales/) | textes sous CC BY-SA 4.0, logiciel sous AGPL-3.0 |
| [lelivrescolaire.fr](https://www.lelivrescolaire.fr/informations/conditions-d-utilisation) | une partie seulement est sous licence libre, avec clause non commerciale : à éviter |
| Sésamath, Vikidia, Éduscol, annales du brevet et du bac | licence non vérifiée ici : ne rien copier sans l'avoir lue |

Une ressource reprise se déclare dans le champ `credits` de la fiche ; il s'affiche en bas de la page.

## Héberger

- **Docker** : `docker compose up -d --build` (configuration non testée).
- **Cloudflare** (offre gratuite) : remplace `exemple.pages.dev` dans `wrangler.jsonc` et `cloudflare/pages/wrangler.jsonc`, puis `npm run cf:deploy` (non testé sur ce dépôt).

Si des mineurs ouvrent un compte, tu es responsable de leurs données : en France, l'accord d'un parent est nécessaire avant 15 ans. L'application ne demande ni adresse e-mail ni nom réel, mais les pseudos apparaissent au classement.

## Assistante et IA

L'assistante vocale et la connexion à un assistant externe (Claude, ChatGPT, Gemini) sont facultatives. Un service externe reçoit alors le contenu envoyé, et ses conditions d'âge s'appliquent.

## Licences

**Usage non commercial uniquement.** Tout usage commercial demande l'accord écrit d'amrxyz ([ouvre une demande](https://github.com/amrxyz/ReviseLibrement/issues)).

- Code : [PolyForm Noncommercial 1.0.0](LICENSE).
- Contenus de `content/` : [CC BY-NC-SA 4.0](LICENSE-CONTENU.md).
- Les programmes officiels (Licence Ouverte 2.0) et les bibliothèques utilisées gardent leurs propres licences.

Le code source est public, mais ce n'est pas une licence « open source » au sens strict, qui autoriserait l'usage commercial.
