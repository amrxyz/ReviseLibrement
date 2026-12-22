/** Le calculateur avec les unités d'enseignement (UE) : moyenne de chaque UE, puis moyenne générale pondérée par les coefficients d'UE. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyse, needed, neededInCourse, ueSummaries, type CourseInput } from '../../web/src/gradeCalc.ts';

const course = (id: string, coef: number, grade = '', extra: Partial<CourseInput> = {}): CourseInput => ({ id, coef, threshold: 6, included: true, grade, parts: [], ...extra });
const close = (a: number, b: number, msg?: string): void => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} ${a} ≈ ${b}`);

// UE1 pèse 10, UE2 pèse 12 : la moyenne générale pèse les MOYENNES D'UE, pas les matières à plat.
const ues = { ue1: 10, ue2: 12 };
const u1 = (id: string, coef: number, grade = '', extra: Partial<CourseInput> = {}) => course(id, coef, grade, { ue: 'ue1', ...extra });
const u2 = (id: string, coef: number, grade = '', extra: Partial<CourseInput> = {}) => course(id, coef, grade, { ue: 'ue2', ...extra });

describe('unités d’enseignement : moyenne d’UE, puis moyenne générale', () => {
  it('moyenne générale = Σ (coef UE × moyenne UE) ÷ Σ coef UE', () => {
    const cs = [u1('stats', 4, '12'), u1('philo', 3, '8'), u1('svt', 4, '10'), u2('nsi', 3, '14'), u2('techno', 3, '6')];
    const ue1 = (4 * 12 + 3 * 8 + 4 * 10) / 11;
    const ue2 = (3 * 14 + 3 * 6) / 6;
    const a = analyse(cs, ues);
    close(a.final!, (10 * ue1 + 12 * ue2) / 22, 'moyenne générale');
    assert.equal(a.coefTotal, 22, 'on compte les coefficients d’UE, pas la somme des matières');
    assert.ok(Math.abs(analyse(cs).final! - a.final!) > 0.01, 'à plat le résultat est différent : c’est bien la hiérarchie qui compte');
  });

  it('chaque UE a sa moyenne, sa part notée et un encadrement', () => {
    const cs = [u1('stats', 4, '12'), u1('philo', 3, '8'), u1('svt', 4), u2('nsi', 3, '14'), u2('techno', 3, '6')];
    const [s1, s2] = ueSummaries(cs, ues);
    close(s1!.average!, (4 * 12 + 3 * 8) / 7, 'moyenne de ce qui est noté');
    close(s1!.knownShare, 7 / 11);
    assert.equal(s1!.final, null, 'une note manque encore');
    close(s1!.floor!, (4 * 12 + 3 * 8) / 11);
    close(s1!.ceiling!, (4 * 12 + 3 * 8 + 20 * 4) / 11);
    assert.equal(s1!.counted, 3);
    close(s2!.average!, 10);
    close(s2!.final!, 10);
    close(s2!.knownShare, 1);
  });

  it('une UE sans note n’a pas de moyenne ; une UE sans matière comptée n’a pas de poids', () => {
    const cs = [u1('stats', 4), u1('philo', 3), u2('nsi', 3, '12', { included: false })];
    const [s1, s2] = ueSummaries(cs, ues);
    assert.equal(s1!.average, null);
    assert.equal(s2!.counted, 0);
    assert.equal(s2!.average, null);
    assert.equal(analyse(cs, ues).coefTotal, 10, 'UE2 n’a plus de matière comptée : son poids disparaît');
  });

  it('décocher une matière garde le poids de son UE ; seule sa part dans l’UE change', () => {
    const a = analyse([u1('stats', 4, '12'), u1('philo', 3, '8'), u2('nsi', 3, '14')], ues);
    const b = analyse([u1('stats', 4, '12'), u1('philo', 3, '8', { included: false }), u2('nsi', 3, '14')], ues);
    assert.equal(b.coefTotal, a.coefTotal);
    close(b.final!, (10 * 12 + 12 * 14) / 22, 'UE1 ne vaut plus que stats');
  });

  it('doubler tous les coefficients de matière d’une UE ne change rien', () => {
    const a = analyse([u1('stats', 4, '12'), u1('philo', 3, '8'), u2('nsi', 3, '14')], ues);
    const b = analyse([u1('stats', 8, '12'), u1('philo', 6, '8'), u2('nsi', 3, '14')], ues);
    close(a.final!, b.final!);
  });

  it('la note à viser reste exacte : remplir tout ce qui manque avec elle atteint juste l’objectif', () => {
    const cs = [
      u1('stats', 4, '12'),
      u1('philo', 3),
      u1('svt', 4, '', { parts: [{ label: 'CC', weight: '40', grade: '15' }, { label: 'ET', weight: '60', grade: '' }] }),
      u2('nsi', 3, '9'),
      u2('techno', 3)
    ];
    const n = needed(cs, 12, ues);
    assert.equal(n.kind, 'needed');
    const x = (n as { grade: number }).grade;
    const fill = (g: number): CourseInput[] =>
      cs.map((c) => ({ ...c, grade: c.grade === '' && c.parts.length === 0 ? String(g) : c.grade, parts: c.parts.map((p) => ({ ...p, grade: p.grade === '' ? String(g) : p.grade })) }));
    assert.ok(analyse(fill(x), ues).final! >= 12 - 1e-9, 'avec la note trouvée, l’objectif est atteint');
    assert.ok(analyse(fill(x - 0.01), ues).final! < 12, 'un centième de moins ne suffit plus');
    const own = neededInCourse(cs, 'techno', 12, x, ues) as { grade: number };
    assert.ok(Math.abs(own.grade - x) <= 0.02, 'la note dans une matière tient compte du poids de son UE');
  });

  it('sans UE connue, une matière pèse directement son coefficient', () => {
    const cs = [course('a', 1, '10', { ue: 'inconnue' }), course('b', 3, '14')];
    close(analyse(cs, ues).final!, (10 + 3 * 14) / 4);
  });
});
