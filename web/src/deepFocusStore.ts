import { useSyncExternalStore } from 'react';
import { clock, initialState, parseState, PHASE_LABEL, remaining, settle, skip, start, stop, togglePause, type FocusState, type Phase, type PresetId } from './deepFocus';

/**
 * L'état de Deep Focus, partagé par tout l'écran (bouton, panneau, titre de l'onglet) et gardé dans le navigateur : une séance continue
 * quand on change de page, quand on recharge, et se synchronise entre deux onglets ouverts. Voir deepFocus.ts pour le rythme.
 */

const KEY = 'rv_deepfocus_v1';

interface Snap {
  state: FocusState;
  /** L'heure du dernier relevé : c'est ce qui fait avancer l'affichage, une fois par seconde, seulement quand une séance tourne. */
  now: number;
  /** Le panneau de réglage est ouvert. */
  panel: boolean;
}

function read(): FocusState {
  try {
    return parseState(window.localStorage.getItem(KEY));
  } catch {
    return initialState();
  }
}
function persist(state: FocusState): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* stockage indisponible : la séance continue, elle ne survivra juste pas à un rechargement */
  }
}

let snap: Snap = { state: read(), now: Date.now(), panel: false };
const listeners = new Set<() => void>();
const emit = (patch: Partial<Snap>): void => {
  snap = { ...snap, ...patch };
  for (const l of listeners) l();
};
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useDeepFocus = (): Snap => useSyncExternalStore(subscribe, () => snap, () => snap);

// ─── alerte de fin de phase ─────────────────────────────────────────────────

let audio: AudioContext | null = null;
/** Le navigateur n'autorise le son qu'après un geste de l'étudiant : on prépare donc l'audio au clic sur « Lancer ». */
function unlockAudio(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    void audio.resume();
  } catch {
    /* pas de son : l'alerte reste visuelle */
  }
}
/** Deux notes douces : descendantes quand le travail se termine (c'est l'heure de souffler), montantes quand la pause se termine. */
function chime(next: Phase): void {
  if (!audio || audio.state !== 'running') return;
  const notes = next === 'work' ? [660, 880] : [880, 660];
  const t0 = audio.currentTime + 0.02;
  notes.forEach((hz, i) => {
    const osc = audio!.createOscillator();
    const gain = audio!.createGain();
    osc.type = 'sine';
    osc.frequency.value = hz;
    const at = t0 + i * 0.28;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.16, at + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
    osc.connect(gain).connect(audio!.destination);
    osc.start(at);
    osc.stop(at + 0.55);
  });
}

function alertChange(state: FocusState, finished: Phase[]): void {
  if (!finished.length) return;
  if (state.sound) chime(state.phase);
  try {
    navigator.vibrate?.([120, 80, 120]);
  } catch {
    /* pas de vibreur */
  }
}

// ─── actions ────────────────────────────────────────────────────────────────

function apply(fn: (s: FocusState, now: number) => FocusState): void {
  const now = Date.now();
  const state = fn(snap.state, now);
  persist(state);
  emit({ state, now });
}

export function startFocus(preset?: PresetId): void {
  unlockAudio();
  apply((s, now) => start(s, now, preset));
}
export const pauseFocus = (): void => apply(togglePause);
export function skipFocus(): void {
  unlockAudio();
  apply(skip);
}
export const stopFocus = (): void => apply((s) => stop(s));
export const setPreset = (preset: PresetId): void => apply((s) => ({ ...s, preset }));
export const setSound = (sound: boolean): void => {
  if (sound) unlockAudio();
  apply((s) => ({ ...s, sound }));
};
export const openPanel = (open: boolean): void => emit({ panel: open });
export const togglePanel = (): void => emit({ panel: !snap.panel });

/** Une seconde de plus : enchaîne les phases terminées (avec l'alerte) et rafraîchit l'affichage. */
export function tick(): void {
  const now = Date.now();
  const { state, finished } = settle(snap.state, now);
  if (finished.length) {
    persist(state);
    alertChange(state, finished);
  }
  emit({ state, now });
}

/** Un autre onglet a changé la séance : on la suit. */
export function syncFromStorage(raw: string | null): void {
  const state = parseState(raw);
  emit({ state, now: Date.now() });
}
export const STORAGE_KEY = KEY;

// ─── titre de l'onglet ──────────────────────────────────────────────────────

const ICON: Record<Phase, string> = { work: '🎯', break: '☕', long: '🌿' };
const PREFIX = /^(🎯|☕|🌿|⏸) [\d:]+ · /;
/** « 🎯 24:07 · Planning » : le temps reste lisible depuis un autre onglet. Sans séance, le titre d'origine est rendu. */
export function paintTitle(state: FocusState, now: number): void {
  const base = document.title.replace(PREFIX, '');
  document.title = state.active ? `${state.pausedAt !== null ? '⏸' : ICON[state.phase]} ${clock(remaining(state, now))} · ${base}` : base;
}

/** Ce que lit un lecteur d'écran à chaque changement de phase. */
export function phaseSentence(state: FocusState): string {
  if (!state.active) return '';
  return state.phase === 'work' ? `Concentration, séance ${state.round} sur 4.` : `${PHASE_LABEL[state.phase]}.`;
}
