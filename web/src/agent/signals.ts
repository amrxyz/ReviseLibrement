/**
 * Ce que les pages disent à l'agent de ce que fait l'étudiant (il avance dans un guide, répond à une question, termine un exercice), et la
 * lumière qui fait le tour de l'écran. De simples événements de la fenêtre : une page n'a pas besoin de connaître l'agent pour le prévenir.
 */

export type Signal =
  | { type: 'step'; exerciseId: string; q: number; s: number }
  | { type: 'stepEnd' }
  | { type: 'guideDone'; exerciseId: string; subjectId: string }
  | { type: 'answer'; chapterId: string; correct: boolean }
  | { type: 'exerciseDone'; exerciseId: string; subjectId: string; grade: number; revision?: boolean };

export const emit = (s: Signal): void => {
  window.dispatchEvent(new CustomEvent<Signal>('agent:signal', { detail: s }));
};

export function onSignal(fn: (s: Signal) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<Signal>).detail);
  window.addEventListener('agent:signal', h);
  return () => window.removeEventListener('agent:signal', h);
}

/** Les teintes de la lumière : un conseil, une mise en garde, un bravo, ou l'agent qui agit dans l'application. */
export type EdgeTone = 'advice' | 'warn' | 'good' | 'act';

export const edge = (tone: EdgeTone): void => {
  window.dispatchEvent(new CustomEvent<EdgeTone>('agent:edge', { detail: tone }));
};
