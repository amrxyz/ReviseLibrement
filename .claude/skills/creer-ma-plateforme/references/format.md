# Format du contenu

Le schéma qui fait foi est `server/src/content/schema.ts`. En cas de doute, lis-le ; `npm run content:check` refuse tout écart.

```
content/subjects/<id>.yaml         la matière
content/<id>/NN-titre.yaml         une fiche (cours, TD ou TP)
content/examens/<nom>.yaml         un contrôle blanc
server/verify/perso.ts             recalcul des exercices « trust: calcul »
sources/<dossier>/*.pdf            les documents d'origine (non versionnés)
```

## Matière

```yaml
id: droit-l1                 # minuscules, chiffres, tirets ; aussi le nom du dossier des fiches
name: Droit constitutionnel
short: Droit consti
code: DC1                    # 2 à 4 majuscules ou chiffres
level: L1                    # texte libre : « 3e », « Tle », « L1 », « BTS SIO »
order: 1                     # ordre d'affichage (les niveaux suivent cet ordre)
color: "#4c78c2"
coef: 3                      # facultatif
summary: Institutions et régimes politiques.
sourceDir: "Droit constitutionnel"   # relatif à sources/ ; null sans documents
ignore: []                   # expressions régulières de fichiers à ne pas lire ni publier
topics:
  - La séparation des pouvoirs
```

## Fiche

```yaml
id: droit-l1.separation-des-pouvoirs      # commence par « <matière>. »
subject: droit-l1
title: "La séparation des pouvoirs"
abstract: "Une phrase affichée dans la liste."
order: 1
part: "Chapitre 1"
kind: cours                  # cours | td | tp
licence: "Usage privé"       # à mettre pour des cours qu'on n'a pas le droit de diffuser
objectives: ["Distinguer les trois pouvoirs."]
sections:
  - id: principe
    title: "Le principe"
    kind: notion             # notion | methode | formule | piege | exemple
    origin: cours
    src: [{ file: "CM1.pdf", page: 4, quote: "le pouvoir arrête le pouvoir" }]
    body: |
      Markdown et LaTeX ($x^2$, ou $$…$$ sur sa propre ligne).
questions:
  - id: droit-l1.separation-des-pouvoirs.q1   # unique dans tout le site
    type: mcq                # une seule bonne réponse ; answer = rang à partir de 0
    origin: redige
    prompt: "Qui vote la loi ?"
    choices: ["Le législatif", "L'exécutif", "Le judiciaire"]
    answer: 0
    explanation: "C'est la définition du pouvoir législatif."
```

`src.file` est le chemin relatif au `sourceDir`, `page` commence à 1, `quote` fait au moins 12 caractères et se recopie telle quelle depuis la page.

Autres types de questions (mêmes champs `id`, `origin`, `prompt`, `explanation`) :

| type | champs |
| --- | --- |
| `multi` | `choices` (3 à 8), `answers: [0, 2]` |
| `tf` | `answer: true` |
| `numeric` | `answer: 4.8`, `unit`, `tolerance` ou `relTolerance` facultatifs. Sans tolérance : un entier doit être exact, un décimal est accepté à 1 % près |
| `cloze` | `prompt` contient `___`, `answers: ["sénat", "le sénat"]` |

## Exercice

Sous `exercises:` dans la fiche.

```yaml
  - id: droit-l1.separation-des-pouvoirs.ex1
    title: "Qui fait quoi ?"
    origin: redige
    trust: relu              # officiel | calcul | relu | non_verifie
    difficulty: 2            # 1, 2 ou 3
    minutes: 8
    statement: "Associe chaque acte au pouvoir qui le prend."
    hints: []
    aids: [{ kind: rappel, body: "Trois pouvoirs." }]    # formule | methode | piege | rappel
    tasks:
      - id: associer
        type: match          # 2 à 10 paires
        prompt: "Associe."
        pairs:
          - { left: "Voter une loi", right: "Législatif" }
          - { left: "Juger un litige", right: "Judiciaire" }
        distractors: ["Fédéral"]
    solution: |
      La correction rédigée.
    final: "La réponse en une ligne"
```

Les exercices d'une fiche s'affichent en bas de celle-ci (« Pour t'entraîner »).

Deux champs facultatifs :

- `tags: ["entrainement"]` : exercice que tu ajoutes, en plus de ceux du cours ou des TD. Il est rangé dans l'onglet « Exos supp » de la matière.
- `guide` : la marche à suivre, question par question, qu'on peut afficher pendant l'exercice. 2 à 10 étapes par question, chacune avec `do` (l'action) et, si utile, `check` (ce qu'on doit trouver).

```yaml
    guide:
      - q: "1"
        title: "Classer chaque acte"
        steps:
          - do: "Repère qui prend l'acte."
          - do: "Demande-toi s'il crée, applique ou fait respecter la règle."
            check: "Voter une loi crée la règle."
```

Mets `trust: non_verifie` si rien n'a contrôlé la solution. `relu` veut dire qu'une personne l'a relue : ne le mets pas de ta propre initiative.

### Les quatre tâches qui se corrigent seules

- `choice` : `choices` (2 à 8), `answers: [0]`.
- `match` : voir ci-dessus. `right` est du texte brut (pas de LaTeX).
- `order` : `items` (2 à 14) **dans le bon ordre**, texte brut, sans doublon. N'utilise `order` que si un seul ordre est juste.
- `fill` : texte à trous.

```yaml
      - id: trous
        type: fill
        prompt: "Complète."
        language: phrase     # toujours l'écrire : la valeur par défaut est « java »
        code: |
          Le Parlement comprend l'Assemblée et le {{1}}.
        blanks:
          - answers: ["Sénat"]
            options: ["Sénat", "Conseil d'État"]     # facultatif : liste déroulante
```

`language` : `phrase` (texte ordinaire), `math` (LaTeX écrit à la main), `text` (mis en formule automatiquement), ou un langage de code (`python`, `sql`, `c`…). Chaque trou `{{n}}` apparaît une seule fois, numérotés à partir de 1. Avec `phrase`, la majuscule et l'apostrophe du téléphone sont acceptées ; dans les autres langages la casse compte. Liste les autres écritures possibles dans `answers`.

## Contrôle blanc

```yaml
id: droit-l1.controle-1      # commence par « <matière>. »
subject: droit-l1
title: "Contrôle blanc"
minutes: 60
documents: "Aucun document"
summary: "Ce que couvre le sujet."
parts:
  - title: "Partie 1"
    questions:
      - id: q1
        points: 20           # le total du sujet fait exactement 20
        prompt: "Question."
        answer: "Corrigé."
        grading: ["2 pts : …"]
        refs: [{ chapter: droit-l1.separation-des-pouvoirs, section: principe }]   # au moins un
```

## Recalculer les résultats

Un exercice `trust: calcul` exige une vérification du même identifiant, qui **recalcule** le résultat au lieu de le recopier.

```ts
// server/verify/perso.ts
import assert from 'node:assert/strict';

export const checks: Record<string, () => void> = {
  'maths-l1.integrales.ex1': () => assert.ok(Math.abs(3 ** 3 / 3 - 9) < 1e-9)
};
```

## Pièges courants

- YAML : mets entre guillemets tout texte contenant `: ` ou commençant par `[`, `{`, `*`, `#`, `"`. Pour du LaTeX, utilise un bloc `|` ou des apostrophes : entre guillemets doubles, `\f` ou `\v` sont des échappements.
- Un identifiant déjà publié ne change plus : la progression des élèves y est attachée.
- Vérifie qu'un QCM n'a qu'une réponse défendable, et que les mauvaises ne sont pas devinables à leur longueur.
