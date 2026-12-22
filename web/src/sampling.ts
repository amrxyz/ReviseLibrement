/**
 * Choix du jeton suivant par l'assistante : pénalité de répétition, puis tirage parmi les TOP_K meilleurs à basse température.
 *
 * Le modèle rend, à chaque jeton, ≈ 125 000 valeurs en demi-précision (float16). Les convertir toutes en nombres puis toutes les parcourir
 * coûtait plusieurs millisecondes par jeton, sur le fil principal de la page. `pickToken` compare les valeurs telles quelles (en entiers
 * de 16 bits, dans le même ordre que les nombres qu'elles représentent) et ne convertit que les quelques candidats retenus.
 * Le résultat est exactement celui de `pickFloat`, l'ancienne version sur nombres (voir server/test/sampling.test.ts).
 */

/** Réglages recommandés par Liquid AI pour la conversation. */
export const TEMPERATURE = 0.1;
export const TOP_K = 50;
export const REPETITION_PENALTY = 1.1;

export function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const f = h & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 0x1f) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}

/** Tirage parmi les meilleures valeurs (déjà triées de la plus grande à la plus petite) : à basse température, presque toujours la première. */
function draw(ids: number[], vals: number[], random: () => number): number {
  const best = vals[0]!;
  const weights = vals.map((v) => Math.exp((v - best) / TEMPERATURE));
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return ids[i]!;
  }
  return ids[0]!;
}

/** Version sur nombres (Float32Array), la référence : pénalité de répétition, les TOP_K meilleurs, tirage. Modifie `logits`. */
export function pickFloat(logits: Float32Array<ArrayBufferLike>, seen: Set<number>, random: () => number = Math.random): number {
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
  return draw(topIds, topVals, random);
}

/** Un nombre en demi-précision, en entier qui se range comme lui (négatifs inversés, -0 = +0). */
const key = (x: number): number => (x === 0x8000 ? 0x8000 : x & 0x8000 ? ~x & 0xffff : x | 0x8000);
const isNaNHalf = (x: number): boolean => (x & 0x7fff) > 0x7c00;
/** Valeur « moins l'infini » : sert de marque aux jetons déjà vus pendant le parcours. */
const MINUS_INF = 0xfc00;

/**
 * Même choix que `pickFloat`, directement sur les valeurs 16 bits du modèle. Les jetons déjà vus (consigne + réponse) sont écartés du parcours,
 * puis ajoutés avec leur valeur pénalisée si celle-ci peut encore entrer parmi les meilleurs ; ils ne sont convertis que dans ce cas.
 * `half` est rendu tel quel (ses valeurs sont remises en place).
 */
export function pickHalf(half: Uint16Array, seen: Set<number>, random: () => number = Math.random): number {
  const n = half.length;
  const seenIds: number[] = [];
  const originals: number[] = [];
  for (const id of seen) {
    if (id < 0 || id >= n) continue;
    seenIds.push(id);
    originals.push(half[id]!);
    half[id] = MINUS_INF;
  }

  // Les TOP_K meilleurs parmi les jetons non vus, du plus grand au plus petit ; à valeur égale, le plus petit numéro d'abord.
  const ck = new Int32Array(TOP_K);
  const ci = new Int32Array(TOP_K);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const x = half[i]!;
    const k = x === 0x8000 ? 0x8000 : x & 0x8000 ? ~x & 0xffff : x | 0x8000;
    if (count === TOP_K && k <= ck[TOP_K - 1]!) continue;
    if (isNaNHalf(x)) continue;
    let j = count < TOP_K ? count : TOP_K - 1;
    while (j > 0 && ck[j - 1]! < k) {
      ck[j] = ck[j - 1]!;
      ci[j] = ci[j - 1]!;
      j--;
    }
    ck[j] = k;
    ci[j] = i;
    if (count < TOP_K) count++;
  }
  for (let s = 0; s < seenIds.length; s++) half[seenIds[s]!] = originals[s]!;

  const ids: number[] = [];
  const vals: number[] = [];
  for (let c = 0; c < count; c++) {
    if (ck[c] === key(MINUS_INF) && seen.has(ci[c]!)) continue; // marque d'un jeton vu, pas une vraie valeur
    ids.push(ci[c]!);
    vals.push(halfToFloat(half[ci[c]!]!));
  }
  // Un jeton vu ne peut qu'y perdre (la pénalité diminue sa valeur) : s'il était déjà en dessous du dernier retenu, il n'entre pas.
  const floor = count === TOP_K ? ck[TOP_K - 1]! : -1;
  const extra: { id: number; v: number }[] = [];
  for (let s = 0; s < seenIds.length; s++) {
    const x = originals[s]!;
    if (isNaNHalf(x) || key(x) < floor) continue;
    const v = halfToFloat(x);
    // Les valeurs de l'ancienne version vivent dans un Float32Array : la valeur pénalisée y est arrondie sur 32 bits.
    extra.push({ id: seenIds[s]!, v: Math.fround(v > 0 ? v / REPETITION_PENALTY : v * REPETITION_PENALTY) });
  }
  if (extra.length === 0) return draw(ids, vals, random);

  const all = ids.map((id, i) => ({ id, v: vals[i]! })).concat(extra);
  all.sort((a, b) => (b.v !== a.v ? b.v - a.v : a.id - b.id));
  const top = all.slice(0, TOP_K);
  return draw(
    top.map((t) => t.id),
    top.map((t) => t.v),
    random
  );
}

/** Choisit le jeton suivant d'après les valeurs rendues par le modèle (demi-précision brute, ou nombres 32 bits). */
export function pickToken(logits: ArrayBufferView, seen: Set<number>, random: () => number = Math.random): number {
  if (logits instanceof Float32Array) return pickFloat(logits, seen, random);
  const bytes = (logits as unknown as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT;
  if (bytes !== 2) throw new Error('Valeurs du modèle inattendues.');
  // Uint16Array (valeurs brutes) ou Float16Array (navigateur récent) : les deux se lisent comme des entiers de 16 bits.
  return pickHalf(new Uint16Array(logits.buffer, logits.byteOffset, logits.byteLength / 2), seen, random);
}
