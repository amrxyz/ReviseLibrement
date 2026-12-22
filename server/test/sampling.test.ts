/**
 * Le choix du jeton suivant de l'assistante (web/src/sampling.ts) : la version rapide, sur les valeurs 16 bits du modèle, doit donner
 * EXACTEMENT le même jeton que l'ancienne version sur nombres, pour les mêmes valeurs et le même tirage au sort.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { halfToFloat, pickFloat, pickHalf, pickToken } from '../../web/src/sampling.ts';

// ─── la référence : l'ancienne fonction, recopiée telle quelle ───
const TEMPERATURE = 0.1;
const TOP_K = 50;
const REPETITION_PENALTY = 1.1;
function oldPick(logits: Float32Array, seen: Set<number>, random: () => number): number {
  for (const id of seen) logits[id] = logits[id]! > 0 ? logits[id]! / REPETITION_PENALTY : logits[id]! * REPETITION_PENALTY;
  const topIds: number[] = [];
  const topVals: number[] = [];
  for (let i = 0; i < logits.length; i++) {
    const v = logits[i]!;
    if (topIds.length === TOP_K && v <= topVals[TOP_K - 1]!) continue;
    let j = topIds.length < TOP_K ? topIds.length : TOP_K - 1;
    while (j > 0 && topVals[j - 1]! < v) j--;
    topIds.splice(j, 0, i);
    topVals.splice(j, 0, v);
    if (topIds.length > TOP_K) {
      topIds.pop();
      topVals.pop();
    }
  }
  const best = topVals[0]!;
  const weights = topVals.map((v) => Math.exp((v - best) / TEMPERATURE));
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return topIds[i]!;
  }
  return topIds[0]!;
}

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Des valeurs 16 bits réalistes : la plupart autour de 0, quelques gagnantes nettes, parfois des égalités, des zéros des deux signes, des infinis. */
function makeLogits(rand: () => number, vocab: number, coarse: boolean): Uint16Array {
  const out = new Uint16Array(vocab);
  const toHalf = (x: number): number => {
    // arrondi simple vers la demi-précision, par essais : on cherche le motif 16 bits dont la valeur est la plus proche
    const sign = x < 0 || Object.is(x, -0) ? 0x8000 : 0;
    const a = Math.abs(x);
    if (a === 0) return sign;
    if (a >= 65504) return sign | 0x7bff;
    let e = Math.floor(Math.log2(a));
    if (e < -14) return sign | Math.round(a / 2 ** -24);
    let m = Math.round((a / 2 ** e - 1) * 1024);
    if (m === 1024) {
      m = 0;
      e++;
    }
    return sign | ((e + 15) << 10) | m;
  };
  for (let i = 0; i < vocab; i++) {
    let x = (rand() - 0.5) * 12;
    if (coarse) x = Math.round(x * 2) / 2; // beaucoup d'égalités
    out[i] = toHalf(x);
  }
  // quelques gagnants nets
  for (let k = 0; k < 6; k++) out[Math.floor(rand() * vocab)] = toHalf(8 + rand() * 4);
  // des zéros des deux signes, un infini négatif
  out[Math.floor(rand() * vocab)] = 0x0000;
  out[Math.floor(rand() * vocab)] = 0x8000;
  out[Math.floor(rand() * vocab)] = 0xfc00;
  return out;
}

function toFloat32(h: Uint16Array): Float32Array {
  const out = new Float32Array(h.length);
  for (let i = 0; i < h.length; i++) out[i] = halfToFloat(h[i]!);
  return out;
}

describe('choix du jeton suivant : version rapide = ancienne version', () => {
  it('même jeton sur 3000 tirages (valeurs variées, égalités, jetons déjà vus)', () => {
    const rand = rng(12345);
    for (let trial = 0; trial < 3000; trial++) {
      const vocab = 300 + Math.floor(rand() * 4000);
      const half = makeLogits(rand, vocab, trial % 3 === 0);
      // des jetons vus : la consigne et la réponse, avec quelques-uns parmi les gagnants
      const seen = new Set<number>();
      const nSeen = Math.floor(rand() * 400);
      for (let s = 0; s < nSeen; s++) seen.add(Math.floor(rand() * vocab));
      const before = half.slice();
      const seed = Math.floor(rand() * 1e9);
      const expected = oldPick(toFloat32(half), seen, rng(seed));
      const got = pickHalf(half, seen, rng(seed));
      assert.equal(got, expected, `essai ${trial}`);
      assert.deepEqual(half, before, 'les valeurs du modèle sont rendues intactes');
    }
  });

  it('même jeton pour tous les tirages possibles (début, milieu, fin de la distribution)', () => {
    const rand = rng(99);
    const half = makeLogits(rand, 2000, true);
    const seen = new Set<number>(Array.from({ length: 80 }, () => Math.floor(rand() * 2000)));
    for (const r of [0, 0.0001, 0.3, 0.5, 0.9, 0.999999, 0.9999999999]) {
      assert.equal(pickHalf(half, seen, () => r), oldPick(toFloat32(half), seen, () => r), `r = ${r}`);
    }
  });

  it('un jeton déjà vu qui gagnait nettement perd sa place à cause de la pénalité, comme avant', () => {
    const half = new Uint16Array(500);
    const big = (v: number) => Math.round((v - 1) * 1024) | (3 << 10); // 2^(3-15+...) : valeurs croissantes de la même puissance de 2
    for (let i = 0; i < half.length; i++) half[i] = big(1 + (i % 100) / 100);
    const seen = new Set<number>([99, 199, 299, 399, 499, 5, 6, 7]);
    for (let seed = 1; seed <= 200; seed++) assert.equal(pickHalf(half, seen, rng(seed)), oldPick(toFloat32(half), seen, rng(seed)));
  });

  it('pickToken lit aussi les nombres 32 bits et les valeurs 16 bits d’un Float16Array', () => {
    const rand = rng(7);
    const half = makeLogits(rand, 1200, false);
    const seen = new Set<number>([3, 40, 700]);
    const seed = 4242;
    const expected = oldPick(toFloat32(half), seen, rng(seed));
    assert.equal(pickToken(toFloat32(half), seen, rng(seed)), expected);
    assert.equal(pickToken(half, seen, rng(seed)), expected);
    // un tableau 16 bits qui ne commence pas au début de son tampon
    const shifted = new Uint16Array(new ArrayBuffer(half.byteLength + 8), 8, half.length);
    shifted.set(half);
    assert.equal(pickToken(shifted, seen, rng(seed)), expected);
    assert.equal(pickFloat(toFloat32(half), seen, rng(seed)), expected);
  });

  it('rend toujours un numéro de jeton valide', () => {
    const rand = rng(5);
    for (let t = 0; t < 200; t++) {
      const half = makeLogits(rand, 1000, t % 2 === 0);
      const id = pickHalf(half, new Set([1, 2, 3]), rand);
      assert.ok(Number.isInteger(id) && id >= 0 && id < 1000);
    }
  });
});
