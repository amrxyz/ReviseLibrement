/**
 * Entraînement et examens blancs rédigés.
 *
 *  - `/training` : tous les exercices, matière par matière, avec ce que l'étudiant en a fait (dernière
 *    auto-évaluation, exercice à refaire selon la révision espacée). Les exercices « types » écrits pour
 *    s'entraîner portent l'étiquette `entrainement` ; les autres viennent des feuilles de TD/TP.
 *  - `/papers` : sujets d'examen blanc complets. La copie est chronométrée ; à la fin, l'étudiant lit le
 *    corrigé et le barème question par question, se note, et la note sur 20 est gardée.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { catalog } from '../content/catalog.ts';
import { ficheLabel } from '../content/label.ts';
import { questionNeeds } from '../content/needs.ts';
import type { Paper } from '../content/schema.ts';
import { all, one, run } from '../db.ts';
import { body, HttpError } from '../http.ts';

export const papers = new Hono<AppEnv>();
papers.use('*', requireAuth);

/* ───────────── Entraînement ───────────── */

papers.get('/training', (c) => {
  const u = c.get('user');
  const cat = catalog();
  const subject = c.req.query('subject');
  const now = Date.now();
  const last = new Map(
    all<{ exercise_id: string; self_grade: number; n: number }>(
      `SELECT a.exercise_id, a.self_grade, x.n FROM exercise_attempts a
         JOIN (SELECT exercise_id, MAX(id) AS id, COUNT(*) AS n FROM exercise_attempts WHERE user_id = ? GROUP BY exercise_id) x ON x.id = a.id`,
      u.id
    ).map((r) => [r.exercise_id, r])
  );
  const due = new Set(all<{ item_id: string }>("SELECT item_id FROM item_states WHERE user_id = ? AND kind = 'exercise' AND due <= ?", u.id, now).map((r) => r.item_id));
  const items = cat.chapters
    .filter((ch) => !subject || ch.subject === subject)
    .flatMap((ch) =>
      ch.exercises.map((x) => ({
        id: x.id,
        subjectId: ch.subject,
        chapterId: ch.id,
        chapterTitle: ch.title,
        chapterLabel: ficheLabel(ch.part, ch.kind, ch.order, ch.title),
        title: x.title,
        difficulty: x.difficulty,
        minutes: x.minutes,
        trust: x.trust,
        training: x.tags.includes('entrainement'),
        lastGrade: last.get(x.id)?.self_grade ?? null,
        attempts: last.get(x.id)?.n ?? 0,
        due: due.has(x.id)
      }))
    );
  return c.json({ items });
});

/* ───────────── Examens blancs rédigés ───────────── */

const total = (p: Paper) => p.parts.reduce((n, part) => n + part.questions.reduce((m, q) => m + q.points, 0), 0);

function refLabel(chapterId: string, sectionId?: string): { label: string; title: string } {
  const ch = catalog().chapterById.get(chapterId);
  if (!ch) return { label: '?', title: chapterId };
  const sec = sectionId ? ch.sections.find((s) => s.id === sectionId) : undefined;
  return { label: ficheLabel(ch.part, ch.kind, ch.order, ch.title), title: sec ? `${sec.title} — ${ch.title}` : ch.title };
}

papers.get('/papers', (c) => {
  const u = c.get('user');
  const subject = c.req.query('subject');
  const stats = new Map(
    all<{ paper_id: string; best: number | null; n: number }>(
      'SELECT paper_id, MAX(score * 20.0 / max_score) AS best, COUNT(*) AS n FROM paper_attempts WHERE user_id = ? AND finished_at IS NOT NULL GROUP BY paper_id',
      u.id
    ).map((r) => [r.paper_id, r])
  );
  const list = catalog().papers.filter((p) => !subject || p.subject === subject).map((p) => ({
    id: p.id,
    subjectId: p.subject,
    title: p.title,
    minutes: p.minutes,
    documents: p.documents,
    points: total(p),
    summary: p.summary,
    kind: p.kind,
    annale: p.annale ?? null,
    parts: p.parts.map((part) => ({ title: part.title, points: part.questions.reduce((n, q) => n + q.points, 0) })),
    best: stats.get(p.id)?.best ?? null,
    attempts: stats.get(p.id)?.n ?? 0
  }));
  return c.json({ papers: list });
});

papers.get('/papers/:id', (c) => {
  const p = catalog().paperById.get(c.req.param('id'));
  if (!p) throw new HttpError(404, 'not_found', 'Sujet introuvable.');
  const u = c.get('user');
  const attempts = all<{ id: number; started_at: number; finished_at: number | null; limit_min: number; score: number | null; max_score: number | null }>(
    'SELECT id, started_at, finished_at, limit_min, score, max_score FROM paper_attempts WHERE user_id = ? AND paper_id = ? ORDER BY started_at DESC LIMIT 10',
    u.id, p.id
  );
  const done = attempts.filter((a) => a.finished_at && a.max_score);
  return c.json({
    paper: {
      id: p.id,
      subjectId: p.subject,
      title: p.title,
      minutes: p.minutes,
      documents: p.documents,
      points: total(p),
      summary: p.summary,
      kind: p.kind,
      annale: p.annale ?? null,
      intro: p.intro,
      best: done.length ? Math.max(...done.map((a) => (a.score! * 20) / a.max_score!)) : null,
      attempts: done.length,
      parts: p.parts.map((part) => ({
        title: part.title,
        points: part.questions.reduce((n, q) => n + q.points, 0),
        intro: part.intro,
        questions: part.questions.map((q) => ({
          id: q.id,
          points: q.points,
          prompt: q.prompt,
          answer: q.answer,
          grading: q.grading,
          tasks: q.tasks,
          answerBy: q.answerBy ?? (p.kind === 'annale' ? (p.annale?.correction === 'officielle' ? 'prof' : p.annale?.correction === 'mixte' ? undefined : 'ia') : 'ia'),
          aids: q.aids,
          needs: questionNeeds(q),
          refs: q.refs.map((r) => ({ chapter: r.chapter, section: r.section, ...refLabel(r.chapter, r.section) }))
        }))
      }))
    },
    history: attempts.map((a) => ({ id: a.id, startedAt: a.started_at, finishedAt: a.finished_at, limitMin: a.limit_min, score: a.score, maxScore: a.max_score }))
  });
});

papers.post('/papers/:id/start', async (c) => {
  const p = catalog().paperById.get(c.req.param('id'));
  if (!p) throw new HttpError(404, 'not_found', 'Sujet introuvable.');
  const b = await body(c, z.object({ minutes: z.number().int().min(5).max(300).optional() }));
  const startedAt = Date.now();
  const limit = b.minutes ?? p.minutes;
  const r = run('INSERT INTO paper_attempts (user_id, paper_id, subject_id, started_at, limit_min) VALUES (?,?,?,?,?)', c.get('user').id, p.id, p.subject, startedAt, limit);
  return c.json({ id: r.lastId, startedAt, limitMin: limit }, 201);
});

/** Fin de copie : l'étudiant reporte les points qu'il s'accorde, question par question, d'après le corrigé. */
papers.post('/papers/attempts/:aid/finish', async (c) => {
  const u = c.get('user');
  const a = one<{ paper_id: string; finished_at: number | null }>('SELECT paper_id, finished_at FROM paper_attempts WHERE id = ? AND user_id = ?', Number(c.req.param('aid')), u.id);
  if (!a) throw new HttpError(404, 'not_found', 'Copie introuvable.');
  if (a.finished_at) throw new HttpError(409, 'finished', 'Cette copie est déjà notée.');
  const p = catalog().paperById.get(a.paper_id);
  if (!p) throw new HttpError(404, 'not_found', 'Ce sujet a été retiré.');
  const b = await body(c, z.object({ scores: z.record(z.string(), z.number().min(0).max(20)) }));
  const max = total(p);
  let score = 0;
  for (const part of p.parts) for (const q of part.questions) score += Math.min(q.points, b.scores[q.id] ?? 0);
  run('UPDATE paper_attempts SET finished_at = ?, scores = ?, score = ?, max_score = ? WHERE id = ?', Date.now(), JSON.stringify(b.scores), score, max, Number(c.req.param('aid')));
  return c.json({ score, max, onTwenty: Math.round((score / max) * 200) / 10 });
});
