/** L'espace d'une matière : CM (avec PDF), TD (exercices du prof), exercices en plus rattachés au TD, QCM. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/parcours';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { buildSpace, sourceKind } = await import('../src/content/space.ts');
const { run } = await import('../src/db.ts');

const user = run("INSERT INTO users (username, display_name, password_hash, created_at) VALUES ('espace', 'E', 'x', 0)").lastId;
const now = Date.now();

describe('espace matière', () => {
  it('range le cours d’un côté, le TD de l’autre, sans mélanger les exercices en plus', () => {
    const s = buildSpace(user, 'par');
    assert.deepEqual(s.cm.map((c) => c.label), ['CM1']);
    assert.deepEqual(s.td.map((t) => [t.kind, t.label]), [['td', 'TD1'], ['tp', 'TP1']]);
    assert.deepEqual(s.td[0]!.exercises.map((x) => x.id), ['par.td1.ex1', 'par.td1.ex2'], 'seuls les exercices du prof sont dans le TD');
    assert.deepEqual(s.td[0]!.exercises.map((x) => x.hasHelp), [true, false]);
  });

  it('donne à chaque carte le PDF du prof, ouvert à la première page citée', () => {
    const s = buildSpace(user, 'par');
    assert.deepEqual(s.cm[0]!.pdfs, [{ file: 'a.pdf', title: 'a', page: 4 }]);
    assert.deepEqual(s.td[0]!.pdfs.map((p) => [p.file, p.page]), [['a.pdf', 1]]);
  });

  it('rattache les exercices en plus au TD qu’ils préparent', () => {
    const s = buildSpace(user, 'par');
    assert.equal(s.extras.length, 1);
    assert.equal(s.extras[0]!.td?.label, 'TD1');
    assert.deepEqual(s.extras[0]!.exercises.map((x) => x.id), ['par.td1.ent1']);
  });

  it('liste les QCM par chapitre et suit les réponses', () => {
    run("INSERT INTO question_attempts (user_id, question_id, subject_id, chapter_id, correct, score, response, context, mock_id, created_at) VALUES (?, 'par.cm1.q1', 'par', 'par.cm1', 1, 1, 'null', 'practice', NULL, ?)", user, now);
    const s = buildSpace(user, 'par');
    assert.deepEqual(s.qcm.map((q) => [q.chapterId, q.total, q.correct, q.answered]), [['par.cm1', 1, 1, 1]]);
    assert.equal(s.cm[0]!.state, 'doing', 'un QCM commencé suffit pour que le CM soit « en cours »');
  });

  it('un exercice noté 2 ou plus compte comme fait', () => {
    run("INSERT INTO exercise_attempts (user_id, exercise_id, subject_id, chapter_id, hints_used, self_grade, seconds, created_at) VALUES (?, 'par.td1.ex1', 'par', 'par.td1', 0, 2, NULL, ?)", user, now);
    const td = buildSpace(user, 'par').td[0]!;
    assert.equal(td.done, 1);
    assert.equal(td.state, 'doing');
  });

  it('une matière inconnue ou sans chapitre donne un espace vide, pas une erreur', () => {
    const s = buildSpace(user, 'inconnue');
    assert.deepEqual([s.cm, s.td, s.extras, s.qcm], [[], [], [], []]);
  });
});

describe('type d’un PDF', () => {
  it('se devine au nom du fichier', () => {
    assert.equal(sourceKind('Annales/Examen-2021.pdf'), 'annale');
    assert.equal(sourceKind('Maths-TD1.pdf'), 'td');
    assert.equal(sourceKind('Labs/Lab3.pdf'), 'tp');
    assert.equal(sourceKind('Correction_B/TD4_261112.pdf'), 'corrige');
    assert.equal(sourceKind('Annales/Corrigés/Corrigé Maths.pdf'), 'annale');
    assert.equal(sourceKind('Correction_IA/Résumé des Commandes.pdf'), 'guide');
    assert.equal(sourceKind('Maths-CM1-Intro.pdf'), 'cours');
    assert.equal(sourceKind('divers.pdf'), 'autre');
  });
});
