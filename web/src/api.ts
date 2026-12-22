/** Client HTTP typé pour l'API du serveur. */
import { fromPack } from './offline';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    // Hors connexion : une lecture peut être servie par la copie téléchargée (voir offline.ts).
    const kept = method === 'GET' ? await fromPack<T>(path) : null;
    if (kept) return kept;
    throw new ApiError(0, 'network', 'Serveur injoignable. Vérifie ta connexion.');
  }
  // Serveur en panne (ou relais qui ne joint plus l'API) : même repli pour les lectures.
  if (method === 'GET' && res.status >= 500) {
    const kept = await fromPack<T>(path);
    if (kept) return kept;
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'error', data?.message ?? 'Une erreur est survenue.');
  return data as T;
}

export const api = {
  get: <T,>(path: string) => request<T>('GET', path),
  post: <T,>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T,>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T,>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: <T,>(path: string) => request<T>('DELETE', path)
};

/* ───────── Types partagés avec le serveur ───────── */

export type Role = 'student' | 'admin';
export interface User { id: number; username: string; displayName: string; role: Role; hasRecoveryCode?: boolean }
export interface Settings {
  daily_minutes: number;
  new_per_day: number;
  desired_retention: number;
  theme: 'auto' | 'light' | 'dark';
  /** 1 = l'étudiant ne veut pas figurer dans le classement. */
  leaderboard_opt_out: number;
}

/** Qui peut se créer un compte : le serveur décide (voir SIGNUP dans .env). */
export interface SignupConfig {
  signupMode: 'closed' | 'invite' | 'open';
  inviteRequired: boolean;
  /** Aucun compte n'existe encore : le premier (administrateur) peut se créer. */
  bootstrap: boolean;
}
export type Control = 'ET' | 'CC' | 'CCI';
export type Origin = 'cours' | 'td' | 'corrige' | 'redige' | 'contributeur';
export type Trust = 'officiel' | 'calcul' | 'relu' | 'non_verifie';

export interface SourceRef { file: string; page: number; to?: number; quote?: string }

export interface ExamInfo {
  date: string | null;
  daysLeft: number | null;
  durationMin: number | null;
  format: string | null;
  allowedDocs: string | null;
  notes: string | null;
}

export interface SubjectStat {
  subjectId: string;
  counts: { chapters: number; questions: number; exercises: number };
  /** Exercices faits dont la révision espacée est échue. */
  due: number;
  seenExercises: number;
  quizAccuracy: number | null;
  quizAttempts: number;
  exoMastery: number;
  /** Ce que mesure `readiness` : les TD et TP du prof, ou les exercices d'examen de l'onglet « Réviser » ; puis combien sont validés. */
  masteryBasis?: 'td' | 'examens';
  tdTotal?: number;
  tdDone?: number;
  chaptersDone: number;
  readiness: number | null;
}

export interface SourcesGap { files: number; pages: number; filesCited: number }

export interface SubjectSummary {
  id: string;
  name: string;
  short: string;
  code: string;
  color: string;
  level: string;
  /** Fait partie de la classe choisie. */
  mine: boolean;
  coef: number;
  control: Control;
  threshold: number | null;
  summary: string;
  stats: SubjectStat;
  exam: ExamInfo;
  gap: SourcesGap | null;
}

/** Vidéo externe attachée à une fiche : elle sert à comprendre, pas à remplacer le cours. */
export interface Video {
  title: string;
  url: string;
  channel?: string;
  minutes?: number;
  lang: string;
  why?: string;
}

export interface ChapterRow {
  id: string;
  title: string;
  /** Résumé de la fiche en une phrase. */
  abstract: string;
  part: string;
  kind: 'cours' | 'td' | 'tp';
  order: number;
  /** Code court de la fiche : « CM2 », « TD1 ». */
  label: string;
  objectives: number;
  videos: number;
  counts: { sections: number; formulas: number; questions: number; exercises: number };
  mastery: number;
  due: number;
  status: 'todo' | 'reading' | 'done';
}

/** Un labo interactif : ce qu'il montre, et les fiches qui l'insèrent. */
export interface LabPlacement { chapterId: string; sectionId: string; chapterTitle: string; sectionTitle: string; label: string }
export interface LabInfo { id: string; subject: string; title: string; summary: string; concept: string; placements: LabPlacement[] }

export interface SourceFileRow { path: string; pages: number; cited: boolean; duplicateOf: string | null; lowText: number }

export interface SubjectDetail {
  subject: Omit<SubjectSummary, 'stats' | 'exam' | 'gap' | 'mine'> & { hasSourceDir: boolean; topics: string[] };
  /** Questions du QCM « Spécial examen » (absent ou 0 : pas de QCM). */
  express?: number;
  stats: SubjectStat;
  exam: ExamInfo;
  chapters: ChapterRow[];
  sources: SourceFileRow[];
  otherSources: string[];
}

export interface Section {
  id: string;
  title: string;
  kind: 'notion' | 'methode' | 'piege' | 'formule' | 'exemple';
  body: string;
  origin: Origin;
  src: SourceRef[];
}
export interface ExerciseLite { id: string; title: string; difficulty: 1 | 2 | 3; minutes: number; trust: Trust; lastGrade: number | null }
export interface FormulaLite { id: string; title: string; body: string }

/** Le récapitulatif d'une fiche : ce qu'il faut savoir par cœur, plus la matière brute du récap. */
export interface RecapItem { id: string; title: string; body: string }
export interface FicheRecap { keys: string[]; formulas: RecapItem[]; methodes: RecapItem[]; pieges: RecapItem[] }
export interface FicheRow {
  id: string;
  subjectId: string;
  subject: string;
  code: string;
  color: string;
  /** Code court de la fiche : « CM2 », « TD1 ». */
  label: string;
  title: string;
  abstract: string;
  part: string;
  kind: 'cours' | 'td' | 'tp';
  order: number;
  counts: { sections: number; formulas: number; questions: number; exercises: number; videos: number };
  recap: FicheRecap;
}
export interface FichesResponse { fiches: FicheRow[] }

export interface ChapterFull {
  chapter: {
    id: string; subject: string; title: string; abstract: string; part: string; kind: 'cours' | 'td' | 'tp'; horsDs?: string | null;
    label: string; objectives: string[]; sections: Section[]; formulas: FormulaLite[]; videos: Video[];
    licence: string; credits: { title: string; author: string; url: string; licence: string }[];
    questionCount: number; exercises: ExerciseLite[];
  };
  status: 'todo' | 'reading' | 'done';
}


export type PublicQuestion = {
  id: string; type: 'mcq' | 'multi' | 'tf' | 'numeric' | 'cloze'; prompt: string; difficulty: number;
  tags: string[]; chapterId: string; subjectId: string; choices?: string[]; pick?: number; unit?: string;
};
export interface AnswerResult { correct: boolean; score: number; expected: unknown; explanation: string; origin: Origin; src: SourceRef[] }

export interface MockResult {
  score: number; max: number; onTwenty: number; elapsedMin: number; limitMin: number; overtime: boolean;
  results: { id: string; chapterId: string; prompt: string; type: PublicQuestion['type']; choices?: string[]; answered: boolean; correct: boolean; score: number; expected: unknown; response: unknown; explanation: string; src: SourceRef[] }[];
}
export interface MockRow { id: number; subjectId: string; startedAt: number; minutes: number; limitMin: number; onTwenty: number }

export interface Aid { kind: 'formule' | 'methode' | 'piege' | 'rappel'; title?: string; body: string }
export type Task =
  | { id: string; type: 'choice'; prompt: string; explain?: string; choices: string[]; answers: number[] }
  | { id: string; type: 'fill'; prompt: string; explain?: string; code: string; language: string; blanks: { answers: string[]; options?: string[] }[] }
  | { id: string; type: 'order'; prompt: string; explain?: string; items: string[]; code: boolean }
  | { id: string; type: 'match'; prompt: string; explain?: string; pairs: { left: string; right: string }[]; distractors: string[] };

/** Une section de cours à relire pour un exercice de TD/TP, avec la page exacte du PDF du cours. */
export interface CourseNeed {
  chapterId: string | null; label: string; chapterTitle: string; sectionId: string | null; sectionTitle: string; pages: SourceRef[];
}

export interface PathChapter {
  id: string; title: string; abstract: string; minutes: number; read: boolean;
  quiz: { total: number; correct: number; answered: number; passed: boolean };
  done: boolean; formulas: number;
}
export interface PathExercise {
  id: string; title: string; minutes: number; difficulty: 1 | 2 | 3; lastGrade: number | null; attempts: number; done: boolean; hasHelp: boolean;
}
export interface PathStep {
  id: string; kind: 'cours' | 'td' | 'tp'; label: string; title: string; abstract: string; minutes: number;
  state: 'done' | 'doing' | 'todo'; progress: { done: number; total: number };
  chapters: PathChapter[]; exercises: PathExercise[]; extraExercises: number;
  ficheOnly: boolean;
  needsCourse: { chapterId: string; label: string; title: string }[];
  entry: { chapterId: string };
}
export interface PathResponse {
  steps: PathStep[]; nextStepId: string | null;
  next: { stepId: string; label: string; detail: string; to: string } | null;
  totals: { steps: number; done: number; minutesLeft: number };
}

/** L'espace d'une matière : CM, TD, exercices en plus, QCM (voir server/src/content/space.ts). */
export interface SpacePdf { file: string; title: string; page: number }
export interface SpaceFile { path: string; title: string; pages: number; kind: 'cours' | 'td' | 'tp' | 'annale' | 'guide' | 'corrige' | 'autre' }
export interface SpaceExercise {
  id: string; title: string; minutes: number; difficulty: 1 | 2 | 3; done: boolean; attempts: number; hasHelp: boolean; teacherSolution: boolean; horsDs?: boolean; horsProgramme?: string | null; pdf?: SpacePdf | null;
}
export interface SpaceCm {
  id: string; label: string; title: string; pdfs: SpacePdf[]; state: 'done' | 'doing' | 'todo';
  chapters: { id: string; title: string; minutes: number; formulas: number; read: boolean; horsDs?: boolean; quiz: { total: number; correct: number; answered: number } }[];
}
export interface SpaceTd {
  horsDs?: boolean; id: string; kind: 'td' | 'tp'; label: string; title: string; abstract: string; chapter: string; pdfs: SpacePdf[]; corrections?: SpacePdf[]; videos: number;
  exercises: SpaceExercise[]; done: number; state: 'done' | 'doing' | 'todo';
}
export interface SpaceExtraGroup {
  td: { id: string; label: string; title: string } | null;
  exercises: (SpaceExercise & { from: string })[];
}
export interface SpaceRevision { id: string; title: string; abstract: string; read: boolean; pdf: SpacePdf | null; videos: number; exams?: SpaceExercise[]; support?: SpaceExercise[] }
export interface SpaceQcm { chapterId: string; label: string; title: string; total: number; correct: number; answered: number; horsDs?: boolean }
export interface SpaceResponse {
  cm: SpaceCm[]; td: SpaceTd[]; extras: SpaceExtraGroup[]; qcm: SpaceQcm[]; revision?: SpaceRevision[];
  files: { cm: SpaceFile[]; td: SpaceFile[]; annale: SpaceFile[] };
  uml?: { patterns: number; notions: number };
}

/* ── Atelier UML (content/uml/, schéma dans server/src/content/schema.ts) ── */
export type UmlFamily = 'creation' | 'structure' | 'comportement';
export type UmlAcceptRule =
  | { edge: string; alt: string[]; note: string }
  | { node: string; kinds: ('class' | 'abstract' | 'interface')[]; note: string };
export interface UmlDiagramFull {
  id: string; title: string; view: 'fiche' | 'exercice' | 'structure' | 'cours' | 'td';
  origin: Origin; src: SourceRef[];
  teacherSource?: string; code?: string; uml: string; notes: string;
  why: Record<string, string>; accept: UmlAcceptRule[]; distractors: string[];
  walk: { say: string; add: string[]; ask: 'kind' | 'none' }[];
}
export interface UmlPatternFull {
  id: string; subject: string; chapter: string; section?: string; family: UmlFamily; name: string; en: string; order: number;
  intent: string; roles: { name: string; does: string }[]; diagrams: UmlDiagramFull[];
}
export interface UmlPatternSummary {
  id: string; name: string; en: string; family: UmlFamily; order: number; intent: string; chapter: string;
  diagrams: { id: string; title: string; view: UmlDiagramFull['view'] }[];
}
export interface UmlNotionFull {
  id: string; group: 'classes' | 'relations' | 'choisir'; title: string; short: string; body: string; java?: string; when: string;
  pitfalls: string[]; patterns: { pattern: string; where: string }[]; src: SourceRef[]; tasks: Task[];
}

export interface GuideStep { do: string; check?: string }
export interface GuideQuestion { q: string; title: string; steps: GuideStep[] }

/** Rappel de cours d'une étape : la section de la fiche à relire, le passage utile (formule…) est marqué `hit`. */
export interface StepRecall {
  chapterId: string; label: string; chapterTitle: string; sectionId: string; sectionTitle: string; pages: SourceRef[];
  blocks: { md: string; hit: boolean }[];
}

export interface ExerciseFull {
  exercise: {
    id: string; subjectId: string; chapterId: string; title: string; statement: string; difficulty: 1 | 2 | 3; minutes: number; horsDs?: string | null; horsProgramme?: string | null; revision?: boolean;
    hints: string[]; aids: Aid[]; tasks: Task[]; guide: GuideQuestion[]; needs: CourseNeed[]; teacherSolution?: string; teacherSource?: string; explanation?: string;
    solution: string; final?: string; trust: Trust; origin: Origin; tags?: string[]; src: SourceRef[];
  };
  attempts: { self_grade: number; hints_used: number; seconds: number | null; created_at: number }[];
}

export interface ErrorRow { type: 'question' | 'exercise'; id: string; subjectId: string; chapterId: string; title: string; at: number }

export interface PlanSubject {
  subjectId: string; coef: number; control: Control; exam: ExamInfo; readiness: number | null; due: number;
  priority: number; minutes: number; hasContent: boolean;
  weakest: { chapterId: string; title: string; mastery: number } | null; gap: SourcesGap | null;
}
export type PlanTask =
  | { type: 'quiz'; subjectId: string; chapterId: string; title: string }
  | { type: 'exercise'; subjectId: string; exerciseId: string; title: string };
export interface Plan { budgetMinutes: number; nextExam: { subjectId: string; daysLeft: number } | null; subjects: PlanSubject[]; tasks: PlanTask[] }

export interface Projection {
  start: number; days: number;
  series: { subjectId: string; values: number[] }[];
  exams: { subjectId: string; date: string; daysLeft: number }[];
  hasExamDates: boolean;
}
export interface Overview { streak: number; todayCount: number; last14: { day: string; n: number }[] }

/** Nouveautés du site, jour par jour (rubrique du Relevé). */
export interface NewsItem {
  id: string; type: 'pas' | 'express' | 'annale' | 'blanc' | 'corrige' | 'cm' | 'td' | 'tp' | 'complement' | 'labo' | 'uml';
  subjectId: string; title: string; detail: string; to: string; horsDs: boolean;
}
export interface News { today: string; days: { date: string; items: NewsItem[] }[] }

/** QCM « Spécial examen » : un sujet d'annale découpé dans son PDF, des décisions brèves à prendre. */
export type Zone = [number, number];
export interface ExpressType { id: string; title: string; spot: string; steps: string[]; traps: string[] }
export interface ExpressQuestion { id: string; type: string; q: string; choices: string[]; intro: Zone[]; at: Zone; last: boolean | null }
export interface ExpressExercise { id: string; paper: string; label: string; file: string; page: number; whole: Zone; questions: ExpressQuestion[] }
export interface Express { subjectId: string; title: string; summary: string; types: ExpressType[]; exercises: ExpressExercise[]; walkthroughs: Walkthrough[] }
export interface ExpressResult { correct: boolean; answer: number; why: string }

/** Exercice d'annale pas à pas : à chaque étape, la méthode, la formule ou la conclusion à choisir. */
export interface WalkStep { id: string; kind: 'methode' | 'formule' | 'resultat' | 'conclusion'; q: string; choices: string[]; last: boolean | null }
export interface WalkQuestion { id: string; label: string; intro: Zone[]; at: Zone; keep: string; copy: string; steps: WalkStep[] }
export interface Walkthrough { id: string; paper: string; label: string; title: string; file: string; page: number; whole: Zone; questions: WalkQuestion[] }
export interface WalkResult { correct: boolean; why: string; gives: string | null }

export interface SearchHit { type: 'section' | 'exercise'; id: string; chapterId: string; subjectId: string; title: string; snippet: string }
export interface ExamRow extends ExamInfo { subjectId: string; control: Control }

export interface Report { id: number; itemType: string; itemId: string; message: string; status: 'open' | 'fixed' | 'dismissed'; createdAt: number; author: string | null }

/** Classement : le barème est renvoyé par le serveur pour que l'écran et le calcul ne divergent jamais. */
export type LeaderWindow = 'week' | 'month' | 'all';
export interface LeaderRow {
  rank: number;
  userId: number;
  name: string;
  initials: string;
  isMe: boolean;
  score: number;
  accuracy: number | null;
  /** Minutes de créneaux du planning faites dans la fenêtre. */
  sessionMinutes: number;
  questions: number;
  correct: number;
  exercises: number;
  activeDays: number;
  /** Plus longue série de jours jamais réalisée. */
  bestStreak: number;
  /** Meilleure maîtrise moyenne atteinte (0..1). */
  mastery: number | null;
  points: { volume: number; regularity: number; mastery: number };
}
export interface LeaderWeights { sessionHour: number; question: number; exercise: number; activeDay: number; streakDay: number; masteryMax: number }
export interface Leaderboard {
  window: LeaderWindow;
  /** Jours de la fenêtre, ou null pour « depuis le début ». */
  days: number | null;
  from: number;
  updatedAt: number;
  /** L'utilisateur connecté s'est retiré du classement. */
  optedOut: boolean;
  /** Administrateur retiré du classement : il voit quand même la liste des autres. */
  adminView: boolean;
  participants: number;
  me: LeaderRow | null;
  rows: LeaderRow[];
  weights: LeaderWeights;
}

/** Compte vu par l'administration. */
export interface InviteInfo {
  invite: { code: string; createdAt: number; expiresAt: number; maxUses: number; uses: number };
  settings: { ttlMinutes: number; maxUses: number };
  limits: { ttlMinutes: { min: number; max: number }; maxUses: { min: number; max: number } };
  recent: { code: string; usedAt: number; usedBy: string | null }[];
}

export interface AdminUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  createdAt: number;
  lastLoginAt: number | null;
  isMe?: boolean;
  activity: { reviews: number; questions: number; exercises: number; lastAt: number | null };
}
export interface Finding { level: 'error' | 'warn'; where: string; msg: string }
export interface CoverageRow { subject: string; items: number; cited: number; byOrigin: Record<string, number>; pagesCited: number; pagesTotal: number }
export interface ContentHealth { findings: Finding[]; coverage: CoverageRow[]; totals: { chapters: number; questions: number; exercises: number } }

/* ───────────── Planning de la semaine ───────────── */

export interface StudySlot { id: number; subjectId: string; day: string; startMin: number; minutes: number; note: string | null; done: boolean }
export interface PlanningWeek {
  /** Lundi de la semaine affichée (AAAA-MM-JJ). */
  week: string;
  today: string;
  days: string[];
  slots: StudySlot[];
  /** Temps conseillé par matière pour la semaine, en minutes. */
  targets: { subjectId: string; minutes: number }[];
  exams: { subjectId: string; day: string }[];
  partiels: { start: string; daysLeft: number; weeksLeft: number; weekOf: string };
  budgetMinutes: number;
}

/* ───────────── Examens blancs rédigés ───────────── */

export interface PaperRef { chapter: string; section?: string; label: string; title: string }
export interface PaperQuestion { id: string; points: number; prompt: string; answer: string; grading: string[]; refs: PaperRef[]; needs: CourseNeed[]; tasks: Task[]; aids: Aid[]; answerBy?: 'prof' | 'ia' }
export interface PaperPart { title: string; points: number; intro: string; questions: PaperQuestion[] }
export interface AnnaleInfo { year: number; session: 'examen' | 'rattrapage'; file: string; correction: 'officielle' | 'mixte' | 'ia'; correctionFile?: string; track?: string }
export interface PaperSummary {
  kind: 'blanc' | 'annale'; annale: AnnaleInfo | null;
  id: string; subjectId: string; title: string; minutes: number; documents: string; points: number;
  summary: string; parts: { title: string; points: number }[];
  best: number | null; attempts: number;
}
export interface PaperFull extends Omit<PaperSummary, 'parts'> { intro: string; parts: PaperPart[] }
export interface PaperAttempt { id: number; startedAt: number; finishedAt: number | null; limitMin: number; score: number | null; maxScore: number | null }
