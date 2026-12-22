/** Les conseils de l'agent : quand il en propose un, avec quels mots, et quand il se tait. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  canShow, doneAdvice, emptyMemory, type PlanLike, examAdvice, firstChapterAdvice, markSeen, MIN_GAP, remember, streak, stuckAdvice, wrongStreakAdvice
} from '../../web/src/agent/advice.ts';

const T0 = 1_000_000_000_000;

describe('conseils : quand en montrer un', () => {
  it('en montre un quand rien n’a été proposé récemment', () => {
    assert.equal(canShow(emptyMemory(), stuckAdvice('ex1', { q: 0, s: 1 }), T0), true);
  });

  it('se tait pendant 20 minutes après un conseil, tous conseils confondus', () => {
    const m = remember(emptyMemory(), 'autre', T0);
    assert.equal(canShow(m, doneAdvice('ex2', 'philo'), T0 + MIN_GAP - 1), false);
    assert.equal(canShow(m, doneAdvice('ex2', 'philo'), T0 + MIN_GAP), true);
  });

  it('ne repropose pas le même conseil avant son délai', () => {
    const a = stuckAdvice('ex1', { q: 0, s: 0 });
    const m = remember(emptyMemory(), a.id, T0);
    assert.equal(canShow(m, a, T0 + 25 * 60_000), false);
    assert.equal(canShow(m, a, T0 + a.gap), true);
  });

  it('se tait quand l’étudiant a coupé les conseils', () => {
    assert.equal(canShow({ ...emptyMemory(), enabled: false }, stuckAdvice('ex1', { q: 0, s: 0 }), T0), false);
  });

  it('ne propose la leçon d’une fiche que la première fois', () => {
    const a = firstChapterAdvice('philo.cm1');
    const m = remember(markSeen(emptyMemory(), 'philo.cm1'), a.id, T0);
    assert.equal(canShow(m, a, T0 + 100 * 24 * 3_600_000), false);
  });
});

describe('conseils : ce qu’ils disent et ce que « Oui » fait', () => {
  it('l’aide sur une étape pose la question avec l’étape en cours', () => {
    const a = stuckAdvice('ex1', { q: 2, s: 1 });
    assert.deepEqual(a.act, { type: 'ask', text: 'Explique-moi cette étape', focus: { q: 2, s: 1 } });
    assert.equal(a.tone, 'advice');
  });

  it('les erreurs de suite ouvrent la fiche puis lancent la leçon', () => {
    assert.deepEqual(wrongStreakAdvice('stats.cm1').act, { type: 'run', actions: [{ type: 'navigate', to: '/chapitres/stats.cm1' }, { type: 'startLesson' }] });
  });

  it('le bravo mène à la suite des TD de la matière', () => {
    const a = doneAdvice('philo.td1.ex1', 'philo');
    assert.equal(a.tone, 'good');
    assert.deepEqual(a.act, { type: 'run', actions: [{ type: 'navigate', to: '/matieres/philo/td' }] });
  });
});

describe('conseils : erreurs de suite', () => {
  it('compte les erreurs par chapitre et repart de zéro après une bonne réponse', () => {
    let c: Record<string, number> = {};
    c = streak(c, 'a', false);
    c = streak(c, 'a', false);
    c = streak(c, 'b', false);
    assert.deepEqual(c, { a: 2, b: 1 });
    assert.equal(streak(c, 'a', true).a, 0);
  });
});

describe('conseils : examen proche', () => {
  const subject = (subjectId: string, daysLeft: number | null, weak: boolean) => ({
    subjectId, exam: { daysLeft }, weakest: weak ? { chapterId: `${subjectId}.cm2`, title: 'Le langage', mastery: 0.2 } : null
  });
  const plan = (subjects: unknown[]): PlanLike => ({ budgetMinutes: 60, nextExam: null, subjects, tasks: [] }) as unknown as PlanLike;
  const name = (id: string) => (id === 'philo' ? 'Philosophie' : id);

  it('prend l’examen le plus proche, dans la semaine, d’une matière qui a un point faible', () => {
    const a = examAdvice(plan([subject('stats', 5, true), subject('philo', 2, true), subject('svt', 1, false), subject('ses', 20, true)]), name);
    assert.equal(a?.id, 'exam:philo');
    assert.equal(a?.tone, 'warn');
    assert.match(a!.text, /Philosophie : examen dans 2 jours.*Le langage/);
  });

  it('dit « demain » et « aujourd’hui »', () => {
    assert.match(examAdvice(plan([subject('philo', 1, true)]), name)!.text, /examen demain/);
    assert.match(examAdvice(plan([subject('philo', 0, true)]), name)!.text, /examen aujourd’hui/);
  });

  it('ne dit rien sans examen proche, sans date, ou sans plan', () => {
    assert.equal(examAdvice(plan([subject('philo', 12, true), subject('stats', null, true)]), name), null);
    assert.equal(examAdvice(undefined, name), null);
  });
});
