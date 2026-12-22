/**
 * Agrégats de progression par utilisateur : réussite aux questions, maîtrise des exercices,
 * « disponibilité » estimée de chaque matière pour le DS, et plan du jour.
 */
import type { Subject } from './content/schema.ts';
import { catalog } from './content/catalog.ts';
import { masteryExercises, tdExercises, type MasteryBasis } from './content/td.ts';
import { readManifest } from './sources/cache.ts';
import { all, one, run } from './db.ts';
import { DAY_MS, retrievability, scheduler, type StoredState } from './srs.ts';

export interface UserSettings {
  daily_minutes: number;
  new_per_day: number;
  desired_retention: number;
  theme: 'auto' | 'light' | 'dark';
  /** 1 = l'étudiant ne veut pas figurer dans le classement. */
  leaderboard_opt_out: number;
}

export function getSettings(userId: number): UserSettings {
  let row = one<UserSettings>('SELECT daily_minutes, new_per_day, desired_retention, theme, leaderboard_opt_out FROM user_settings WHERE user_id = ?', userId);
  if (!row) {
    run("INSERT INTO user_settings (user_id, theme) VALUES (?, 'light')", userId);
    row = one<UserSettings>('SELECT daily_minutes, new_per_day, desired_retention, theme, leaderboard_opt_out FROM user_settings WHERE user_id = ?', userId)!;
  }
  return row;
}

/** La « journée d'étude » commence à 4 h : réviser à 1 h du matin compte pour la veille. */
export function dayStart(now = new Date()): number {
  const d = new Date(now);
  d.setHours(4, 0, 0, 0);
  if (now.getTime() < d.getTime()) d.setDate(d.getDate() - 1);
  return d.getTime();
}

export interface ExamInfo {
  date: string | null;
  daysLeft: number | null;
  durationMin: number | null;
  format: string | null;
  allowedDocs: string | null;
  notes: string | null;
}

interface ExamRow {
  subject_id: string;
  exam_date: string | null;
  duration_min: number | null;
  format: string | null;
  allowed_docs: string | null;
  notes: string | null;
}

export function daysUntil(iso: string | null, now = new Date()): number | null {
  if (!iso) return null;
  const t = new Date(iso.length <= 10 ? `${iso}T23:59:59` : iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - now.getTime()) / DAY_MS);
}

export function examInfo(subjectId: string, now = new Date()): ExamInfo {
  const r = one<ExamRow>('SELECT * FROM exams WHERE subject_id = ?', subjectId);
  return {
    date: r?.exam_date ?? null,
    daysLeft: daysUntil(r?.exam_date ?? null, now),
    durationMin: r?.duration_min ?? null,
    format: r?.format ?? null,
    allowedDocs: r?.allowed_docs ?? null,
    notes: r?.notes ?? null
  };
}

interface StateRow extends StoredState {
  item_id: string;
  kind: 'exercise';
  subject_id: string;
  chapter_id: string;
}

export interface SubjectStat {
  subjectId: string;
  counts: { chapters: number; questions: number; exercises: number };
  /** Exercices déjà faits dont la révision espacée est échue. */
  due: number;
  seenExercises: number;
  quizAccuracy: number | null;
  quizAttempts: number;
  exoMastery: number;
  chaptersDone: number;
  /** Sur quoi porte la maîtrise : les TD et TP du prof, ou les exercices d'examen des fiches « Réviser » (voir content/td.ts). */
  masteryBasis: MasteryBasis;
  /** Les exercices qui comptent (selon `masteryBasis`) : combien il y en a, combien sont validés (dernier essai « réussi » ou mieux). */
  tdTotal: number;
  tdDone: number;
  /** La maîtrise affichée, 0..1 : la part de ces exercices qui est validée ; null si la matière n'en a pas encore. */
  readiness: number | null;
  /** Mémoire estimée, 0..1 (QCM et exercices revus à temps) : elle ne s'affiche pas, elle sert à répartir le plan du jour. */
  memory: number | null;
}

export interface ChapterStat {
  chapterId: string;
  mastery: number;
  due: number;
}

/** `remembered` restreint les exercices pris dans la mémoire estimée (tous par défaut). */
export function computeStats(userId: number, now = new Date(), remembered: (exerciseId: string) => boolean = () => true, onlyTd = false): { subjects: Map<string, SubjectStat>; chapters: Map<string, ChapterStat> } {
  const cat = catalog();
  const settings = getSettings(userId);
  const f = scheduler(settings.desired_retention, 60);
  const t = now.getTime();

  const rows = all<StateRow>('SELECT item_id, kind, subject_id, chapter_id, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, state, last_review FROM item_states WHERE user_id = ?', userId);

  const sumExo = new Map<string, number>();
  const seenExo = new Map<string, number>();
  const due = new Map<string, number>();
  const chSum = new Map<string, number>();
  const chDue = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

  for (const r of rows) {
    // On ignore ce qui n'existe plus dans le contenu (anciennes cartes, exercice retiré) : pas de fantômes dans les stats.
    if (r.kind !== 'exercise' || !cat.exercises.has(r.item_id) || !remembered(r.item_id)) continue;
    const ret = retrievability(r, f, now);
    bump(sumExo, r.subject_id, ret);
    bump(seenExo, r.subject_id, 1);
    bump(chSum, r.chapter_id, ret);
    if (r.state !== 0 && r.due <= t) {
      bump(due, r.subject_id, 1);
      bump(chDue, r.chapter_id, 1);
    }
  }

  const acc = new Map<string, { avg: number; n: number }>();
  for (const a of all<{ subject_id: string; avg: number; n: number }>(
    `SELECT subject_id, AVG(score) AS avg, COUNT(*) AS n FROM (
       SELECT subject_id, score, ROW_NUMBER() OVER (PARTITION BY subject_id ORDER BY created_at DESC) AS rn
       FROM question_attempts WHERE user_id = ?) WHERE rn <= 40 GROUP BY subject_id`,
    userId
  )) acc.set(a.subject_id, { avg: a.avg, n: a.n });

  const done = new Map<string, number>();
  for (const d of all<{ subject_id: string; n: number }>("SELECT subject_id, COUNT(*) AS n FROM chapter_progress WHERE user_id = ? AND status = 'done' GROUP BY subject_id", userId)) {
    done.set(d.subject_id, d.n);
  }

  const validated = new Set(
    all<{ exercise_id: string }>(
      `SELECT exercise_id FROM exercise_attempts
        WHERE id IN (SELECT MAX(id) FROM exercise_attempts WHERE user_id = ? GROUP BY exercise_id) AND self_grade >= 2`,
      userId
    ).map((r) => r.exercise_id)
  );

  const subjects = new Map<string, SubjectStat>();
  for (const s of cat.subjects) {
    const chs = cat.chaptersBySubject.get(s.id) ?? [];
    const questions = chs.reduce((n, c) => n + c.questions.length, 0);
    const exercises = chs.reduce((n, c) => n + c.exercises.length, 0);
    const inMemory = chs.reduce((n, c) => n + c.exercises.filter((x) => remembered(x.id)).length, 0);
    const exoMastery = inMemory ? (sumExo.get(s.id) ?? 0) / inMemory : 0;
    const a = acc.get(s.id);
    const quizAccuracy = a ? a.avg : null;

    let wSum = 0;
    let vSum = 0;
    if (questions) { wSum += 0.5; vSum += 0.5 * (quizAccuracy ?? 0); }
    if (inMemory) { wSum += 0.5; vSum += 0.5 * exoMastery; }

    // `onlyTd` : la maîtrise comptée comme avant les listes d'exercices d'examen (voir leaderboard.ts).
    const { basis, exercises: counted } = onlyTd ? { basis: 'td' as const, exercises: chs.flatMap(tdExercises) } : masteryExercises(chs);
    const tdDone = counted.filter((x) => validated.has(x.id)).length;

    subjects.set(s.id, {
      subjectId: s.id,
      counts: { chapters: chs.length, questions, exercises },
      due: due.get(s.id) ?? 0,
      seenExercises: seenExo.get(s.id) ?? 0,
      quizAccuracy,
      quizAttempts: a?.n ?? 0,
      exoMastery,
      chaptersDone: done.get(s.id) ?? 0,
      masteryBasis: basis,
      tdTotal: counted.length,
      tdDone,
      readiness: counted.length ? tdDone / counted.length : null,
      memory: wSum > 0 ? vSum / wSum : null
    });
  }

  const chapters = new Map<string, ChapterStat>();
  for (const ch of cat.chapters) {
    const n = ch.exercises.length;
    chapters.set(ch.id, { chapterId: ch.id, mastery: n ? (chSum.get(ch.id) ?? 0) / n : 0, due: chDue.get(ch.id) ?? 0 });
  }
  return { subjects, chapters };
}

/* ───────────── Courbes d'oubli projetées ───────────── */

export interface Projection {
  start: number;
  days: number;
  /** Mémoire attendue (0..1) de chaque matière si l'étudiant ne révisait plus : exercices vus / total publié. */
  series: { subjectId: string; values: number[] }[];
  exams: { subjectId: string; date: string; daysLeft: number }[];
  hasExamDates: boolean;
}

/** La classe choisie par l'élève, ou null : toutes les matières. */
export function classeOf(userId: number): string | null {
  const classe = one<{ classe: string | null }>('SELECT classe FROM users WHERE id = ?', userId)?.classe ?? null;
  // Un niveau retiré du contenu ne doit pas laisser l'élève devant une liste vide.
  return classe && catalog().subjects.some((s) => s.level === classe) ? classe : null;
}

/** Les matières de la classe de l'élève (toutes tant qu'il n'a rien choisi). */
export function subjectsFor(userId: number): Subject[] {
  const classe = classeOf(userId);
  return catalog().subjects.filter((s) => !classe || s.level === classe);
}

export function projection(userId: number, now = new Date()): Projection {
  const cat = catalog();
  const settings = getSettings(userId);
  const f = scheduler(settings.desired_retention, 60);
  const t0 = now.getTime();

  const exams: Projection['exams'] = [];
  for (const s of subjectsFor(userId)) {
    if (s.control !== 'ET') continue;
    const e = examInfo(s.id, now);
    if (e.date && e.daysLeft !== null && e.daysLeft >= 0) exams.push({ subjectId: s.id, date: e.date, daysLeft: e.daysLeft });
  }
  const hasExamDates = exams.length > 0;
  const days = hasExamDates ? Math.min(120, Math.max(...exams.map((e) => e.daysLeft)) + 3) : 60;

  const rows = all<StateRow>('SELECT item_id, kind, subject_id, chapter_id, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, state, last_review FROM item_states WHERE user_id = ?', userId).filter((r) =>
    r.kind === 'exercise' && cat.exercises.has(r.item_id)
  );
  const bySubject = new Map<string, StateRow[]>();
  for (const r of rows) {
    const l = bySubject.get(r.subject_id) ?? [];
    l.push(r);
    bySubject.set(r.subject_id, l);
  }

  const series: Projection['series'] = [];
  for (const s of subjectsFor(userId)) {
    const chs = cat.chaptersBySubject.get(s.id) ?? [];
    const total = chs.reduce((n, c) => n + c.exercises.length, 0);
    if (!total) continue;
    const list = bySubject.get(s.id) ?? [];
    const values: number[] = [];
    for (let d = 0; d <= days; d++) {
      const at = new Date(t0 + d * DAY_MS);
      let sum = 0;
      for (const r of list) sum += retrievability(r, f, at);
      values.push(Math.round((sum / total) * 1000) / 1000);
    }
    series.push({ subjectId: s.id, values });
  }
  return { start: t0, days, series, exams, hasExamDates };
}

/* ───────────── Plan de révision ───────────── */

export interface SourcesGap {
  files: number;
  pages: number;
  filesCited: number;
}

export function sourcesGap(subjectId: string): SourcesGap | null {
  const m = readManifest()?.subjects[subjectId];
  if (!m) return null;
  const cat = catalog();
  const cited = new Set<string>();
  for (const ch of cat.chaptersBySubject.get(subjectId) ?? []) {
    for (const s of ch.sections) s.src.forEach((r) => cited.add(r.file));
    for (const x of [...ch.questions, ...ch.exercises]) x.src.forEach((r) => cited.add(r.file));
  }
  return { files: m.files.length, pages: m.files.reduce((n, f) => n + f.pageCount, 0), filesCited: m.files.filter((f) => cited.has(f.path)).length };
}

export interface PlanSubject {
  subjectId: string;
  coef: number;
  control: 'ET' | 'CC' | 'CCI';
  exam: ExamInfo;
  readiness: number | null;
  due: number;
  priority: number;
  minutes: number;
  hasContent: boolean;
  weakest: { chapterId: string; title: string; mastery: number } | null;
  gap: SourcesGap | null;
}

export type PlanTask =
  | { type: 'quiz'; subjectId: string; chapterId: string; title: string }
  | { type: 'exercise'; subjectId: string; exerciseId: string; title: string };

export interface Plan {
  budgetMinutes: number;
  nextExam: { subjectId: string; daysLeft: number } | null;
  subjects: PlanSubject[];
  tasks: PlanTask[];
}

const round5 = (n: number) => Math.round(n / 5) * 5;

export function buildPlan(userId: number, now = new Date()): Plan {
  const cat = catalog();
  const settings = getSettings(userId);
  const { subjects: stats, chapters: chStats } = computeStats(userId, now);

  const subjects: PlanSubject[] = subjectsFor(userId).map((s) => {
    const st = stats.get(s.id)!;
    const exam = examInfo(s.id, now);
    const hasContent = st.counts.chapters > 0;
    const readiness = st.readiness;
    // Urgence : de ×1 (loin ou date inconnue) à ×2 (DS dans moins d'une semaine).
    const urgency = exam.daysLeft === null ? 1 : 1 + Math.min(1, Math.max(0, (30 - exam.daysLeft) / 30));
    // Le plan du jour suit la mémoire (QCM et exercices à revoir), pas seulement les TD validés : finir ses TD ne dispense pas de réviser.
    const priority = s.control === 'ET' && hasContent ? s.coef * (1 - (st.memory ?? 0)) * urgency : 0;

    const chs = cat.chaptersBySubject.get(s.id) ?? [];
    let weakest: PlanSubject['weakest'] = null;
    for (const ch of chs) {
      if (ch.horsDs || (!ch.exercises.length && !ch.questions.length)) continue; // une partie hors DS n'est pas poussée par le plan
      const m = chStats.get(ch.id)?.mastery ?? 0;
      if (!weakest || m < weakest.mastery) weakest = { chapterId: ch.id, title: ch.title, mastery: m };
    }
    return { subjectId: s.id, coef: s.coef, control: s.control, exam, readiness, due: st.due, priority, minutes: 0, hasContent, weakest, gap: sourcesGap(s.id) };
  });

  const wTotal = subjects.reduce((n, s) => n + s.priority, 0);
  for (const s of subjects) s.minutes = wTotal > 0 ? round5((settings.daily_minutes * s.priority) / wTotal) : 0;

  const dated = subjects.filter((s) => s.control === 'ET' && s.exam.daysLeft !== null && s.exam.daysLeft >= 0).sort((a, b) => a.exam.daysLeft! - b.exam.daysLeft!);
  const nextExam = dated[0] ? { subjectId: dated[0].subjectId, daysLeft: dated[0].exam.daysLeft! } : null;

  const tasks: PlanTask[] = [];
  const top = [...subjects].filter((s) => s.priority > 0).sort((a, b) => b.priority - a.priority).slice(0, 3);
  for (const s of top) {
    if (!s.weakest) continue;
    const ch = cat.chapterById.get(s.weakest.chapterId)!;
    if (ch.questions.length) tasks.push({ type: 'quiz', subjectId: s.subjectId, chapterId: ch.id, title: ch.title });
    const seen = new Set(
      all<{ exercise_id: string }>('SELECT DISTINCT exercise_id FROM exercise_attempts WHERE user_id = ?', userId).map((r) => r.exercise_id)
    );
    const next = ch.exercises.find((x) => !seen.has(x.id)) ?? ch.exercises[0];
    if (next) tasks.push({ type: 'exercise', subjectId: s.subjectId, exerciseId: next.id, title: next.title });
  }

  return { budgetMinutes: settings.daily_minutes, nextExam, subjects, tasks };
}
