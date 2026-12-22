/**
 * Schéma du contenu pédagogique (fichiers YAML dans /content).
 *
 * Règle de fiabilité : chaque contenu dit d'où il vient (`origin`). Un texte repris d'un document
 * (`cours`, `td`, `corrige`) renvoie à une page précise d'un PDF (`src`), et `npm run content:check`
 * vérifie que la citation (`quote`) y figure. Un texte original (`redige`, `contributeur`) n'en a pas besoin.
 */
import { z } from 'zod';

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const itemId = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$/;

/** Où se trouve l'information dans les documents d'origine. */
export const SourceRef = z.object({
  /** Chemin du PDF relatif au dossier source de la matière (ex. « Partie_1_Intro/Maths-CM1-Intro.pdf »). */
  file: z.string().min(1),
  page: z.number().int().positive(),
  /** Dernière page si l'information en couvre plusieurs. */
  to: z.number().int().positive().optional(),
  /** Extrait recopié tel quel dans le PDF : sert à vérifier la source automatiquement. */
  quote: z.string().min(12).optional()
});
export type SourceRef = z.infer<typeof SourceRef>;

/**
 * Provenance :
 *  - cours   : repris du support de cours (citation obligatoire)
 *  - td      : énoncé repris d'une feuille de TD/TP (citation obligatoire)
 *  - corrige : solution reprise d'un corrigé officiel (citation obligatoire)
 *  - redige  : texte original écrit par une IA (source facultative)
 *  - contributeur : texte original écrit par une personne (source facultative)
 */
export const Origin = z.enum(['cours', 'td', 'corrige', 'redige', 'contributeur']);
export type Origin = z.infer<typeof Origin>;

const Difficulty = z.union([z.literal(1), z.literal(2), z.literal(3)]);

const Common = {
  id: z.string().regex(itemId, "identifiant : lettres minuscules, chiffres, '.' et '-'"),
  difficulty: Difficulty.default(2),
  origin: Origin,
  src: z.array(SourceRef).default([]),
  tags: z.array(z.string()).default([])
};

const QCommon = { ...Common, prompt: z.string().min(3), explanation: z.string().min(3) };

export const Question = z.discriminatedUnion('type', [
  z.object({
    ...QCommon,
    type: z.literal('mcq'),
    choices: z.array(z.string().min(1)).min(2).max(8),
    answer: z.number().int().min(0)
  }),
  z.object({
    ...QCommon,
    type: z.literal('multi'),
    choices: z.array(z.string().min(1)).min(3).max(8),
    answers: z.array(z.number().int().min(0)).min(1)
  }),
  z.object({ ...QCommon, type: z.literal('tf'), answer: z.boolean() }),
  z.object({
    ...QCommon,
    type: z.literal('numeric'),
    answer: z.number(),
    /** Tolérance absolue. */
    tolerance: z.number().nonnegative().optional(),
    /** Tolérance relative (0.01 = 1 %). Défaut : 1 %. */
    relTolerance: z.number().nonnegative().optional(),
    unit: z.string().optional()
  }),
  z.object({
    ...QCommon,
    type: z.literal('cloze'),
    /** Réponses acceptées (comparaison sans casse, accents ni ponctuation). Le texte contient « ___ ». */
    answers: z.array(z.string().min(1)).min(1)
  })
]);
export type Question = z.infer<typeof Question>;


/**
 * Aide d'un exercice : cachée par défaut, l'étudiant choisit de la montrer. Chaque nature d'aide a sa couleur :
 *  - formule : la formule ou le théorème à utiliser
 *  - methode : comment s'y prendre, étape par étape
 *  - piege   : l'erreur classique à éviter
 *  - rappel  : la notion du cours dont l'exercice dépend
 */
export const Aid = z.object({
  kind: z.enum(['formule', 'methode', 'piege', 'rappel']),
  /** Titre court du bouton (« La formule à utiliser »). Défaut : le nom de la nature. */
  title: z.string().min(2).optional(),
  body: z.string().min(2)
});
export type Aid = z.infer<typeof Aid>;

/**
 * Tâche interactive : un exercice « simplifié » qui se corrige tout seul, à la place d'une case blanche.
 * Chaque tâche vaut un score entre 0 et 1 (crédit partiel). Quatre formes :
 *  - choice : QCM, une ou plusieurs bonnes réponses ;
 *  - fill   : code (ou texte) à trous, chaque trou se complète à la main ou se choisit dans une liste ;
 *  - order  : puzzle, remettre des lignes ou des étapes dans le bon ordre ;
 *  - match  : relier chaque élément de gauche à sa définition de droite.
 */
const TaskCommon = {
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  prompt: z.string().min(3),
  /** Ce qu'il fallait comprendre, affiché après la correction. */
  explain: z.string().optional()
};

export const Task = z.discriminatedUnion('type', [
  z.object({
    ...TaskCommon,
    type: z.literal('choice'),
    choices: z.array(z.string().min(1)).min(2).max(8),
    answers: z.array(z.number().int().min(0)).min(1)
  }),
  z.object({
    ...TaskCommon,
    type: z.literal('fill'),
    /** Le texte du code ; chaque trou s'écrit {{1}}, {{2}}… */
    code: z.string().min(3),
    language: z.string().default('java'),
    blanks: z.array(z.object({
      /** Réponses acceptées (comparaison sans casse ni espaces superflus). */
      answers: z.array(z.string().min(1)).min(1),
      /** Si présent, le trou est une liste de choix (la bonne réponse doit en faire partie). */
      options: z.array(z.string().min(1)).min(2).optional()
    })).min(1)
  }),
  z.object({
    ...TaskCommon,
    type: z.literal('order'),
    /** Dans le BON ordre ; l'interface les mélange. */
    items: z.array(z.string().min(1)).min(2).max(14),
    /** Affiche les lignes en police de code (puzzle de code). */
    code: z.boolean().default(false)
  }),
  z.object({
    ...TaskCommon,
    type: z.literal('match'),
    pairs: z.array(z.object({ left: z.string().min(1), right: z.string().min(1) })).min(2).max(10),
    /** Réponses en trop, pour qu'on ne puisse pas procéder par élimination. */
    distractors: z.array(z.string().min(1)).default([])
  })
]).superRefine((t, ctx) => {
  if (t.type === 'choice') {
    if (t.answers.some((a) => a >= t.choices.length)) ctx.addIssue({ code: 'custom', message: '« answers » hors des choix' });
    if (new Set(t.answers).size !== t.answers.length) ctx.addIssue({ code: 'custom', message: '« answers » en double' });
  }
  if (t.type === 'fill') {
    const holes = [...t.code.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
    const want = t.blanks.map((_, i) => i + 1);
    if (holes.length !== want.length || want.some((n) => !holes.includes(n))) {
      ctx.addIssue({ code: 'custom', message: `le code contient ${holes.length} trou(s) [${holes.join(', ')}] mais ${t.blanks.length} sont décrits (numérotés 1 à ${t.blanks.length})` });
    }
    t.blanks.forEach((b, i) => {
      if (b.options && !b.options.some((o) => b.answers.some((a) => a.trim().toLowerCase() === o.trim().toLowerCase()))) {
        ctx.addIssue({ code: 'custom', message: `trou ${i + 1} : la bonne réponse ne figure pas dans « options »` });
      }
    });
  }
  if (t.type === 'order' && new Set(t.items).size !== t.items.length) ctx.addIssue({ code: 'custom', message: '« items » en double (l’ordre serait ambigu)' });
  if (t.type === 'match') {
    // Plusieurs éléments peuvent avoir la même réponse (classement en catégories) ; un piège ne doit pas, lui, ressembler à une vraie réponse.
    const real = new Set(t.pairs.map((p) => p.right));
    if (t.distractors.some((d) => real.has(d))) ctx.addIssue({ code: 'custom', message: 'un piège (distractors) est aussi une bonne réponse' });
    if (new Set(t.pairs.map((p) => p.left)).size !== t.pairs.length) ctx.addIssue({ code: 'custom', message: 'éléments de gauche en double' });
  }
});
export type Task = z.infer<typeof Task>;

/**
 * Niveau de confiance de la solution d'un exercice :
 *  - officiel     : reprise d'un corrigé fourni par l'enseignant
 *  - calcul       : résultat vérifié par un calcul automatique (tools/verify)
 *  - relu         : rédigée puis relue/validée à la main
 *  - non_verifie  : rédigée à partir de l'énoncé, jamais confrontée à un corrigé → à prendre avec prudence
 */
export const Trust = z.enum(['officiel', 'calcul', 'relu', 'non_verifie']);
export type Trust = z.infer<typeof Trust>;

/**
 * Marche à suivre d'un exercice, question par question : exactement ce qu'il faut FAIRE, dans l'ordre, une action par étape.
 * Chaque étape peut porter un « point de contrôle » : ce qu'on doit trouver à la fin de l'étape, pour savoir qu'on est sur la bonne voie
 * sans qu'on ait à lire le corrigé. L'assistante (ai/assistant.ts) s'en sert pour guider l'étudiant étape par étape.
 */
export const GuideStep = z.object({
  /** L'action à faire, à l'impératif (« Calcule f(0,0) en remplaçant… »). Markdown et LaTeX. */
  do: z.string().min(5),
  /** Ce qu'on doit obtenir à la fin de l'étape (« Tu dois trouver 1/2 »). Caché tant que l'étudiant ne le demande pas. */
  check: z.string().min(3).optional()
});
export const GuideQuestion = z.object({
  /** Numéro tel qu'il figure dans l'énoncé (« 1 », « 2.a »). */
  q: z.string().min(1).max(12),
  /** Ce que demande la question, en quelques mots. */
  title: z.string().min(3),
  steps: z.array(GuideStep).min(2).max(10)
});
export type GuideQuestion = z.infer<typeof GuideQuestion>;

export const Exercise = z.object({
  ...Common,
  title: z.string().min(3),
  statement: z.string().min(5),
  minutes: z.number().int().positive().default(10),
  hints: z.array(z.string()).default([]),
  /** Aides cachables (formule à utiliser, méthode…) : l'étudiant choisit de les afficher ou non. */
  aids: z.array(Aid).default([]),
  /** Questions interactives qui se corrigent seules (QCM, code à trous, puzzle, associations). */
  tasks: z.array(Task).default([]),
  /** La marche à suivre, question par question (voir GuideQuestion). */
  guide: z.array(GuideQuestion).default([]),
  /**
   * Où est le cours qui sert à cet exercice : une ou deux sections de fiches de cours. L'aide « où est le cours ? »
   * en tire le nom de la section et la page exacte du PDF du cours. Réservé aux TD et aux TP.
   */
  needs: z.array(z.object({ chapter: z.string().regex(itemId), section: z.string().regex(slug) })).default([]),
  /**
   * Le corrigé de l'enseignant, repris tel quel (code Java, calcul…) : `teacherSource` dit d'où il vient
   * (fichier du dossier Corrections/). Il s'affiche en vert, étiqueté « corrigé du prof ».
   */
  teacherSolution: z.string().min(5).optional(),
  teacherSource: z.string().min(3).optional(),
  /** Explication pas à pas du corrigé, rédigée par l'IA : affichée à part, étiquetée « Rédigée par IA ». */
  explanation: z.string().min(5).optional(),
  solution: z.string().min(5),
  /** Réponse finale en une ligne, pour s'auto-évaluer vite. */
  final: z.string().optional(),
  /** Ce qui, dans cet exercice, sort du programme du CM : affiché sur sa ligne et en tête de l'exercice. */
  horsProgramme: z.string().min(10).optional(),
  trust: Trust.default('non_verifie')
});
export type Exercise = z.infer<typeof Exercise>;

export const Section = z.object({
  id: z.string().regex(slug),
  title: z.string().min(2),
  kind: z.enum(['notion', 'methode', 'piege', 'formule', 'exemple']).default('notion'),
  body: z.string().min(2),
  origin: Origin.default('redige'),
  src: z.array(SourceRef).default([])
});
export type Section = z.infer<typeof Section>;

/**
 * Vidéo externe : elle sert à comprendre, elle ne remplace pas le cours.
 * Seuls les liens YouTube sont acceptés, et `npm run videos:check` vérifie
 * que chaque lien répond encore (titre et chaîne réels récupérés au passage).
 */
export const Video = z.object({
  title: z.string().min(4),
  url: z
    .string()
    .regex(
      /^https:\/\/(www\.)?(youtube\.com\/(watch\?v=|playlist\?list=|live\/)|youtu\.be\/)[A-Za-z0-9_\-]{6,}/,
      'lien YouTube attendu (https://www.youtube.com/watch?v=…)'
    ),
  /** Chaîne ou auteur, tel qu'affiché par YouTube. */
  channel: z.string().optional(),
  minutes: z.number().int().positive().optional(),
  /** Langue de la vidéo (défaut : français). */
  lang: z.string().default('fr'),
  /** Ce que la vidéo éclaire, en une phrase : ce qu'on y gagne. */
  why: z.string().optional()
});
export type Video = z.infer<typeof Video>;

export const Chapter = z.object({
  id: z.string().regex(itemId),
  subject: z.string().regex(slug),
  title: z.string().min(2),
  /** Résumé de la fiche en une phrase : c'est ce qui s'affiche dans la liste des fiches. */
  abstract: z.string().default(''),
  order: z.number().int(),
  /** Regroupement d'affichage (ex. « CM1 — Fondations », « TD »). */
  part: z.string().default(''),
  /** Chapitre du cours auquel se rattache un TD ou un TP (« Chapitre 1 — L'offre et la demande ») : l'onglet TD regroupe les sujets par chapitre. */
  chapter: z.string().default(''),
  /** Corrigés du prof en PDF pour ce TD (chemin dans le dossier de la matière) : l'onglet TD les montre à côté du sujet. */
  corrections: z.array(z.object({ file: z.string().min(3), page: z.number().int().positive().default(1) })).default([]),
  kind: z.enum(['cours', 'td', 'tp']).default('cours'),
  /**
   * Fiche « Réviser » : les exercices d'examen liés à la notion. Quand une matière en a, son avancement ne compte qu'eux
   * (un exercice rangé sous deux notions compte une fois). `supportExercises` : pour s'entraîner avant, hors décompte.
   */
  examExercises: z.array(z.string().regex(itemId)).default([]),
  supportExercises: z.array(z.string().regex(itemId)).default([]),
  /** Partie annoncée hors programme du DS : la phrase s'affiche sur la fiche ; elle est écartée du QCM chronométré et du plan du jour. */
  horsDs: z.string().min(10).optional(),
  objectives: z.array(z.string()).default([]),
  /** Licence du contenu de la fiche (« CC BY-NC-SA 4.0 » par défaut). */
  licence: z.string().default('CC BY-NC-SA 4.0'),
  /** Ressources reprises ou adaptées : à citer (obligation des licences Creative Commons). */
  credits: z.array(z.object({ title: z.string().min(2), author: z.string().min(2), url: z.string().url(), licence: z.string().min(2) })).default([]),
  videos: z.array(Video).default([]),
  sections: z.array(Section).default([]),
  questions: z.array(Question).default([]),
  exercises: z.array(Exercise).default([])
});
export type Chapter = z.infer<typeof Chapter>;

/**
 * Labo interactif : une simulation qu'on pilote pour voir un concept du cours fonctionner.
 * Le catalogue (`content/labs/catalog.yaml`) dit ce qu'il montre ; une fiche l'insère là où le
 * cours l'explique, par un bloc de code « lab » qui ne contient que son identifiant :
 *
 *     ```lab
 *     dp-observateur
 *     ```
 *
 * Le composant vit dans `web/src/labs/` : un identifiant inconnu d'un côté ou de l'autre est une erreur.
 */
export const Lab = z.object({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  subject: z.string().regex(slug),
  title: z.string().min(4),
  /** Ce qu'on manipule et ce qu'on doit voir, en une ou deux phrases. */
  summary: z.string().min(10),
  /** La notion du cours que le labo illustre (affichée sous le titre). */
  concept: z.string().min(3)
});
export type Lab = z.infer<typeof Lab>;

/**
 * Examen blanc rédigé : un sujet complet, dans le format d'un partiel (parties, questions notées),
 * avec pour chaque question le corrigé, le barème détaillé et les renvois vers les fiches du cours
 * où se trouve ce qu'il fallait savoir. Fichiers : `content/examens/*.yaml`, un sujet par fichier.
 */
export const PaperRef = z.object({
  /** Identifiant de la fiche (ex. « philo.td2 »). */
  chapter: z.string().regex(itemId),
  /** Section précise de la fiche, si le renvoi est ciblé. */
  section: z.string().regex(slug).optional()
});
export type PaperRef = z.infer<typeof PaperRef>;

/**
 * Annale : un sujet réellement tombé (examen ou rattrapage d'une année passée), retranscrit fidèlement puis corrigé.
 * Le PDF d'origine reste consultable (`file`). La correction est dite **officielle** quand elle vient d'un fichier de
 * l'enseignant (`correctionFile`), **ia** quand elle a été rédigée par l'IA, **mixte** quand certaines questions
 * seulement ont un corrigé officiel (voir `PaperQuestion.answerBy`).
 */
export const Annale = z.object({
  year: z.number().int().min(2000).max(2100),
  session: z.enum(['examen', 'rattrapage']),
  /** PDF du sujet, relatif au dossier source de la matière (ex. « Annales/Examen-2021.pdf »). */
  file: z.string().min(1),
  correction: z.enum(['officielle', 'mixte', 'ia']),
  /** PDF du corrigé officiel, s'il existe. */
  correctionFile: z.string().min(1).optional(),
  /** Public ou filière du sujet quand il y en a plusieurs la même année (« GI », « MI-GSI »…). */
  track: z.string().min(1).optional()
});
export type Annale = z.infer<typeof Annale>;

/**
 * « Où est le cours ? » d'une question d'annale : soit une section de fiche (`chapter` + `section`), soit, quand la
 * notion n'a pas de fiche, une page précise du PDF du cours (`file` relatif au dossier source de la matière).
 */
export const PaperNeed = z.union([
  z.object({ chapter: z.string().regex(itemId), section: z.string().regex(slug) }),
  z.object({
    file: z.string().min(1),
    page: z.number().int().min(1),
    to: z.number().int().min(1).optional(),
    /** Ce qu'on y trouve : « Théorème de Bayes ». */
    title: z.string().min(2),
    /** Le cours : « CM2 — Estimation par intervalles de confiance ». */
    course: z.string().min(2)
  })
]);
export type PaperNeed = z.infer<typeof PaperNeed>;

export const PaperQuestion = z.object({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  points: z.number().positive().max(20),
  prompt: z.string().min(3),
  /** Corrigé rédigé (Markdown, LaTeX). */
  answer: z.string().min(3),
  /** Barème détaillé : « 1 pt : … », « 0,5 pt : … ». */
  grading: z.array(z.string().min(3)).default([]),
  /** Renvois vers les fiches du cours (obligatoires pour un sujet blanc ; facultatifs pour une annale d'une matière sans fiche). */
  refs: z.array(PaperRef).default([]),
  /** « Où est le cours ? » : à défaut, déduit des `refs` ciblant une section. */
  needs: z.array(PaperNeed).default([]),
  /** Tâches interactives de la question : si elles existent, la note proposée vient de leur correction automatique. */
  tasks: z.array(Task).default([]),
  /** Aides cachables, comme pour les exercices de TD. */
  aids: z.array(Aid).default([]),
  /** D'où vient le corrigé de cette question : `prof` (corrigé officiel) ou `ia`. Défaut : voir `Annale.correction`. */
  answerBy: z.enum(['prof', 'ia']).optional()
});
export type PaperQuestion = z.infer<typeof PaperQuestion>;

export const Paper = z.object({
  id: z.string().regex(itemId),
  subject: z.string().regex(slug),
  title: z.string().min(4),
  /** Durée de l'épreuve, en minutes. */
  minutes: z.number().int().min(15).max(300),
  /** Documents autorisés (« Aucun document », « Une feuille A4 manuscrite »…). */
  documents: z.string().default('Aucun document'),
  /** Ce que le sujet couvre, en une phrase (liste des sujets). */
  summary: z.string().min(10),
  /** Consignes générales en tête de copie. */
  intro: z.string().default(''),
  parts: z.array(z.object({
    title: z.string().min(2),
    /** Mise en situation commune aux questions de la partie (énoncé, code, données). */
    intro: z.string().default(''),
    questions: z.array(PaperQuestion).min(1)
  })).min(1),
  origin: Origin.default('redige'),
  trust: Trust.default('non_verifie'),
  /** `blanc` : sujet rédigé pour s'entraîner (noté sur 20) ; `annale` : sujet réel d'une année passée. */
  kind: z.enum(['blanc', 'annale']).default('blanc'),
  annale: Annale.optional()
}).superRefine((p, ctx) => {
  if (p.kind === 'annale' && !p.annale) ctx.addIssue({ code: 'custom', message: "une annale doit porter son bloc « annale » (année, session, fichier, correction)" });
  if (p.kind === 'blanc' && p.annale) ctx.addIssue({ code: 'custom', message: "« annale » n'a de sens que pour kind: annale" });
  if (p.kind === 'blanc') {
    for (const part of p.parts) for (const q of part.questions) {
      if (q.refs.length === 0) ctx.addIssue({ code: 'custom', message: `question ${q.id} : au moins un renvoi vers une fiche du cours (refs)` });
    }
  }
});
export type Paper = z.infer<typeof Paper>;

/**
 * QCM « Spécial examen » (`content/express/<matière>.yaml`) : les sujets d'annales découpés dans leur PDF, avec pour
 * chaque question une décision brève à prendre — la bonne formule ou la bonne méthode. Une zone [haut, bas] est une
 * fraction de la hauteur de la page.
 */
const Zone = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).refine(([a, b]) => b > a, 'zone vide : [haut, bas] avec haut < bas');

export const ExpressQuestion = z.object({
  id: z.string().regex(slug),
  type: z.string().regex(slug),
  /** La question dans le PDF (surlignée). */
  at: Zone,
  /** Contexte montré au-dessus, à la place de celui de l'exercice ([] : aucun). */
  intro: z.array(Zone).optional(),
  q: z.string().min(3),
  ok: z.string().min(1),
  no: z.array(z.string().min(1)).min(1).max(3),
  /** Le réflexe à retenir, en une ligne. */
  why: z.string().min(3)
});

export const Express = z.object({
  subject: z.string().regex(slug),
  title: z.string().min(4),
  summary: z.string().min(10),
  /** Les grands types d'exercices : comment les reconnaître, et la marche à suivre avec ses formules. */
  types: z.array(z.object({ id: z.string().regex(slug), title: z.string().min(3), spot: z.string().min(5), steps: z.array(z.string().min(3)).min(2), traps: z.array(z.string().min(3)).default([]) })).min(1),
  exercises: z.array(z.object({
    id: z.string().regex(slug),
    /** L'annale d'où vient l'exercice : son PDF est celui qui est découpé. */
    paper: z.string().regex(itemId),
    label: z.string().min(3),
    page: z.number().int().positive(),
    /** L'exercice entier, pour le revoir en grand. */
    whole: Zone,
    intro: z.array(Zone).default([]),
    questions: z.array(ExpressQuestion).min(1)
  })).min(1)
});
export type Express = z.infer<typeof Express>;

/**
 * Exercices pas à pas du « Spécial examen » (`content/pas-a-pas/<matière>-*.yaml`) : un exercice d'annale déroulé question par
 * question ; à chaque étape on choisit la méthode, la formule ou la conclusion, sans calculer.
 */
export const WalkthroughStep = z.object({
  id: z.string().regex(slug),
  kind: z.enum(['methode', 'formule', 'resultat', 'conclusion']),
  q: z.string().min(3),
  ok: z.string().min(1),
  /** Les mauvaises réponses, chacune avec la raison de son refus. */
  no: z.array(z.object({ a: z.string().min(1), why: z.string().min(3) })).min(1).max(3),
  why: z.string().min(3),
  /** Ce que le bon choix donne : le calcul fait à la place de l'élève. */
  gives: z.string().min(1).optional()
});
export type WalkthroughStep = z.infer<typeof WalkthroughStep>;

export const Walkthrough = z.object({
  subject: z.string().regex(slug),
  exercises: z.array(z.object({
    id: z.string().regex(slug),
    paper: z.string().regex(itemId),
    label: z.string().min(3),
    title: z.string().min(3),
    page: z.number().int().positive(),
    whole: Zone,
    questions: z.array(z.object({
      id: z.string().regex(slug),
      /** Le numéro tel qu'il est écrit sur le sujet (« 2.b »). */
      label: z.string().min(1),
      intro: z.array(Zone).default([]),
      at: Zone,
      steps: z.array(WalkthroughStep).min(1),
      /** Ce qu'on garde pour les questions suivantes. */
      keep: z.string().min(3),
      /** La rédaction à mettre sur la copie. */
      copy: z.string().min(10)
    })).min(1)
  })).min(1)
});
export type Walkthrough = z.infer<typeof Walkthrough>;

/**
 * Pratique UML d'un design pattern (`content/uml/pattern-*.yaml`) : les diagrammes de référence du pattern, chacun vu
 * « de différentes manières » (structure générale du CM, exemple du cours, diagramme du TD tiré du code du prof), et ce
 * qu'il faut pour apprendre à les reproduire sans faute : la construction guidée (`walk`), le pourquoi de chaque élément
 * (`why`), les variantes tolérées (`accept`) et les classes pièges de l'éditeur (`distractors`).
 *
 * Les clés de `why`, `accept` et `walk.add` désignent un élément du diagramme : le nom d'une classe (`Decorator`) ou une
 * relation écrite comme dans le bloc UML (`ConcreteDecoratorA --|> Decorator`). `npm run content:check` vérifie qu'elles existent.
 */
export const UmlWalkStep = z.object({
  /** Ce qu'on ajoute et pourquoi (Markdown). */
  say: z.string().min(5),
  /** Classes et relations révélées à cette étape. */
  add: z.array(z.string().min(1)).default([]),
  /** `kind` : pour chaque relation ajoutée, l'étudiant choisit d'abord sa nature (et son sens) avant de la voir. */
  ask: z.enum(['kind', 'none']).default('kind')
});
export type UmlWalkStep = z.infer<typeof UmlWalkStep>;

export const UmlAccept = z.union([
  /** Une relation dessinée autrement mais juste aussi (`alt` : d'autres écritures de la même relation). */
  z.object({ edge: z.string().min(5), alt: z.array(z.string().min(5)).min(1), note: z.string().min(5) }),
  /** Une classe dont la nature peut varier (interface ou classe abstraite, par exemple). */
  z.object({ node: z.string().min(1), kinds: z.array(z.enum(['class', 'abstract', 'interface'])).min(2), note: z.string().min(5) })
]);
export type UmlAccept = z.infer<typeof UmlAccept>;

export const UmlDiagram = z.object({
  id: z.string().regex(slug),
  title: z.string().min(3),
  /**
   * structure : la structure générale du CM (rôles du GoF) ; cours : l'exemple du cours (éditeur de texte) ; td : le TD,
   * d'après le code du prof ; fiche : le diagramme de base d'une fiche de révision ; exercice : le corrigé de son exercice type DS.
   */
  view: z.enum(['fiche', 'exercice', 'structure', 'cours', 'td']),
  origin: Origin,
  src: z.array(SourceRef).default([]),
  /** Pour un diagramme tiré du code du prof : le fichier d'origine (« Corrections/TD3.jar · src/order »). */
  teacherSource: z.string().min(3).optional(),
  /** Le code Java dont le diagramme est la traduction (code du prof pour un TD, code du CM pour l'exemple du cours). */
  code: z.string().min(5).optional(),
  /** Le diagramme de référence, dans le langage de web/src/uml.ts. */
  uml: z.string().min(5),
  /** Comment le prof le dessine, et ce qui diffère de la notation UML 2 (Markdown). */
  notes: z.string().default(''),
  why: z.record(z.string(), z.string().min(5)).default({}),
  accept: z.array(UmlAccept).default([]),
  distractors: z.array(z.string().min(1)).default([]),
  walk: z.array(UmlWalkStep).default([])
});
export type UmlDiagram = z.infer<typeof UmlDiagram>;

export const UmlPattern = z.object({
  id: z.string().regex(slug),
  subject: z.string().regex(slug),
  /** La fiche du pattern. */
  chapter: z.string().regex(itemId),
  /** La section de la fiche qui décrit sa structure. */
  section: z.string().regex(slug).optional(),
  family: z.enum(['creation', 'structure', 'comportement']),
  name: z.string().min(3),
  /** Nom anglais du GoF (« Decorator »). */
  en: z.string().min(3),
  order: z.number().int(),
  /** L'intention, en une phrase. */
  intent: z.string().min(10),
  /** Les participants : rôle du GoF et ce qu'il fait. */
  roles: z.array(z.object({ name: z.string().min(1), does: z.string().min(5) })).min(1),
  diagrams: z.array(UmlDiagram).min(1)
});
export type UmlPattern = z.infer<typeof UmlPattern>;

/**
 * Notion clé du diagramme de classes (`content/uml/notions.yaml`) : ce que c'est, comment on la dessine, sa traduction
 * en Java, quand l'utiliser, les pièges, et les exercices pour l'apprendre par cœur (tâches qui se corrigent seules).
 * Aucun support UML du prof n'a été déposé : ces notions sont rédigées par l'IA et le disent ; `src` renvoie aux pages du
 * CM où la notion apparaît dans un diagramme.
 */
export const UmlNotion = z.object({
  id: z.string().regex(slug),
  group: z.enum(['classes', 'relations', 'choisir']),
  title: z.string().min(3),
  /** Résumé d'une ligne (liste des notions, mémo). */
  short: z.string().min(5),
  body: z.string().min(10),
  /** Traduction Java (bloc de code). */
  java: z.string().optional(),
  /** Quand l'utiliser (Markdown). */
  when: z.string().default(''),
  pitfalls: z.array(z.string().min(5)).default([]),
  /** Les patterns où on la retrouve, et à quel endroit du diagramme. */
  patterns: z.array(z.object({ pattern: z.string().regex(slug), where: z.string().min(3) })).default([]),
  src: z.array(SourceRef).default([]),
  tasks: z.array(Task).default([])
});
export type UmlNotion = z.infer<typeof UmlNotion>;

export const Subject = z.object({
  id: z.string().regex(slug),
  name: z.string(),
  short: z.string(),
  /** Code court (2 à 4 lettres) : sert aux références de catalogue (OPT·CM2·p.14). */
  code: z.string().regex(/^[A-Z0-9]{2,4}$/),
  /** Classe, année ou groupe visé (« 3e », « Tle », « L1 », « BTS SIO ») : sert à regrouper les matières. */
  level: z.string().min(1).max(40),
  /** Rang d'affichage. */
  order: z.number().int().default(99),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  /** Coefficient dans la moyenne (calculateur de notes). */
  coef: z.number().nonnegative().default(1),
  /** Note sous laquelle la matière est signalée, ou null. */
  threshold: z.number().nullable().default(null),
  /** ET = examen terminal ; CC = contrôle continu ; CCI = contrôle continu intégral. */
  control: z.enum(['ET', 'CC', 'CCI']).default('CC'),
  /** Forme de l'épreuve (E = écrit, O = oral). */
  exam: z.string().default('E'),
  /** Dossier des supports, relatif à SOURCES_DIR. null tant que rien n'a été déposé. */
  sourceDir: z.string().nullable().default(null),
  /**
   * Fichiers du dossier à laisser de côté (expressions régulières sur le chemin relatif, sans casse) : fiches faites par
   * une IA, scripts, brouillons. Ils ne sont ni indexés, ni publiés, ni cités.
   */
  ignore: z.array(z.string()).default([]),
  teacher: z.string().optional(),
  summary: z.string().default(''),
  /** Ce que les cours et TD doivent couvrir — alimente le suivi « reste à recevoir ». */
  topics: z.array(z.string()).default([])
});
export type Subject = z.infer<typeof Subject>;
