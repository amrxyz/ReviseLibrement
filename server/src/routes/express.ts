/**
 * QCM « Spécial examen » : les sujets d'annales question par question, une formule ou une méthode à choisir.
 * La bonne réponse ne quitte le serveur qu'après la tentative ; chaque réponse compte comme une question de QCM
 * (activité, classement).
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { catalog } from '../content/catalog.ts';
import type { Express } from '../content/schema.ts';
import { all, run } from '../db.ts';
import { body, HttpError } from '../http.ts';

export const express = new Hono<AppEnv>();
express.use('/express/*', requireAuth);

/** Identifiant en base d'une question : « philo.express.a23-ex1.q1a ». */
export const expressId = (subject: string, exercise: string, question: string): string => `${subject}.express.${exercise}.${question}`;

/** Identifiant en base d'une étape d'exercice pas à pas : « philo.pas.r25-ex2.q4.preuve ». */
export const stepId = (subject: string, exercise: string, question: string, step: string): string => `${subject}.pas.${exercise}.${question}.${step}`;

/**
 * L'ordre des réponses envoyées : un mélange fixe propre à chaque question (la bonne n'est pas toujours en tête de
 * liste), que le navigateur remélange à chaque passage. `choices[i]` correspond à la réponse `order[i]` du fichier,
 * où 0 est la bonne.
 */
export function choiceOrder(id: string, n: number): number[] {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const j = (h >>> 0) % (i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

const quizOf = (subjectId: string): Express => {
  const x = catalog().express.get(subjectId);
  if (!x) throw new HttpError(404, 'not_found', 'Pas de QCM spécial examen pour cette matière.');
  return x;
};

/** Une réponse donnée : elle compte comme une question de QCM (activité, classement). */
function record(userId: number, subject: string, id: string, correct: boolean, choice: number): void {
  run('INSERT INTO question_attempts (user_id, question_id, subject_id, chapter_id, correct, score, response, context, mock_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    userId, id, subject, `${subject}.express`, correct ? 1 : 0, correct ? 1 : 0, JSON.stringify(choice), 'practice', null, Date.now());
}

const stepsOf = (subjectId: string) =>
  (catalog().walkthroughs.get(subjectId)?.exercises ?? []).flatMap((ex) => ex.questions.flatMap((q) => q.steps.map((s) => ({ s, id: stepId(subjectId, ex.id, q.id, s.id) }))));

express.get('/express/:subject', (c) => {
  const x = quizOf(c.req.param('subject'));
  const u = c.get('user');
  const last = new Map(
    all<{ question_id: string; correct: number }>(
      `SELECT question_id, correct FROM question_attempts
        WHERE id IN (SELECT MAX(id) FROM question_attempts WHERE user_id = ? AND chapter_id = ? GROUP BY question_id)`,
      u.id, `${x.subject}.express`
    ).map((r) => [r.question_id, r.correct === 1])
  );
  const fileOf = (paper: string): string => catalog().paperById.get(paper)!.annale!.file;
  return c.json({
    walkthroughs: (catalog().walkthroughs.get(x.subject)?.exercises ?? []).map((ex) => ({
      id: ex.id, paper: ex.paper, label: ex.label, title: ex.title, page: ex.page, whole: ex.whole, file: fileOf(ex.paper),
      questions: ex.questions.map((q) => ({
        id: q.id, label: q.label, intro: q.intro, at: q.at, keep: q.keep, copy: q.copy,
        steps: q.steps.map((s) => {
          const id = stepId(x.subject, ex.id, q.id, s.id);
          const choices = [s.ok, ...s.no.map((n) => n.a)];
          return { id, kind: s.kind, q: s.q, choices: choiceOrder(id, choices.length).map((k) => choices[k]!), last: last.get(id) ?? null };
        })
      }))
    })),
    subjectId: x.subject,
    title: x.title,
    summary: x.summary,
    types: x.types,
    exercises: x.exercises.map((ex) => ({
      id: ex.id, paper: ex.paper, label: ex.label, page: ex.page, whole: ex.whole,
      file: fileOf(ex.paper),
      questions: ex.questions.map((q) => {
        const id = expressId(x.subject, ex.id, q.id);
        const choices = [q.ok, ...q.no];
        return { id, type: q.type, q: q.q, choices: choiceOrder(id, choices.length).map((k) => choices[k]!), intro: q.intro ?? ex.intro, at: q.at, last: last.get(id) ?? null };
      })
    }))
  });
});

express.post('/express/:subject/answer', async (c) => {
  const x = quizOf(c.req.param('subject'));
  const u = c.get('user');
  const b = await body(c, z.object({ questionId: z.string().max(120), choice: z.number().int().min(0).max(3) }));
  const found = x.exercises.flatMap((ex) => ex.questions.map((q) => ({ q, id: expressId(x.subject, ex.id, q.id) }))).find((e) => e.id === b.questionId);
  if (!found || b.choice > found.q.no.length) throw new HttpError(404, 'not_found', 'Question inconnue.');
  const answer = choiceOrder(found.id, found.q.no.length + 1).indexOf(0);
  const correct = b.choice === answer;
  record(u.id, x.subject, found.id, correct, b.choice);
  return c.json({ correct, answer, why: found.q.why });
});

/**
 * Une étape d'exercice pas à pas : on choisit jusqu'à trouver. Une mauvaise réponse dit seulement pourquoi elle est
 * fausse ; seul le premier essai (`first`) est enregistré, pour que réessayer ne gonfle pas l'activité.
 */
express.post('/express/:subject/step', async (c) => {
  const x = quizOf(c.req.param('subject'));
  const u = c.get('user');
  const b = await body(c, z.object({ stepId: z.string().max(120), choice: z.number().int().min(0).max(3), first: z.boolean() }));
  const found = stepsOf(x.subject).find((e) => e.id === b.stepId);
  if (!found || b.choice > found.s.no.length) throw new HttpError(404, 'not_found', 'Étape inconnue.');
  // Rang dans le fichier de la réponse choisie : 0 est la bonne.
  const picked = choiceOrder(found.id, found.s.no.length + 1)[b.choice]!;
  const correct = picked === 0;
  if (b.first) record(u.id, x.subject, found.id, correct, b.choice);
  return c.json(correct ? { correct, why: found.s.why, gives: found.s.gives ?? null } : { correct, why: found.s.no[picked - 1]!.why, gives: null });
});
