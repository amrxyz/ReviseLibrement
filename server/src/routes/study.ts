import { Hono } from 'hono';
import { z } from 'zod';
import { catalog, type QuestionItem } from '../content/catalog.ts';
import { resolveNeeds } from '../content/needs.ts';
import { recallFor } from '../content/recall.ts';
import { all, one, run, tx } from '../db.ts';
import { body, HttpError } from '../http.ts';
import { grade, publicQuestion } from '../grade.ts';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { examInfo, getSettings } from '../progress.ts';
import { applyReview, gradeFromSelf, maxIntervalFor, scheduler, type StoredState } from '../srs.ts';

export const study = new Hono<AppEnv>();
study.use('*', requireAuth);

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

function shuffle<T>(a: T[]): T[] {
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/* ───────────── Révision espacée des exercices ───────────── */

/**
 * Enregistre la révision d'un exercice (FSRS) : l'auto-évaluation fixe quand il reviendra.
 */
function recordReview(userId: number, itemId: string, rating: 1 | 2 | 3 | 4, durationMs: number | null) {
  const cat = catalog();
  const item = cat.exercises.get(itemId);
  if (!item) throw new HttpError(404, 'not_found', 'Élément inconnu (contenu modifié ?).');
  const settings = getSettings(userId);
  const exam = examInfo(item.subjectId);
  const days = exam.daysLeft !== null && exam.daysLeft >= 0 ? exam.daysLeft : null;
  const cap = maxIntervalFor(days);
  const f = scheduler(settings.desired_retention, cap);
  return tx(() => {
    const prev = one<StoredState>('SELECT due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, state, last_review FROM item_states WHERE user_id = ? AND item_id = ?', userId, itemId) ?? null;
    const now = new Date(Math.max(Date.now(), prev?.last_review ?? 0));
    const { next, stateBefore } = applyReview(prev, rating, f, now, cap);
    run(
      `INSERT INTO item_states (user_id, item_id, kind, subject_id, chapter_id, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, state, last_review)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (user_id, item_id) DO UPDATE SET due=excluded.due, stability=excluded.stability, difficulty=excluded.difficulty,
         elapsed_days=excluded.elapsed_days, scheduled_days=excluded.scheduled_days, reps=excluded.reps, lapses=excluded.lapses,
         state=excluded.state, last_review=excluded.last_review, subject_id=excluded.subject_id, chapter_id=excluded.chapter_id`,
      userId, itemId, item.kind, item.subjectId, item.chapterId, next.due, next.stability, next.difficulty, next.elapsed_days, next.scheduled_days, next.reps, next.lapses, next.state, next.last_review
    );
    run('INSERT INTO review_log (user_id, item_id, kind, subject_id, chapter_id, rating, state_before, reviewed_at, duration_ms) VALUES (?,?,?,?,?,?,?,?,?)', userId, itemId, item.kind, item.subjectId, item.chapterId, rating, stateBefore, now.getTime(), durationMs);
    return next;
  });
}

/* ───────────── Quiz ───────────── */

interface LastAttempt { question_id: string; correct: number; created_at: number }

function lastAttempts(userId: number): Map<string, LastAttempt> {
  return new Map(
    all<LastAttempt>('SELECT question_id, correct, created_at FROM question_attempts WHERE id IN (SELECT MAX(id) FROM question_attempts WHERE user_id = ? GROUP BY question_id)', userId).map((r) => [r.question_id, r])
  );
}

study.get('/quiz/session', (c) => {
  const u = c.get('user');
  const subject = c.req.query('subject');
  const chapter = c.req.query('chapter');
  const n = clamp(Number(c.req.query('n') ?? 10), 1, 40);
  const pool = [...catalog().questions.values()].filter((q) => (!subject || q.subjectId === subject) && (!chapter || q.chapterId === chapter));
  if (!pool.length) throw new HttpError(404, 'empty', 'Aucune question pour cette sélection.');
  const last = lastAttempts(u.id);
  const wrong = shuffle(pool.filter((q) => last.get(q.id)?.correct === 0));
  const fresh = shuffle(pool.filter((q) => !last.has(q.id)));
  const right = pool.filter((q) => last.get(q.id)?.correct === 1).sort((a, b) => last.get(a.id)!.created_at - last.get(b.id)!.created_at);
  const picked = [...wrong, ...fresh, ...right].slice(0, n);
  return c.json({ questions: shuffle(picked).map(publicQuestion), available: pool.length });
});

function storeAttempt(userId: number, q: QuestionItem, response: unknown, ctx: 'practice' | 'mock', mockId: number | null) {
  const res = grade(q, response);
  run('INSERT INTO question_attempts (user_id, question_id, subject_id, chapter_id, correct, score, response, context, mock_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', userId, q.id, q.subjectId, q.chapterId, res.correct ? 1 : 0, res.score, JSON.stringify(response ?? null), ctx, mockId, Date.now());
  return res;
}

study.post('/quiz/answer', async (c) => {
  const b = await body(c, z.object({ questionId: z.string(), response: z.unknown() }));
  const q = catalog().questions.get(b.questionId);
  if (!q) throw new HttpError(404, 'not_found', 'Question inconnue.');
  const res = storeAttempt(c.get('user').id, q, b.response, 'practice', null);
  return c.json({ correct: res.correct, score: res.score, expected: res.expected, explanation: q.explanation, origin: q.origin, src: q.src });
});

/* ───────────── DS blanc ───────────── */

study.post('/mock/start', async (c) => {
  const u = c.get('user');
  const b = await body(c, z.object({ subjectId: z.string(), count: z.number().int().min(3).max(60).default(20), minutes: z.number().int().min(5).max(300).optional() }));
  const cat = catalog();
  const subj = cat.subjectById.get(b.subjectId);
  if (!subj) throw new HttpError(404, 'not_found', 'Matière inconnue.');
  // Tirage équilibré : on pioche en tournant sur les chapitres pour couvrir tout le programme disponible (hors parties annoncées hors DS).
  const byChapter = (cat.chaptersBySubject.get(b.subjectId) ?? []).filter((ch) => !ch.horsDs).map((ch) => shuffle(ch.questions.map((q) => q.id))).filter((l) => l.length);
  const ids: string[] = [];
  for (let i = 0; ids.length < b.count && byChapter.some((l) => i < l.length); i++) {
    for (const l of byChapter) if (i < l.length && ids.length < b.count) ids.push(l[i]!);
  }
  if (ids.length < 3) throw new HttpError(422, 'not_enough', 'Pas assez de questions pour un DS blanc dans cette matière.');
  const exam = examInfo(b.subjectId);
  const limit = b.minutes ?? exam.durationMin ?? Math.max(10, Math.round(ids.length * 2.5));
  const startedAt = Date.now();
  const r = run('INSERT INTO mock_exams (user_id, subject_id, started_at, limit_min, question_ids) VALUES (?,?,?,?,?)', u.id, b.subjectId, startedAt, limit, JSON.stringify(ids));
  return c.json({ id: r.lastId, startedAt, limitMin: limit, questions: shuffle(ids).map((id) => publicQuestion(cat.questions.get(id)!)) }, 201);
});

study.post('/mock/:id/finish', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const m = one<{ subject_id: string; started_at: number; limit_min: number; question_ids: string; finished_at: number | null }>('SELECT * FROM mock_exams WHERE id = ? AND user_id = ?', id, u.id);
  if (!m) throw new HttpError(404, 'not_found', 'DS blanc introuvable.');
  if (m.finished_at) throw new HttpError(409, 'finished', 'Ce DS blanc est déjà corrigé.');
  const b = await body(c, z.object({ answers: z.record(z.string(), z.unknown()) }));
  const cat = catalog();
  const ids = JSON.parse(m.question_ids) as string[];
  const results = tx(() => {
    const out = ids.map((qid) => {
      const q = cat.questions.get(qid)!;
      const answered = Object.hasOwn(b.answers, qid) && b.answers[qid] !== null && b.answers[qid] !== undefined && b.answers[qid] !== '';
      const res = answered ? storeAttempt(u.id, q, b.answers[qid], 'mock', id) : storeAttempt(u.id, q, null, 'mock', id);
      return { id: qid, chapterId: q.chapterId, prompt: q.prompt, type: q.type, ...(q.type === 'mcq' || q.type === 'multi' ? { choices: q.choices } : {}), answered, correct: res.correct, score: res.score, expected: res.expected, response: b.answers[qid] ?? null, explanation: q.explanation, src: q.src };
    });
    const score = out.reduce((n, r) => n + r.score, 0);
    run('UPDATE mock_exams SET finished_at = ?, score = ?, max_score = ? WHERE id = ?', Date.now(), score, ids.length, id);
    return { out, score };
  });
  const elapsedMin = (Date.now() - m.started_at) / 60_000;
  return c.json({ score: results.score, max: ids.length, onTwenty: Math.round((results.score / ids.length) * 200) / 10, elapsedMin, limitMin: m.limit_min, overtime: elapsedMin > m.limit_min + 0.5, results: results.out });
});

study.get('/mock', (c) => {
  const u = c.get('user');
  const subject = c.req.query('subject');
  const rows = all<{ id: number; subject_id: string; started_at: number; finished_at: number; score: number; max_score: number; limit_min: number }>(
    `SELECT id, subject_id, started_at, finished_at, score, max_score, limit_min FROM mock_exams WHERE user_id = ? AND finished_at IS NOT NULL ${subject ? 'AND subject_id = ?' : ''} ORDER BY started_at DESC LIMIT 30`,
    ...(subject ? [u.id, subject] : [u.id])
  );
  return c.json({ mocks: rows.map((r) => ({ id: r.id, subjectId: r.subject_id, startedAt: r.started_at, minutes: Math.round((r.finished_at - r.started_at) / 60_000), limitMin: r.limit_min, onTwenty: Math.round((r.score / r.max_score) * 200) / 10 })) });
});

/* ───────────── Exercices de TD ───────────── */

study.get('/exercises/:id', (c) => {
  const u = c.get('user');
  const x = catalog().exercises.get(c.req.param('id'));
  if (!x) throw new HttpError(404, 'not_found', 'Exercice inconnu.');
  const attempts = all<{ self_grade: number; hints_used: number; seconds: number | null; created_at: number }>('SELECT self_grade, hints_used, seconds, created_at FROM exercise_attempts WHERE user_id = ? AND exercise_id = ? ORDER BY created_at DESC LIMIT 10', u.id, x.id);
  return c.json({
    exercise: { id: x.id, subjectId: x.subjectId, chapterId: x.chapterId, horsDs: catalog().chapterById.get(x.chapterId)?.horsDs ?? null, title: x.title, statement: x.statement, horsProgramme: x.horsProgramme ?? null, revision: (catalog().chaptersBySubject.get(x.subjectId) ?? []).some((ch) => ch.examExercises.includes(x.id)), difficulty: x.difficulty, minutes: x.minutes, hints: x.hints, aids: x.aids, tasks: x.tasks, guide: x.guide, needs: resolveNeeds(x.needs), teacherSolution: x.teacherSolution, teacherSource: x.teacherSource, explanation: x.explanation, solution: x.solution, final: x.final, trust: x.trust, origin: x.origin, tags: x.tags, src: x.src },
    attempts
  });
});

/** Rappel de cours d'une étape de la marche à suivre : la section de la fiche à relire, avec le passage utile marqué. */
study.get('/exercises/:id/recall', (c) => {
  const x = catalog().exercises.get(c.req.param('id'));
  if (!x) throw new HttpError(404, 'not_found', 'Exercice inconnu.');
  const qi = Number(c.req.query('q'));
  const si = Number(c.req.query('s'));
  const q = Number.isInteger(qi) ? x.guide[qi] : undefined;
  const step = q && Number.isInteger(si) ? q.steps[si] : undefined;
  if (!q || !step) throw new HttpError(404, 'not_found', 'Étape inconnue.');
  const recall = recallFor({
    step: `${step.do} ${step.check ?? ''}`,
    title: q.title,
    needs: x.needs.map((n) => ({ chapterId: n.chapter, sectionId: n.section })),
    chapterId: x.chapterId
  });
  return c.json({ recall });
});

study.post('/exercises/:id/attempt', async (c) => {
  const u = c.get('user');
  const x = catalog().exercises.get(c.req.param('id'));
  if (!x) throw new HttpError(404, 'not_found', 'Exercice inconnu.');
  const b = await body(c, z.object({ selfGrade: z.number().int().min(0).max(3), hintsUsed: z.number().int().min(0).max(20).default(0), seconds: z.number().int().min(0).max(86_400).optional() }));
  run('INSERT INTO exercise_attempts (user_id, exercise_id, subject_id, chapter_id, hints_used, self_grade, seconds, created_at) VALUES (?,?,?,?,?,?,?,?)', u.id, x.id, x.subjectId, x.chapterId, b.hintsUsed, b.selfGrade, b.seconds ?? null, Date.now());
  const next = recordReview(u.id, x.id, gradeFromSelf(b.selfGrade), (b.seconds ?? 0) * 1000 || null);
  return c.json({ due: next.due, scheduledDays: next.scheduled_days });
});

/* ───────────── Carnet d'erreurs ───────────── */

study.get('/errors', (c) => {
  const u = c.get('user');
  const cat = catalog();
  const questions = all<{ question_id: string; created_at: number }>(
    `SELECT question_id, created_at FROM question_attempts WHERE id IN (SELECT MAX(id) FROM question_attempts WHERE user_id = ? GROUP BY question_id) AND correct = 0 ORDER BY created_at DESC LIMIT 200`, u.id
  ).flatMap((r) => {
    const q = cat.questions.get(r.question_id);
    // Énoncé complet (Markdown/LaTeX) : le client le met en forme ; couper au milieu d'une formule la casserait.
    return q ? [{ type: 'question' as const, id: q.id, subjectId: q.subjectId, chapterId: q.chapterId, title: q.prompt.slice(0, 600), at: r.created_at }] : [];
  });
  const exercises = all<{ exercise_id: string; created_at: number }>(
    `SELECT exercise_id, created_at FROM exercise_attempts WHERE id IN (SELECT MAX(id) FROM exercise_attempts WHERE user_id = ? GROUP BY exercise_id) AND self_grade <= 1 ORDER BY created_at DESC LIMIT 100`, u.id
  ).flatMap((r) => {
    const x = cat.exercises.get(r.exercise_id);
    return x ? [{ type: 'exercise' as const, id: x.id, subjectId: x.subjectId, chapterId: x.chapterId, title: x.title, at: r.created_at }] : [];
  });
  return c.json({ errors: [...questions, ...exercises].sort((a, b) => b.at - a.at) });
});

/* ───────────── Vue d'ensemble (accueil) ───────────── */

study.get('/overview', (c) => {
  const u = c.get('user');
  const rows = all<{ day: string; n: number }>(
    `SELECT day, SUM(n) AS n FROM (
       SELECT date(reviewed_at / 1000 - 14400, 'unixepoch', 'localtime') AS day, COUNT(*) AS n FROM review_log WHERE user_id = ?1 GROUP BY day
       UNION ALL SELECT date(created_at / 1000 - 14400, 'unixepoch', 'localtime'), COUNT(*) FROM question_attempts WHERE user_id = ?1 GROUP BY 1
     ) GROUP BY day ORDER BY day DESC LIMIT 400`, u.id
  );
  const byDay = new Map(rows.map((r) => [r.day, r.n]));
  const fmt = (t: number) => {
    const d = new Date(t - 4 * 3_600_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const today = Date.now();
  const last14 = Array.from({ length: 14 }, (_, i) => {
    const day = fmt(today - (13 - i) * 86_400_000);
    return { day, n: byDay.get(day) ?? 0 };
  });
  let streak = 0;
  for (let i = byDay.has(fmt(today)) ? 0 : 1; byDay.has(fmt(today - i * 86_400_000)); i++) streak++;
  return c.json({ streak, todayCount: byDay.get(fmt(today)) ?? 0, last14 });
});
