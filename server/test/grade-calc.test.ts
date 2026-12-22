/** Le calculateur de moyenne : moyenne pondérée, note à viser (globale et par matière), évaluations détaillées. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyse, ceil2, courseAverage, fmtGrade, needed, neededInCourse, parseNumber, readGrade, type CourseInput } from '../../web/src/gradeCalc.ts';

const course = (id: string, coef: number, grade = '', extra: Partial<CourseInput> = {}): CourseInput => ({ id, coef, threshold: 6, included: true, grade, parts: [], ...extra });
const close = (a: number, b: number, msg?: string): void => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} ${a} ≈ ${b}`);

describe('lecture des nombres', () => {
  it('accepte la virgule et le point, refuse le reste', () => {
    assert.equal(parseNumber('12,5'), 12.5);
    assert.equal(parseNumber(' 12.5 '), 12.5);
    assert.equal(parseNumber('8'), 8);
    assert.equal(parseNumber('abc'), null);
    assert.equal(parseNumber('-3'), null);
    assert.equal(parseNumber('1,2,3'), null);
    assert.equal(parseNumber(''), null);
  });

  it('une note au-dessus de 20 est une erreur, un champ vide ne l’est pas', () => {
    assert.deepEqual(readGrade(''), { value: null, error: false });
    assert.deepEqual(readGrade('21'), { value: null, error: true });
    assert.deepEqual(readGrade('20'), { value: 20, error: false });
    assert.deepEqual(readGrade('x'), { value: null, error: true });
  });
});

describe('moyenne générale', () => {
  it('pondère par les coefficients', () => {
    const a = analyse([course('a', 2, '10'), course('b', 3, '15'), course('c', 5, '12')]);
    close(a.final!, (2 * 10 + 3 * 15 + 5 * 12) / 10);
    assert.equal(a.coefTotal, 10);
    close(a.knownShare, 1);
    close(a.openShare, 0);
  });

  it('ignore une matière décochée ou de coefficient nul', () => {
    const a = analyse([course('a', 2, '10'), course('b', 3, '20', { included: false }), course('c', 0, '0')]);
    close(a.final!, 10);
    assert.equal(a.coefTotal, 2);
  });

  it('sans aucune note, il n’y a pas de moyenne en cours', () => {
    const a = analyse([course('a', 2), course('b', 3)]);
    assert.equal(a.current, null);
    assert.equal(a.final, null);
    close(a.floor, 0);
    close(a.ceiling, 20);
  });

  it('la moyenne en cours ne compte que les notes connues, la fourchette encadre le reste', () => {
    const a = analyse([course('a', 1, '8'), course('b', 3)]);
    close(a.current!, 8);
    close(a.knownShare, 0.25);
    close(a.floor, 2);
    close(a.ceiling, 2 + 20 * 0.75);
  });
});

describe('note à viser (toutes les notes manquantes égales)', () => {
  it('résout A + B·x = objectif', () => {
    // 8 coef 1, reste coef 1 : (8 + x) / 2 = 12 → x = 16
    const n = needed([course('a', 1, '8'), course('b', 1)], 12);
    assert.deepEqual(n, { kind: 'needed', grade: 16 });
  });

  it('arrondit vers le haut : la note affichée atteint l’objectif', () => {
    // (7 + 2x) / 3 = 10 → x = 11,5 ; (30 + 4x) / 7 = 11 → x = 11,75 ; (10 + 2x) / 3 = 12 → x = 13
    assert.deepEqual(needed([course('a', 1, '7'), course('b', 2)], 10), { kind: 'needed', grade: 11.5 });
    assert.deepEqual(needed([course('a', 3, '10'), course('b', 4)], 11), { kind: 'needed', grade: 11.75 });
    assert.deepEqual(needed([course('a', 1, '10'), course('b', 2)], 12), { kind: 'needed', grade: 13 });
    // (11 + 2x) / 3 = 11 → x = 11 pile : pas de centime de trop
    assert.deepEqual(needed([course('a', 1, '11'), course('b', 2)], 11), { kind: 'needed', grade: 11 });
    // (7 + 2x) / 3 = 9,88 → x = 11,32
    assert.deepEqual(needed([course('a', 1, '7'), course('b', 2)], 9.88), { kind: 'needed', grade: 11.32 });
    assert.deepEqual(needed([course('a', 3, '14'), course('b', 2)], 12), { kind: 'needed', grade: 9 });
    assert.deepEqual(needed([course('a', 2, '10'), course('b', 1)], 10.5), { kind: 'needed', grade: 11.5 });
    assert.deepEqual(needed([course('a', 1, '10'), course('b', 2)], 11), { kind: 'needed', grade: 11.5 });
    assert.deepEqual(needed([course('a', 1, '10'), course('b', 2)], 10.4), { kind: 'needed', grade: 10.6 });
    assert.deepEqual(needed([course('a', 1, '10'), course('b', 2)], 10.5), { kind: 'needed', grade: 10.75 });
    assert.deepEqual(needed([course('a', 1, '10'), course('b', 2)], 10.1), { kind: 'needed', grade: 10.15 });
    assert.deepEqual(needed([course('a', 1, '10'), course('b', 2)], 10.33), { kind: 'needed', grade: 10.5 });
    // (10 + 3x) / 4 = 11 → x = 11,333… → 11,34
    assert.deepEqual(needed([course('a', 1, '10'), course('b', 3)], 11), { kind: 'needed', grade: 11.34 });
  });

  it('détecte l’objectif déjà acquis, hors de portée, ou une moyenne complète', () => {
    assert.deepEqual(needed([course('a', 3, '20'), course('b', 1)], 10), { kind: 'acquired' });
    const imp = needed([course('a', 3, '2'), course('b', 1)], 18);
    assert.equal(imp.kind, 'impossible');
    close((imp as { best: number }).best, 0.75 * 2 + 0.25 * 20);
    assert.deepEqual(needed([course('a', 1, '12'), course('b', 1, '8')], 10), { kind: 'complete', final: 10, reached: true });
    assert.deepEqual(needed([course('a', 1, '12'), course('b', 1, '7')], 10), { kind: 'complete', final: 9.5, reached: false });
  });

  it('exactement 20 requis est possible, 20,01 ne l’est pas', () => {
    // (10 + x) / 2 = 15 → x = 20
    assert.deepEqual(needed([course('a', 1, '10'), course('b', 1)], 15), { kind: 'needed', grade: 20 });
    assert.equal(needed([course('a', 1, '10'), course('b', 1)], 15.01).kind, 'impossible');
  });

  it('propriété : avec la note annoncée sur chaque note manquante, la moyenne atteint l’objectif', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 400; i++) {
      const cs = Array.from({ length: 2 + Math.floor(rnd() * 6) }, (_, k) => course(`c${k}`, 1 + Math.floor(rnd() * 4), rnd() < 0.5 ? String(Math.round(rnd() * 400) / 20) : ''));
      const target = Math.round(rnd() * 400) / 20;
      const n = needed(cs, target);
      if (n.kind !== 'needed') continue;
      const filled = cs.map((c) => (c.grade === '' ? { ...c, grade: String(n.grade) } : c));
      const f = analyse(filled).final!;
      assert.ok(f >= target - 1e-9, `${f} ≥ ${target}`);
      assert.ok(f < target + 0.01 * (analyse(cs).openShare) + 1e-9, 'sans excès : moins d’un centième de trop');
    }
  });
});

describe('évaluations détaillées d’une matière', () => {
  const parts = (cc: string, partiel: string): CourseInput['parts'] => [
    { label: 'CC', weight: '40', grade: cc },
    { label: 'Partiel', weight: '60', grade: partiel }
  ];

  it('pondère les évaluations au sein de la matière', () => {
    const c = course('a', 3, '', { parts: parts('14', '10') });
    close(courseAverage(c).average!, 0.4 * 14 + 0.6 * 10);
    close(analyse([c]).final!, 11.6);
  });

  it('calcule la note du partiel à avoir pour finir la matière à un objectif', () => {
    // seule matière : 0,4×14 + 0,6×x = 12 → x = 10,666… → 10,67
    const n = needed([course('a', 3, '', { parts: parts('14', '') })], 12);
    assert.deepEqual(n, { kind: 'needed', grade: 10.67 });
    close(courseAverage(course('a', 3, '', { parts: parts('14', '') })).average!, 14);
  });

  it('une matière détaillée garde son coefficient dans la moyenne générale', () => {
    // a (coef 1) : 12 ; b (coef 3) : CC 20 à 40 %, partiel inconnu ; objectif 14
    // part acquise : 0,25×12 + 0,75×0,4×20 = 3 + 6 = 9 ; part ouverte : 0,75×0,6 = 0,45 → x = 5/0,45 = 11,11…
    const cs = [course('a', 1, '12'), course('b', 3, '', { parts: parts('20', '') })];
    assert.deepEqual(needed(cs, 14), { kind: 'needed', grade: 11.12 });
  });

  it('des poids tous nuls retombent sur la note de la matière', () => {
    const c = course('a', 2, '9', { parts: [{ label: 'CC', weight: '0', grade: '15' }] });
    close(analyse([c]).final!, 9);
  });
});

describe('note à viser dans une matière précise', () => {
  it('suppose les autres notes manquantes à la valeur donnée', () => {
    // a coef 1 (inconnue), b coef 1 (inconnue), c coef 2 = 10. Objectif 12, b supposée 12 :
    // (x + 12 + 20)/4 = 12 → x = 16
    const cs = [course('a', 1), course('b', 1), course('c', 2, '10')];
    assert.deepEqual(neededInCourse(cs, 'a', 12, 12), { kind: 'needed', grade: 16 });
    // si b est supposée à 20 : (x + 20 + 20)/4 = 12 → x = 8
    assert.deepEqual(neededInCourse(cs, 'a', 12, 20), { kind: 'needed', grade: 8 });
  });

  it('renvoie null pour une matière entièrement notée', () => {
    assert.equal(neededInCourse([course('a', 1, '10'), course('b', 1)], 'a', 12, 10), null);
  });

  it('si toutes les inconnues partagent la même note, on retrouve la note globale', () => {
    const cs = [course('a', 1), course('b', 2), course('c', 2, '9')];
    const g = needed(cs, 11) as { grade: number };
    // la note globale vaut ~ x ; en supposant les autres à x, la matière a doit aussi valoir ~ x
    const own = neededInCourse(cs, 'a', 11, g.grade) as { grade: number };
    assert.ok(Math.abs(own.grade - g.grade) <= 0.02, `${own.grade} ≈ ${g.grade}`);
  });
});

describe('affichage', () => {
  it('ceil2 et fmtGrade', () => {
    assert.equal(ceil2(10.661), 10.67);
    assert.equal(ceil2(12), 12);
    assert.equal(ceil2(12 + 1e-12), 12);
    assert.equal(fmtGrade(12.5), '12,5');
    assert.equal(fmtGrade(8), '8');
    assert.equal(fmtGrade(11.666666), '11,67');
  });
});
