import { catalog } from './catalog.ts';
import { ficheLabel } from './label.ts';
import type { Chapter } from './schema.ts';
import { all } from '../db.ts';

/**
 * Le parcours d'une matière : l'ordre dans lequel faire le cours, puis chaque TD ou TP, puis reprendre le cours.
 *
 * L'ordre est celui des chapitres de la matière (cours et TD/TP entrelacés comme à l'EISTI : le TD1 vient après le
 * cours qui le prépare, le CM suivant après le TD1…). Un « bloc » regroupe les chapitres de cours d'un même CM.
 * Rien n'est jamais verrouillé : le parcours met en avant l'étape suivante, c'est tout.
 *
 * Une étape de cours est faite quand la fiche est marquée lue ET que le QCM du chapitre est réussi à 70 %
 * (au moins 7 questions sur 10 dont la dernière réponse est juste). Une étape de TD/TP est faite quand
 * chaque exercice du prof a été fait au moins une fois et jugé « acquis » (note 2 ou 3 sur 3).
 */
export const QUIZ_PASS = 0.7;

export interface PathChapter {
  id: string; title: string; abstract: string; minutes: number;
  read: boolean;
  quiz: { total: number; correct: number; answered: number; passed: boolean };
  done: boolean;
  formulas: number;
}
export interface PathExercise {
  id: string; title: string; minutes: number; difficulty: 1 | 2 | 3;
  lastGrade: number | null; attempts: number; done: boolean; hasHelp: boolean;
}
export interface PathStep {
  id: string;
  kind: 'cours' | 'td' | 'tp';
  label: string;
  title: string;
  abstract: string;
  minutes: number;
  /** done : terminée ; doing : commencée ; todo : pas encore. `next` est posé sur la première étape non terminée. */
  state: 'done' | 'doing' | 'todo';
  progress: { done: number; total: number };
  chapters: PathChapter[];
  exercises: PathExercise[];
  /** Exercices d'entraînement ajoutés par le site (jamais comptés dans le parcours). */
  extraExercises: number;
  /** TD/TP sans exercice (un sujet à lire) : l'étape se valide en marquant la fiche comme lue. */
  ficheOnly: boolean;
  /** Pour un TD/TP : les fiches de cours à avoir en tête, d'après les renvois « où est le cours ? ». */
  needsCourse: { chapterId: string; label: string; title: string }[];
  /** La fiche à ouvrir pour commencer cette étape. */
  entry: { chapterId: string };
}
export interface PathResponse {
  steps: PathStep[];
  nextStepId: string | null;
  /** Ce qu'il faut faire tout de suite, en une phrase et un lien. */
  next: { stepId: string; label: string; detail: string; to: string } | null;
  totals: { steps: number; done: number; minutesLeft: number };
}

const courseMinutes = (ch: Chapter): number => Math.max(10, Math.round(ch.sections.length * 3 + ch.questions.length));

export function buildPath(userId: number, subjectId: string): PathResponse {
  const cat = catalog();
  const chapters = (cat.chaptersBySubject.get(subjectId) ?? []).slice().sort((a, b) => a.order - b.order);

  const status = new Map(all<{ chapter_id: string; status: string }>('SELECT chapter_id, status FROM chapter_progress WHERE user_id = ? AND subject_id = ?', userId, subjectId).map((r) => [r.chapter_id, r.status]));
  const quizLast = new Map(
    all<{ question_id: string; score: number }>(
      `SELECT question_id, score FROM question_attempts
        WHERE user_id = ? AND subject_id = ? AND id IN (SELECT MAX(id) FROM question_attempts WHERE user_id = ? AND subject_id = ? GROUP BY question_id)`,
      userId, subjectId, userId, subjectId
    ).map((r) => [r.question_id, r.score])
  );
  const exoLast = new Map(
    all<{ exercise_id: string; self_grade: number; n: number }>(
      `SELECT a.exercise_id, a.self_grade, x.n FROM exercise_attempts a
         JOIN (SELECT exercise_id, MAX(id) AS id, COUNT(*) AS n FROM exercise_attempts WHERE user_id = ? AND subject_id = ? GROUP BY exercise_id) x ON x.id = a.id`,
      userId, subjectId
    ).map((r) => [r.exercise_id, r])
  );

  const pathChapter = (ch: Chapter): PathChapter => {
    const total = ch.questions.length;
    const answered = ch.questions.filter((q) => quizLast.has(q.id)).length;
    const correct = ch.questions.filter((q) => (quizLast.get(q.id) ?? 0) >= 0.7).length;
    const passed = total === 0 || correct / total >= QUIZ_PASS;
    const read = status.get(ch.id) === 'done';
    return {
      id: ch.id, title: ch.title, abstract: ch.abstract, minutes: courseMinutes(ch), read,
      quiz: { total, correct, answered, passed }, done: read && passed,
      formulas: ch.sections.filter((s) => s.kind === 'formule').length
    };
  };

  const steps: PathStep[] = [];
  for (const ch of chapters) {
    const label = ficheLabel(ch.part, ch.kind, ch.order, ch.title);
    if (ch.kind === 'cours') {
      const last = steps[steps.length - 1];
      if (last && last.kind === 'cours' && last.label === label) { last.chapters.push(pathChapter(ch)); continue; }
      steps.push({
        id: `cours-${label}-${ch.id}`, kind: 'cours', label, title: (ch.part || ch.title).replace(/^(CM)\s*\d+\s*[—-]\s*/i, '') || ch.title,
        abstract: '', minutes: 0, state: 'todo', progress: { done: 0, total: 0 }, chapters: [pathChapter(ch)], exercises: [], extraExercises: 0, ficheOnly: false, needsCourse: [], entry: { chapterId: ch.id }
      });
      continue;
    }
    const prof = ch.exercises.filter((x) => !x.tags.includes('entrainement'));
    const exercises: PathExercise[] = prof.map((x) => {
      const l = exoLast.get(x.id);
      return { id: x.id, title: x.title, minutes: x.minutes, difficulty: x.difficulty, lastGrade: l?.self_grade ?? null, attempts: l?.n ?? 0, done: (l?.self_grade ?? 0) >= 2, hasHelp: x.needs.length > 0 };
    });
    const need = new Map<string, { chapterId: string; label: string; title: string }>();
    for (const x of ch.exercises) for (const n of x.needs) {
      const c = cat.chapterById.get(n.chapter);
      // Seul le cours déjà vu à ce stade du parcours compte : un renvoi vers un CM qui vient après le TD est une lecture facultative.
      if (c && c.order < ch.order) need.set(c.id, { chapterId: c.id, label: ficheLabel(c.part, c.kind, c.order, c.title), title: c.title });
    }
    steps.push({
      id: ch.id, kind: ch.kind, label, title: ch.title.replace(/^(TD|TP|SE)\s*\d*\s*[—-]\s*/i, '') || ch.title, abstract: ch.abstract,
      minutes: prof.length ? exercises.reduce((n, x) => n + x.minutes, 0) : 20, state: 'todo', progress: { done: 0, total: 0 },
      chapters: [], exercises, extraExercises: ch.exercises.length - prof.length, ficheOnly: prof.length === 0,
      needsCourse: [...need.values()].sort((a, b) => a.label.localeCompare(b.label, 'fr', { numeric: true })),
      entry: { chapterId: ch.id }
    });
  }

  for (const s of steps) {
    if (s.kind === 'cours') {
      s.minutes = s.chapters.reduce((n, c) => n + c.minutes, 0);
      s.progress = { done: s.chapters.filter((c) => c.done).length, total: s.chapters.length };
      const touched = s.chapters.some((c) => c.read || c.quiz.answered > 0);
      s.state = s.progress.done === s.progress.total ? 'done' : touched ? 'doing' : 'todo';
      s.abstract = s.chapters.map((c) => c.title).join(' · ');
    } else {
      const read = status.get(s.entry.chapterId) === 'done';
      s.progress = s.ficheOnly ? { done: read ? 1 : 0, total: 1 } : { done: s.exercises.filter((x) => x.done).length, total: s.exercises.length };
      const touched = s.ficheOnly ? status.has(s.entry.chapterId) : s.exercises.some((x) => x.attempts > 0);
      s.state = s.progress.total > 0 && s.progress.done === s.progress.total ? 'done' : touched ? 'doing' : 'todo';
    }
  }

  const nextStep = steps.find((s) => s.state !== 'done') ?? null;
  let next: PathResponse['next'] = null;
  if (nextStep) {
    if (nextStep.kind === 'cours') {
      const c = nextStep.chapters.find((x) => !x.done)!;
      if (!c.read) next = { stepId: nextStep.id, label: `Lire la fiche « ${c.title} »`, detail: `${nextStep.label} · ${c.minutes} min environ`, to: `/chapitres/${c.id}` };
      else next = { stepId: nextStep.id, label: `Faire le QCM « ${c.title} »`, detail: `${c.quiz.correct} sur ${c.quiz.total} réussies, il en faut ${Math.ceil(c.quiz.total * QUIZ_PASS)}`, to: `/quiz?subject=${subjectId}&chapter=${c.id}` };
    } else {
      const x = nextStep.exercises.find((e) => !e.done);
      next = x
        ? { stepId: nextStep.id, label: `${nextStep.label} : ${x.title}`, detail: `${x.minutes} min environ`, to: `/exercices/${x.id}` }
        : { stepId: nextStep.id, label: nextStep.ficheOnly ? `Lire le sujet « ${nextStep.title} »` : `Ouvrir ${nextStep.label}`, detail: nextStep.ficheOnly ? `${nextStep.label} · à marquer comme lu` : '', to: `/chapitres/${nextStep.entry.chapterId}` };
    }
  }
  const done = steps.filter((s) => s.state === 'done').length;
  const minutesLeft = steps.filter((s) => s.state !== 'done').reduce((n, s) => n + s.minutes, 0);
  return { steps, nextStepId: nextStep?.id ?? null, next, totals: { steps: steps.length, done, minutesLeft } };
}
