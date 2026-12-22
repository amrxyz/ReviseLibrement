/**
 * Correction des tâches interactives (QCM, code à trous, puzzle, associations). Fonctions pures, sans React :
 * elles sont testées par server/test/tasks.test.ts. Chaque correction rend un score entre 0 et 1 (crédit partiel).
 */
/* Formes minimales des tâches (voir `Task` dans api.ts, qui leur est structurellement identique) :
   ce fichier n'importe rien, pour que le serveur de tests puisse le charger tel quel. */
export interface ChoiceTask { type: 'choice'; choices: string[]; answers: number[] }
export interface FillTask { type: 'fill'; language?: string; blanks: { answers: string[]; options?: string[] }[] }
export interface OrderTask { type: 'order'; items: string[] }
export interface MatchTask { type: 'match'; pairs: { left: string; right: string }[] }
export type Task = ChoiceTask | FillTask | OrderTask | MatchTask;

export type TaskAnswer = number[] | string[] | (string | null)[];

/** Mélange reproductible (même graine = même ordre) : l'énoncé ne bouge pas à chaque affichage. */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const rnd = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Ordre d'affichage des choix d'un QCM : les indices d'origine, mélangés de façon stable (même graine = même ordre).
 * Le contenu écrit presque toujours la bonne réponse en premier : sans ce mélange, elle serait toujours en tête.
 * Un choix qui renvoie aux autres (« aucune de ces réponses », « toutes ces réponses », « ci-dessus ») reste à la fin.
 */
export function choiceOrder(choices: readonly string[], seed: string): number[] {
  const last = (c: string) => /ci-dessus|précédentes|aucune de ces|toutes ces/i.test(c);
  const idx = choices.map((_, i) => i);
  return [...seededShuffle(idx.filter((i) => !last(choices[i]!)), `${seed}#choix`), ...idx.filter((i) => last(choices[i]!))];
}

/** Un ordre mélangé qui n'est jamais déjà la bonne réponse (sinon le puzzle serait offert). */
export function shuffledOrder(items: readonly string[], seed: string): string[] {
  for (let n = 0; n < 20; n++) {
    const s = seededShuffle(items, `${seed}#${n}`);
    if (s.some((x, i) => x !== items[i])) return s;
  }
  return [...items].reverse();
}

/** Compare du code : les espaces ne comptent pas (`new  Logger ( )` = `new Logger()`), la casse oui. */
export const normalizeCode = (s: string): string => s.replace(/\s+/g, '');

export function gradeChoice(task: ChoiceTask, picked: number[]): number {
  const right = new Set(task.answers);
  const hits = picked.filter((p) => right.has(p)).length;
  const wrong = picked.filter((p) => !right.has(p)).length;
  return Math.max(0, (hits - wrong) / right.size);
}

/**
 * Un trou est-il juste ? L'apostrophe typographique des téléphones (’) vaut l'apostrophe droite.
 * Du code garde sa casse ; une phrase ordinaire (`language: phrase`) accepte la majuscule.
 */
export function blankOk(language: string | undefined, answers: readonly string[], value: string): boolean {
  const norm = (s: string) => {
    const t = normalizeCode(s.replace(/[’‘]/g, "'"));
    return language === 'phrase' ? t.toLowerCase() : t;
  };
  return answers.some((a) => norm(a) === norm(value));
}

export function gradeFill(task: FillTask, values: string[]): number {
  const ok = task.blanks.filter((b, i) => blankOk(task.language, b.answers, values[i] ?? '')).length;
  return ok / task.blanks.length;
}

/** Chaque ligne à la bonne place vaut 1/n. */
export function gradeOrder(task: OrderTask, order: string[]): number {
  return task.items.filter((it, i) => order[i] === it).length / task.items.length;
}

/** `picked[i]` = la réponse de droite choisie pour la paire i. */
export function gradeMatch(task: MatchTask, picked: (string | null)[]): number {
  return task.pairs.filter((p, i) => picked[i] === p.right).length / task.pairs.length;
}

export function gradeTask(task: Task, answer: TaskAnswer): number {
  switch (task.type) {
    case 'choice': return gradeChoice(task, answer as number[]);
    case 'fill': return gradeFill(task, answer as string[]);
    case 'order': return gradeOrder(task, answer as string[]);
    case 'match': return gradeMatch(task, answer as (string | null)[]);
  }
}

/** Score de plusieurs tâches : moyenne simple (chacune pèse autant). */
export const meanScore = (scores: number[]): number => (scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0);
