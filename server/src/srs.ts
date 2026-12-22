/**
 * Planification des révisions avec FSRS (ts-fsrs), adaptée à un examen à date fixe :
 * l'intervalle maximal est plafonné pour que chaque carte revienne AVANT le DS,
 * pas dans six mois.
 */
import { createEmptyCard, fsrs, generatorParameters, Rating, State, type Card, type FSRS, type Grade } from 'ts-fsrs';

export const DAY_MS = 86_400_000;

export interface StoredState {
  due: number;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  state: number;
  last_review: number | null;
}

const cache = new Map<string, FSRS>();

/** Plafond d'intervalle : à J-X du DS, on ne programme jamais au-delà de ~40 % du temps restant. */
export function maxIntervalFor(daysToExam: number | null): number {
  if (daysToExam === null) return 60;
  return Math.max(1, Math.min(180, Math.floor(daysToExam * 0.4)));
}

export function scheduler(retention: number, maxInterval: number): FSRS {
  const key = `${retention.toFixed(2)}:${maxInterval}`;
  let f = cache.get(key);
  if (!f) {
    f = fsrs(
      generatorParameters({
        request_retention: Math.min(0.97, Math.max(0.7, retention)),
        maximum_interval: maxInterval,
        enable_fuzz: true,
        enable_short_term: true
      })
    );
    cache.set(key, f);
  }
  return f;
}

export function toCard(s: StoredState | null, now: Date): Card {
  if (!s) return createEmptyCard(now);
  return {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: s.elapsed_days,
    scheduled_days: s.scheduled_days,
    reps: s.reps,
    lapses: s.lapses,
    state: s.state as State,
    last_review: s.last_review === null ? undefined : new Date(s.last_review)
  };
}

export function fromCard(c: Card): StoredState {
  return {
    due: c.due.getTime(),
    stability: c.stability,
    difficulty: c.difficulty,
    elapsed_days: c.elapsed_days,
    scheduled_days: c.scheduled_days,
    reps: c.reps,
    lapses: c.lapses,
    state: c.state,
    last_review: c.last_review ? c.last_review.getTime() : null
  };
}

export interface ReviewResult {
  next: StoredState;
  stateBefore: number;
}

/**
 * Applique une note 1..4 (Again, Hard, Good, Easy) à l'état courant.
 * `cap` : plafond strict en jours. ts-fsrs peut le dépasser d'un ou deux jours quand
 * Hard/Good/Easy sont tous écrasés par maximum_interval (il force good > hard et easy > good).
 */
export function applyReview(prev: StoredState | null, rating: 1 | 2 | 3 | 4, f: FSRS, now = new Date(), cap = Number.POSITIVE_INFINITY): ReviewResult {
  const card = toCard(prev, now);
  const out = f.next(card, now, rating as Grade);
  const next = fromCard(out.card);
  if (next.scheduled_days > cap) {
    next.scheduled_days = cap;
    next.due = now.getTime() + cap * DAY_MS;
  }
  return { next, stateBefore: prev ? prev.state : State.New };
}

/** Probabilité (0..1) de se souvenir aujourd'hui. 0 pour une carte jamais vue. */
export function retrievability(s: StoredState | null, f: FSRS, now = new Date()): number {
  if (!s || s.state === State.New) return 0;
  const r = f.get_retrievability(toCard(s, now), now, false);
  return Number.isFinite(r) ? r : 0;
}

/** Note d'auto-évaluation d'un exercice (0..3) → note FSRS. */
export function gradeFromSelf(selfGrade: number): 1 | 2 | 3 | 4 {
  return ([1, 2, 3, 4] as const)[Math.max(0, Math.min(3, selfGrade))]!;
}

export { Rating, State };
