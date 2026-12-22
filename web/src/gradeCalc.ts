/**
 * Calculateur de moyenne : de la moyenne générale vers la note à viser.
 *
 * La moyenne générale est une moyenne pondérée de matières (leur coefficient), et chaque matière peut être elle-même
 * une moyenne pondérée d'évaluations (CC, partiel…). Quand les matières sont rangées en unités d'enseignement (UE, voir maquette.ts),
 * il y a un niveau de plus : chaque UE est la moyenne pondérée de ses matières, et la moyenne générale est la moyenne pondérée des UE
 * (leur coefficient). Tout reste linéaire : la moyenne générale vaut
 * `A + B × x`, où `A` est la part déjà acquise (notes connues) et `B` le poids des notes manquantes, que l'on suppose
 * toutes égales à `x`. Viser une moyenne `T`, c'est résoudre `x = (T − A) ÷ B`.
 */

export const MAX_GRADE = 20;
export const EPS = 1e-9;

/** Une évaluation d'une matière (contrôle continu, partiel…). Les champs restent du texte : c'est ce que l'on tape. */
export interface PartInput { label: string; weight: string; grade: string }

export interface CourseInput {
  id: string;
  /** Coefficient de la matière dans la moyenne générale. */
  coef: number;
  /** Note seuil de la matière (sous cette note, elle pose problème), ou null. */
  threshold: number | null;
  /** Une matière décochée est ignorée du calcul (par exemple pour voir la moyenne sans l'anglais). */
  included: boolean;
  /** Note de la matière quand elle n'est pas détaillée en évaluations. */
  grade: string;
  parts: PartInput[];
  /** L'UE de la matière : sa moyenne d'UE pèse `ues[ue]` dans la moyenne générale. Sans UE connue, la matière pèse directement son coefficient. */
  ue?: string;
}

/** Le poids de chaque UE dans la moyenne générale (identifiant d'UE → coefficient). */
export type UeWeights = Readonly<Record<string, number>>;

/** « 12,5 » et « 12.5 » se lisent pareil ; tout ce qui n'est pas un nombre positif vaut `null`. */
export function parseNumber(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Une note lue : `value` est `null` si le champ est vide ou invalide ; `error` est vrai si quelque chose a été tapé mais n'est pas une note valable. */
export function readGrade(s: string): { value: number | null; error: boolean } {
  if (s.trim() === '') return { value: null, error: false };
  const n = parseNumber(s);
  if (n === null || n > MAX_GRADE + EPS) return { value: null, error: true };
  return { value: n, error: false };
}

/** Une note (ou une part) de la moyenne générale : son poids dans le total (la somme des poids vaut 1) et sa valeur si elle est connue. */
export interface Leaf { courseId: string; ue: string | null; partIndex: number | null; share: number; grade: number | null }

/**
 * Les matières comptées, rangées par groupe : une UE connue forme un groupe qui pèse le coefficient de l'UE (que toutes ses matières soient
 * comptées ou non), une matière sans UE forme un groupe à elle seule qui pèse son coefficient.
 */
function weigh(courses: readonly CourseInput[], ues: UeWeights): { live: CourseInput[]; groups: Map<string, { weight: number; coefSum: number }>; keyOf: (c: CourseInput) => string; total: number } {
  const live = courses.filter((c) => c.included && c.coef > 0);
  const ueOf = (c: CourseInput): string | null => (c.ue !== undefined && (ues[c.ue] ?? 0) > 0 ? c.ue : null);
  const keyOf = (c: CourseInput): string => ueOf(c) ?? `#${c.id}`;
  const groups = new Map<string, { weight: number; coefSum: number }>();
  for (const c of live) {
    const g = groups.get(keyOf(c)) ?? { weight: ueOf(c) !== null ? ues[c.ue!]! : c.coef, coefSum: 0 };
    g.coefSum += c.coef;
    groups.set(keyOf(c), g);
  }
  let total = 0;
  for (const g of groups.values()) total += g.weight;
  return { live, groups, keyOf, total };
}

export function leavesOf(courses: readonly CourseInput[], ues: UeWeights = {}): Leaf[] {
  const { live, groups, keyOf, total } = weigh(courses, ues);
  if (total <= 0) return [];
  const out: Leaf[] = [];
  for (const c of live) {
    const g = groups.get(keyOf(c))!;
    const courseShare = (g.weight / total) * (c.coef / g.coefSum);
    const ue = c.ue !== undefined && (ues[c.ue] ?? 0) > 0 ? c.ue : null;
    const weights = c.parts.map((p) => parseNumber(p.weight) ?? 0);
    const weightSum = weights.reduce((n, w) => n + w, 0);
    if (c.parts.length > 0 && weightSum > 0) {
      c.parts.forEach((p, i) => {
        if (weights[i]! > 0) out.push({ courseId: c.id, ue, partIndex: i, share: (courseShare * weights[i]!) / weightSum, grade: readGrade(p.grade).value });
      });
    } else {
      out.push({ courseId: c.id, ue, partIndex: null, share: courseShare, grade: readGrade(c.grade).value });
    }
  }
  return out;
}

export interface Analysis {
  /** Somme des coefficients comptés (ceux des UE, puis ceux des matières sans UE). */
  coefTotal: number;
  /** Part de la moyenne générale déjà fixée par des notes connues (0 à 1). */
  knownShare: number;
  /** Part encore ouverte (1 − knownShare). */
  openShare: number;
  /** Contribution des notes connues à la moyenne générale (`A`). */
  acquired: number;
  /** Moyenne des seules notes connues (ce que vaudrait la moyenne si le reste était pareil), ou null s'il n'y en a aucune. */
  current: number | null;
  /** Moyenne générale si toutes les notes manquantes valent 0, puis 20. */
  floor: number;
  ceiling: number;
  /** Moyenne générale définitive quand plus aucune note ne manque. */
  final: number | null;
}

export function analyse(courses: readonly CourseInput[], ues: UeWeights = {}): Analysis {
  const leaves = leavesOf(courses, ues);
  const coefTotal = weigh(courses, ues).total;
  let acquired = 0, knownShare = 0, open = 0;
  for (const l of leaves) {
    if (l.grade === null) open += l.share;
    else {
      acquired += l.share * l.grade;
      knownShare += l.share;
    }
  }
  const complete = leaves.length > 0 && open < EPS;
  return {
    coefTotal,
    knownShare,
    openShare: open,
    acquired,
    current: knownShare > EPS ? acquired / knownShare : null,
    floor: acquired,
    ceiling: acquired + MAX_GRADE * open,
    final: complete ? acquired : null
  };
}

export type Need =
  /** Plus aucune note ne manque : la moyenne est ce qu'elle est. */
  | { kind: 'complete'; final: number; reached: boolean }
  /** Même avec 0 partout sur le reste, l'objectif est atteint. */
  | { kind: 'acquired' }
  /** Même avec 20 partout sur le reste, l'objectif est hors de portée. */
  | { kind: 'impossible'; best: number }
  /** Il faut au moins `grade` sur chacune des notes manquantes. */
  | { kind: 'needed'; grade: number };

/** On arrondit vers le haut au centième : la note affichée atteint vraiment l'objectif (12,666… devient 12,67, jamais 12,66). */
export const ceil2 = (x: number): number => Math.ceil(x * 100 - 1e-7) / 100;

function classify(acquired: number, open: number, target: number): Need {
  if (open < EPS) return { kind: 'complete', final: acquired, reached: acquired >= target - 1e-7 };
  const x = (target - acquired) / open;
  if (x <= EPS) return { kind: 'acquired' };
  if (x > MAX_GRADE + EPS) return { kind: 'impossible', best: acquired + MAX_GRADE * open };
  return { kind: 'needed', grade: Math.min(MAX_GRADE, ceil2(x)) };
}

/** La note à obtenir sur toutes les notes manquantes pour finir à `target` de moyenne générale. */
export function needed(courses: readonly CourseInput[], target: number, ues: UeWeights = {}): Need {
  const a = analyse(courses, ues);
  return classify(a.acquired, a.openShare, target);
}

/**
 * La note à obtenir dans une matière précise pour finir à `target`, en supposant que les notes manquantes des AUTRES
 * matières valent `others`. `null` si cette matière n'a aucune note manquante.
 */
export function neededInCourse(courses: readonly CourseInput[], courseId: string, target: number, others: number, ues: UeWeights = {}): Need | null {
  const leaves = leavesOf(courses, ues);
  let acquired = 0, mine = 0;
  for (const l of leaves) {
    if (l.grade !== null) acquired += l.share * l.grade;
    else if (l.courseId === courseId) mine += l.share;
    else acquired += l.share * others;
  }
  if (mine < EPS) return null;
  return classify(acquired, mine, target);
}

/** Moyenne d'une matière à partir de ses seules évaluations connues (pondérées), pour l'afficher à côté de ses évaluations. */
export function courseAverage(c: CourseInput): { average: number | null; knownWeight: number; totalWeight: number } {
  if (c.parts.length === 0) {
    const g = readGrade(c.grade).value;
    return { average: g, knownWeight: g === null ? 0 : 1, totalWeight: 1 };
  }
  let sum = 0, known = 0, total = 0;
  for (const p of c.parts) {
    const w = parseNumber(p.weight) ?? 0;
    total += w;
    const g = readGrade(p.grade).value;
    if (g !== null) {
      sum += w * g;
      known += w;
    }
  }
  return { average: known > 0 ? sum / known : null, knownWeight: known, totalWeight: total };
}

export interface UeSummary {
  ue: string;
  coef: number;
  /** Matières de l'UE comptées dans le calcul. */
  counted: number;
  /** Moyenne des notes déjà connues de l'UE (pondérées), ou null s'il n'y en a aucune. */
  average: number | null;
  /** Part de l'UE déjà fixée par des notes connues (0 à 1). */
  knownShare: number;
  /** Moyenne définitive de l'UE quand plus aucune note ne manque. */
  final: number | null;
  /** Moyenne de l'UE avec 0, puis 20, sur ce qui reste. */
  floor: number | null;
  ceiling: number | null;
}

/** La moyenne de chaque UE (dans l'ordre de `order`), d'après les notes saisies. Une UE sans matière comptée n'a ni moyenne ni poids. */
export function ueSummaries(courses: readonly CourseInput[], ues: UeWeights, order: readonly string[] = Object.keys(ues)): UeSummary[] {
  const leaves = leavesOf(courses, ues);
  return order.map((ue) => {
    const mine = leaves.filter((l) => l.ue === ue);
    const counted = courses.filter((c) => c.included && c.coef > 0 && c.ue === ue).length;
    const all = mine.reduce((n, l) => n + l.share, 0);
    if (all < EPS) return { ue, coef: ues[ue] ?? 0, counted, average: null, knownShare: 0, final: null, floor: null, ceiling: null };
    let known = 0, acquired = 0;
    for (const l of mine) if (l.grade !== null) {
      known += l.share;
      acquired += l.share * l.grade;
    }
    const open = all - known;
    return {
      ue,
      coef: ues[ue] ?? 0,
      counted,
      average: known > EPS ? acquired / known : null,
      knownShare: known / all,
      final: open < EPS ? acquired / all : null,
      floor: acquired / all,
      ceiling: (acquired + MAX_GRADE * open) / all
    };
  });
}

/** « 12,5 », « 8 », « 11,67 » : jamais plus de deux décimales, la virgule française. */
export const fmtGrade = (x: number): string => (Math.round(x * 100) / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
