/**
 * Vérifications des exercices marqués « trust: calcul » : chaque résultat annoncé est recalculé ici.
 * `npm run content:check` les exécute toutes.
 */
import assert from 'node:assert/strict';

const near = (got: number, want: number) => assert.ok(Math.abs(got - want) < 1e-9, `${got} ≠ ${want}`);

export const checks: Record<string, () => void> = {
  'maths6e.fractions.ex1': () => {
    near(24 / 3, 8);
    near(24 / 4, 6);
    near((24 - 8 - 6) / 24, 5 / 12);
  },
  'maths4e.pythagore.ex1': () => near(Math.hypot(6, 8), 10),
  'maths4e.pythagore.ex2': () => near(Math.sqrt(5 ** 2 - 1.4 ** 2), 4.8),
  'physique4e.loi-ohm.ex1': () => near(6 / 0.02, 300),
  'maths2de.fonctions-affines.ex1': () => {
    const first = Array.from({ length: 100 }, (_, x) => x).find((x) => 2 * x + 30 < 5 * x);
    assert.equal(first, 11);
  },
  'maths1re.second-degre.ex1': () => {
    for (const x of [-1, 3]) near(2 * x * x - 4 * x - 6, 0);
  },
  'maths1re.second-degre.ex2': () => {
    const h = (t: number) => -5 * t * t + 20 * t + 1;
    near(h(2), 21);
    assert.ok(h(1.9) < 21 && h(2.1) < 21);
  },
  'nsi1re.binaire.ex1': () => assert.equal((45).toString(2), '101101')
};
