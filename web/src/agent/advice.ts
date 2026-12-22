import type { Action } from './intents.ts';

/**
 * Les conseils que l'agent propose de lui-même : quand, et avec quels mots. Chaque conseil a une raison précise (l'étudiant bloque, enchaîne les
 * erreurs, arrive sur une fiche pour la première fois, a un examen proche, vient de finir un exercice), un seul est montré à la fois et jamais
 * plus d'un toutes les 20 minutes, et l'étudiant peut tous les couper. Sans DOM : testable seul.
 */

/** Ce que les conseils lisent du plan de révision (une partie de `Plan`, voir api.ts). */
export interface PlanLike {
  subjects: { subjectId: string; exam: { daysLeft: number | null }; weakest: { chapterId: string; title: string } | null }[];
}

const storage = (): Storage | null => (globalThis as { localStorage?: Storage }).localStorage ?? null;

export type Tone = 'advice' | 'warn' | 'good';

/** Ce que fait « Oui » : poser une question à l'agent (avec l'étape en cours, le cas échéant) ou exécuter des actions de l'application. */
export type Act = { type: 'ask'; text: string; focus?: { q: number; s: number } } | { type: 'run'; actions: Action[] };

export interface Advice {
  id: string;
  tone: Tone;
  text: string;
  yes: string;
  act: Act;
  /** Délai avant de pouvoir reproposer le même conseil (ms). */
  gap: number;
}

export interface AdviceMemory {
  enabled: boolean;
  /** Quand le dernier conseil a été montré. */
  last: number;
  shown: Record<string, number>;
  /** Les fiches déjà vues : on ne propose la leçon guidée que la première fois. */
  seen: string[];
}

export const MIN_GAP = 20 * 60_000;
export const STUCK_MS = 3 * 60_000;
export const WRONG_STREAK = 3;
const MIN = 60_000;
const HOUR = 60 * MIN;

export const emptyMemory = (): AdviceMemory => ({ enabled: true, last: 0, shown: {}, seen: [] });

/** Peut-on montrer ce conseil maintenant ? Coupés, trop tôt après le dernier, ou déjà montré récemment : non. */
export function canShow(m: AdviceMemory, a: Pick<Advice, 'id' | 'gap'>, now: number): boolean {
  if (!m.enabled || now - m.last < MIN_GAP) return false;
  const t = m.shown[a.id];
  return t === undefined || now - t >= a.gap;
}

export function remember(m: AdviceMemory, id: string, now: number): AdviceMemory {
  return { ...m, last: now, shown: { ...m.shown, [id]: now } };
}

export function markSeen(m: AdviceMemory, chapterId: string): AdviceMemory {
  return m.seen.includes(chapterId) ? m : { ...m, seen: [...m.seen, chapterId].slice(-300) };
}

const KEY = 'revise.advice';

export function loadMemory(): AdviceMemory {
  try {
    const raw = JSON.parse(storage()?.getItem(KEY) ?? 'null') as Partial<AdviceMemory> | null;
    if (!raw || typeof raw !== 'object') return emptyMemory();
    return {
      enabled: raw.enabled !== false,
      last: typeof raw.last === 'number' ? raw.last : 0,
      shown: raw.shown && typeof raw.shown === 'object' ? raw.shown : {},
      seen: Array.isArray(raw.seen) ? raw.seen.filter((x): x is string => typeof x === 'string') : []
    };
  } catch {
    return emptyMemory();
  }
}

/** Le réglage « conseils de l'agent » (page Réglages) : lu et écrit ici, et l'agent en est prévenu. */
export const adviceEnabled = (): boolean => loadMemory().enabled;
export function setAdviceEnabled(on: boolean): void {
  saveMemory({ ...loadMemory(), enabled: on });
  (globalThis as { dispatchEvent?: (e: Event) => boolean }).dispatchEvent?.(new Event('agent:advice-setting'));
}

export function saveMemory(m: AdviceMemory): void {
  try {
    storage()?.setItem(KEY, JSON.stringify(m));
  } catch {
    /* sans stockage, les conseils valent pour cette visite seulement */
  }
}

/* ───────────── les conseils ───────────── */

/** Bloqué sur une étape du guide depuis un moment. */
export const stuckAdvice = (exerciseId: string, focus: { q: number; s: number }): Advice => ({
  id: `stuck:${exerciseId}`,
  tone: 'advice',
  text: 'Tu bloques sur cette étape ? Je peux t’aider sans te donner la réponse.',
  yes: 'Aide-moi',
  act: { type: 'ask', text: 'Explique-moi cette étape', focus },
  gap: 30 * MIN
});

/** Plusieurs erreurs de suite sur le même chapitre : on propose de le reprendre pas à pas. */
export const wrongStreakAdvice = (chapterId: string): Advice => ({
  id: `wrong:${chapterId}`,
  tone: 'advice',
  text: 'Trois erreurs de suite sur ce chapitre. Je te le reprends pas à pas ?',
  yes: 'Oui, reprends-le',
  act: { type: 'run', actions: [{ type: 'navigate', to: `/chapitres/${chapterId}` }, { type: 'startLesson' }] },
  gap: 30 * MIN
});

/** Première visite d'une fiche. */
export const firstChapterAdvice = (chapterId: string): Advice => ({
  id: `chapter:${chapterId}`,
  tone: 'advice',
  text: 'Première fois sur cette fiche. Je te la fais pas à pas, avec des questions pour vérifier ?',
  yes: 'Oui, on y va',
  act: { type: 'run', actions: [{ type: 'startLesson' }] },
  gap: 365 * 24 * HOUR
});

/** Un exercice (ou son guide) vient d'être terminé. */
export const doneAdvice = (exerciseId: string, subjectId: string, revision = false): Advice => ({
  id: `done:${exerciseId}`,
  tone: 'good',
  text: `Bien joué, exercice terminé. Tu enchaînes avec ${revision ? 'un autre exercice d’examen' : 'la suite du TD'} ?`,
  yes: 'Voir la suite',
  act: { type: 'run', actions: [{ type: 'navigate', to: `/matieres/${subjectId}/${revision ? 'reviser' : 'td'}` }] },
  gap: 10 * MIN
});

/** L'examen le plus proche (dans la semaine) d'une matière qui a un point faible connu. */
export function examAdvice(plan: PlanLike | undefined, nameOf: (subjectId: string) => string): Advice | null {
  const due = (plan?.subjects ?? [])
    .filter((s) => s.exam.daysLeft !== null && s.exam.daysLeft >= 0 && s.exam.daysLeft <= 7 && s.weakest)
    .sort((a, b) => a.exam.daysLeft! - b.exam.daysLeft!)[0];
  if (!due?.weakest) return null;
  const d = due.exam.daysLeft!;
  const when = d === 0 ? 'aujourd’hui' : d === 1 ? 'demain' : `dans ${d} jours`;
  return {
    id: `exam:${due.subjectId}`,
    tone: 'warn',
    text: `${nameOf(due.subjectId)} : examen ${when}. Ton point le plus faible : « ${due.weakest.title} ». On le révise ?`,
    yes: 'On le révise',
    act: { type: 'run', actions: [{ type: 'navigate', to: `/chapitres/${due.weakest.chapterId}` }, { type: 'startLesson' }] },
    gap: 12 * HOUR
  };
}

/** Compte des erreurs de suite par chapitre : une bonne réponse remet à zéro. */
export function streak(counts: Record<string, number>, chapterId: string, correct: boolean): Record<string, number> {
  return { ...counts, [chapterId]: correct ? 0 : (counts[chapterId] ?? 0) + 1 };
}
