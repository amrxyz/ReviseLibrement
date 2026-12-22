/** Deep Focus : le minuteur (séances, pauses, longue pause), juste même après une longue absence. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clock, initialState, nextOf, parseState, phaseMs, progress, remaining, settle, skip, start, stop, togglePause, ROUNDS, type FocusState } from '../../web/src/deepFocus.ts';

const MIN = 60_000;
const T0 = 1_700_000_000_000;

describe('Deep Focus : rythme', () => {
  it('25 min de travail, puis 5 min de pause, 4 séances, puis 15 min de longue pause', () => {
    let s = start(initialState(), T0);
    assert.equal(phaseMs(s), 25 * MIN);
    const seen: string[] = [];
    let now = T0;
    for (let i = 0; i < 9; i++) {
      seen.push(`${s.phase}${s.round}`);
      now += phaseMs(s);
      s = settle(s, now).state;
    }
    assert.deepEqual(seen, ['work1', 'break1', 'work2', 'break2', 'work3', 'break3', 'work4', 'long4', 'work1']);
  });

  it('la variante 50 + 10 a une longue pause de 30 min', () => {
    const s = start(initialState(), T0, '50');
    assert.equal(phaseMs(s), 50 * MIN);
    assert.equal(phaseMs({ preset: '50', phase: 'break' }), 10 * MIN);
    assert.equal(phaseMs({ preset: '50', phase: 'long' }), 30 * MIN);
  });

  it('nextOf : après la 4e séance, longue pause, puis retour à la 1re', () => {
    assert.deepEqual(nextOf({ phase: 'work', round: ROUNDS }), { phase: 'long', round: ROUNDS });
    assert.deepEqual(nextOf({ phase: 'long', round: ROUNDS }), { phase: 'work', round: 1 });
    assert.deepEqual(nextOf({ phase: 'break', round: 2 }), { phase: 'work', round: 3 });
  });
});

describe('Deep Focus : temps restant', () => {
  it('décompte depuis le début de la phase', () => {
    const s = start(initialState(), T0);
    assert.equal(remaining(s, T0), 25 * MIN);
    assert.equal(remaining(s, T0 + 10 * MIN), 15 * MIN);
    assert.equal(remaining(s, T0 + 99 * MIN), 0, 'jamais négatif');
    assert.ok(Math.abs(progress(s, T0 + 5 * MIN) - 0.2) < 1e-9);
  });

  it('la pause manuelle fige le temps, et la reprise le rend sans compter la pause', () => {
    let s = start(initialState(), T0);
    s = togglePause(s, T0 + 10 * MIN);
    assert.equal(remaining(s, T0 + 10 * MIN), 15 * MIN);
    assert.equal(remaining(s, T0 + 50 * MIN), 15 * MIN, 'figé');
    assert.equal(settle(s, T0 + 500 * MIN).finished.length, 0, 'rien ne se termine en pause');
    s = togglePause(s, T0 + 40 * MIN);
    assert.equal(s.pausedAt, null);
    assert.equal(remaining(s, T0 + 40 * MIN), 15 * MIN);
    assert.equal(remaining(s, T0 + 45 * MIN), 10 * MIN);
  });
});

describe('Deep Focus : avancement', () => {
  it('une phase terminée est signalée une fois, et la suivante démarre à l’instant exact de la fin', () => {
    const s = start(initialState(), T0);
    const r = settle(s, T0 + 26 * MIN);
    assert.deepEqual(r.finished, ['work']);
    assert.equal(r.state.phase, 'break');
    assert.equal(r.state.phaseStart, T0 + 25 * MIN);
    assert.equal(remaining(r.state, T0 + 26 * MIN), 4 * MIN);
    assert.deepEqual(settle(r.state, T0 + 26 * MIN).finished, [], 'pas de nouvelle alerte');
  });

  it('après une longue absence, le minuteur retombe au bon endroit du cycle', () => {
    const s = start(initialState(), T0);
    // 25 + 5 + 25 + 5 = 60 min : on est au début de la 3e séance, 7 minutes plus tard
    const r = settle(s, T0 + 67 * MIN);
    assert.deepEqual(r.finished, ['work', 'break', 'work', 'break']);
    assert.equal(r.state.phase, 'work');
    assert.equal(r.state.round, 3);
    assert.equal(remaining(r.state, T0 + 67 * MIN), 18 * MIN);
  });

  it('un minuteur arrêté ne bouge pas', () => {
    const s = initialState();
    assert.equal(settle(s, T0 + 1000 * MIN).state, s);
  });

  it('passer saute à la phase suivante tout de suite, arrêter remet à zéro', () => {
    let s = start(initialState(), T0);
    s = skip(s, T0 + 3 * MIN);
    assert.equal(s.phase, 'break');
    assert.equal(remaining(s, T0 + 3 * MIN), 5 * MIN);
    s = skip(s, T0 + 4 * MIN);
    assert.equal(s.phase, 'work');
    assert.equal(s.round, 2);
    const stopped = stop({ ...s, sound: false });
    assert.equal(stopped.active, false);
    assert.equal(stopped.round, 1);
    assert.equal(stopped.sound, false, 'le réglage du son est gardé');
  });
});

describe('Deep Focus : affichage et mémoire', () => {
  it('l’horloge', () => {
    assert.equal(clock(25 * MIN), '25:00');
    assert.equal(clock(24 * MIN + 7_000), '24:07');
    assert.equal(clock(1), '00:01', 'arrondi vers le haut : jamais « 00:00 » avant la fin');
    assert.equal(clock(0), '00:00');
    assert.equal(clock(65 * MIN), '1:05:00');
  });

  it('relit l’état gardé, et reste sain si le contenu est abîmé', () => {
    const s: FocusState = { ...start(initialState(), T0, '50'), sound: false };
    assert.deepEqual(parseState(JSON.stringify(s)), s);
    assert.deepEqual(parseState(null), initialState());
    assert.deepEqual(parseState('pas du json'), initialState());
    assert.equal(parseState('{"active":true}').active, false, 'actif sans instant de début : ignoré');
    const odd = parseState('{"active":true,"phaseStart":5,"phase":"zzz","round":99,"preset":"7"}');
    assert.equal(odd.phase, 'work');
    assert.equal(odd.round, 1);
    assert.equal(odd.preset, '25');
  });
});
