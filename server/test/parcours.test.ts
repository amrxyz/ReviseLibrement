process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/parcours';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { buildPath } = await import('../src/content/path.ts');
const { resolveNeeds } = await import('../src/content/needs.ts');
const { run } = await import('../src/db.ts');

const user = run("INSERT INTO users (username, display_name, password_hash, created_at) VALUES ('parcours', 'P', 'x', 0)").lastId;
const now = Date.now();
const read = (chapter: string) => run("INSERT OR REPLACE INTO chapter_progress (user_id, chapter_id, subject_id, status, updated_at) VALUES (?, ?, 'par', 'done', ?)", user, chapter, now);
const answer = (q: string, score: number) => run("INSERT INTO question_attempts (user_id, question_id, subject_id, chapter_id, correct, score, response, context, mock_id, created_at) VALUES (?, ?, 'par', 'par.cm1', ?, ?, 'null', 'practice', NULL, ?)", user, q, score >= 0.7 ? 1 : 0, score, now);
const grade = (x: string, g: number) => run("INSERT INTO exercise_attempts (user_id, exercise_id, subject_id, chapter_id, hints_used, self_grade, seconds, created_at) VALUES (?, ?, 'par', 'par.td1', 0, ?, NULL, ?)", user, x, g, now);

describe('parcours', () => {
  it('range le cours avant le TD, sans les exercices d’entraînement ni de verrou', () => {
    const p = buildPath(user, 'par');
    assert.deepEqual(p.steps.map((s) => [s.kind, s.label]), [['cours', 'CM1'], ['td', 'TD1'], ['tp', 'TP1']]);
    const td = p.steps[1]!;
    assert.deepEqual(td.exercises.map((x) => x.id), ['par.td1.ex1', 'par.td1.ex2'], 'les annales et entraînements ne sont pas des exercices du prof');
    assert.equal(td.extraExercises, 1);
    assert.deepEqual(td.exercises.map((x) => x.hasHelp), [true, false]);
    assert.deepEqual(td.needsCourse.map((n) => n.chapterId), ['par.cm1']);
    assert.equal(p.nextStepId, p.steps[0]!.id);
    assert.equal(p.next?.to, '/chapitres/par.cm1');
  });

  it('une étape de cours demande la fiche lue ET le QCM à 70 %', () => {
    read('par.cm1');
    let p = buildPath(user, 'par');
    assert.equal(p.steps[0]!.state, 'doing');
    assert.match(p.next!.to, /^\/quiz\?subject=par&chapter=par\.cm1/, 'fiche lue : reste le QCM');
    answer('par.cm1.q1', 1);
    p = buildPath(user, 'par');
    assert.equal(p.steps[0]!.state, 'done');
    assert.equal(p.nextStepId, p.steps[1]!.id);
    assert.equal(p.next?.to, '/exercices/par.td1.ex1');
  });

  it('un exercice n’est acquis qu’à partir de la note 2, et le parcours finit à 100 %', () => {
    grade('par.td1.ex1', 1);
    let p = buildPath(user, 'par');
    assert.equal(p.steps[1]!.state, 'doing');
    assert.equal(p.steps[1]!.exercises[0]!.done, false);
    grade('par.td1.ex1', 3);
    grade('par.td1.ex2', 2);
    p = buildPath(user, 'par');
    assert.equal(p.steps[1]!.state, 'done');
    assert.equal(p.steps[2]!.ficheOnly, true);
    assert.equal(p.next?.to, '/chapitres/par.tp1', 'un TP sans exercice se valide en lisant sa fiche, il ne reste pas « à faire » pour toujours');
    read('par.tp1');
    p = buildPath(user, 'par');
    assert.equal(p.next, null);
    assert.deepEqual(p.totals, { steps: 3, done: 3, minutesLeft: 0 });
  });

  it('retrouve la page du PDF du cours pour un renvoi', () => {
    const [n] = resolveNeeds([{ chapter: 'par.cm1', section: 'theoreme' }]);
    assert.equal(n!.label, 'CM1');
    assert.equal(n!.sectionTitle, 'Le théorème');
    assert.equal(n!.pages[0]!.page, 4);
  });
});
