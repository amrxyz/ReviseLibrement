/**
 * Deep Focus : des séances de travail chronométrées, séparées par des pauses (méthode Pomodoro).
 *
 * Rythme par défaut : 25 min de travail, 5 min de pause, et une longue pause de 15 min après la 4e séance. Une variante 50 + 10 (longue pause 30)
 * convient mieux aux TD et aux exercices rédigés.
 *
 * Le minuteur ne compte pas des secondes : il garde l'instant de début de la phase en cours. Il reste donc juste quand l'onglet est ralenti
 * ou en arrière-plan, quand on change de page, et même quand on recharge ou ferme l'application (l'état est gardé dans le navigateur).
 * Cette partie ne touche ni au DOM ni à l'horloge : tout est testable (server/test/deep-focus.test.ts).
 */

export type Phase = 'work' | 'break' | 'long';
export type PresetId = '25' | '50';

/** Durées en minutes. `rounds` séances de travail, puis la longue pause. */
export const PRESETS: Record<PresetId, { work: number; short: number; long: number; label: string }> = {
  '25': { work: 25, short: 5, long: 15, label: '25 min + 5 min' },
  '50': { work: 50, short: 10, long: 30, label: '50 min + 10 min' }
};
export const ROUNDS = 4;
const MIN = 60_000;

export interface FocusState {
  /** Une séance est lancée (en marche ou en pause). */
  active: boolean;
  preset: PresetId;
  phase: Phase;
  /** Numéro de la séance de travail en cours ou qui vient de finir (1 à ROUNDS). */
  round: number;
  /** Instant (ms) où la phase en cours a commencé, décalé de la durée des pauses manuelles. */
  phaseStart: number;
  /** Instant de la mise en pause manuelle, ou null si le minuteur tourne. */
  pausedAt: number | null;
  /** Alerte sonore à chaque changement de phase. */
  sound: boolean;
}

export const initialState = (): FocusState => ({ active: false, preset: '25', phase: 'work', round: 1, phaseStart: 0, pausedAt: null, sound: true });

export const phaseMs = (s: Pick<FocusState, 'preset' | 'phase'>): number => {
  const p = PRESETS[s.preset];
  return (s.phase === 'work' ? p.work : s.phase === 'break' ? p.short : p.long) * MIN;
};

/** Temps restant dans la phase en cours (ms, jamais négatif). */
export function remaining(s: FocusState, now: number): number {
  const at = s.pausedAt ?? now;
  return Math.max(0, phaseMs(s) - (at - s.phaseStart));
}

/** Avancement de la phase en cours, de 0 à 1. */
export function progress(s: FocusState, now: number): number {
  return 1 - remaining(s, now) / phaseMs(s);
}

/** La phase qui suit : travail → pause (longue après la dernière séance) → travail. */
export function nextOf(s: Pick<FocusState, 'phase' | 'round'>): { phase: Phase; round: number } {
  if (s.phase === 'work') return { phase: s.round >= ROUNDS ? 'long' : 'break', round: s.round };
  return { phase: 'work', round: s.phase === 'long' ? 1 : s.round + 1 };
}

export interface Settled {
  state: FocusState;
  /** Phases terminées pendant cet avancement, dans l'ordre (de quoi alerter, et compter les séances finies). */
  finished: Phase[];
}

/**
 * Fait avancer le minuteur jusqu'à `now` : chaque phase terminée enchaîne sur la suivante, qui démarre à l'instant exact où la précédente
 * s'est finie. Après une longue absence, on retombe donc au bon endroit du cycle.
 */
export function settle(s: FocusState, now: number): Settled {
  if (!s.active || s.pausedAt !== null) return { state: s, finished: [] };
  let cur = s;
  const finished: Phase[] = [];
  for (let guard = 0; guard < 500 && now - cur.phaseStart >= phaseMs(cur); guard++) {
    const end = cur.phaseStart + phaseMs(cur);
    finished.push(cur.phase);
    cur = { ...cur, ...nextOf(cur), phaseStart: end };
  }
  return { state: cur, finished };
}

/** Lance une séance de travail (la première du cycle). */
export const start = (s: FocusState, now: number, preset: PresetId = s.preset): FocusState => ({ ...s, active: true, preset, phase: 'work', round: 1, phaseStart: now, pausedAt: null });

/** Pause manuelle, ou reprise : le temps passé en pause n'est pas décompté. */
export function togglePause(s: FocusState, now: number): FocusState {
  if (!s.active) return s;
  if (s.pausedAt === null) return { ...s, pausedAt: now };
  return { ...s, phaseStart: s.phaseStart + (now - s.pausedAt), pausedAt: null };
}

/** Passe tout de suite à la phase suivante (finir une pause plus tôt, ou s'arrêter de travailler). */
export function skip(s: FocusState, now: number): FocusState {
  if (!s.active) return s;
  return { ...s, ...nextOf(s), phaseStart: now, pausedAt: null };
}

export const stop = (s: FocusState): FocusState => ({ ...s, active: false, phase: 'work', round: 1, phaseStart: 0, pausedAt: null });

/** « 24:07 », ou « 1:05:00 » au-delà d'une heure. */
export function clock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${two(m)}:${two(sec)}`;
}

export const PHASE_LABEL: Record<Phase, string> = { work: 'Concentration', break: 'Pause', long: 'Longue pause' };

/** Lecture sûre de l'état gardé dans le navigateur (jamais de plantage si le contenu est abîmé). */
export function parseState(raw: string | null): FocusState {
  const base = initialState();
  if (!raw) return base;
  try {
    const v = JSON.parse(raw) as Partial<FocusState>;
    const preset: PresetId = v.preset === '50' ? '50' : '25';
    const phase: Phase = v.phase === 'break' || v.phase === 'long' ? v.phase : 'work';
    const round = Number.isInteger(v.round) && v.round! >= 1 && v.round! <= ROUNDS ? v.round! : 1;
    const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    const phaseStart = num(v.phaseStart);
    const active = v.active === true && phaseStart !== null;
    return { active, preset, phase, round, phaseStart: phaseStart ?? 0, pausedAt: active ? num(v.pausedAt) : null, sound: v.sound !== false };
  } catch {
    return base;
  }
}
