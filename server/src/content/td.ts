import { ficheLabel } from './label.ts';
import type { Chapter, Exercise } from './schema.ts';

/**
 * Les exercices qui comptent dans la maîtrise d'une matière : ceux des TD et des TP du professeur, et eux seuls.
 * Ni les exercices rangés dans les CM ou les annales, ni les exercices en plus (étiquette « entrainement »),
 * ni la « fiche finale » de révision, qui n'est pas un TD.
 */
export function tdExercises(ch: Chapter): Exercise[] {
  if (ch.kind === 'cours' || ficheLabel(ch.part, ch.kind, ch.order, ch.title) === 'Fiche finale') return [];
  return ch.exercises.filter((x) => !x.tags.includes('entrainement'));
}

/** Sur quoi porte l'avancement d'une matière : ses TD, ou les exercices d'examen rangés sous ses fiches « Réviser ». */
export type MasteryBasis = 'td' | 'examens';

/**
 * Les exercices qui font l'avancement d'une matière (`chapters` : tous ses chapitres). Si des fiches « Réviser »
 * listent des exercices d'examen, ce sont eux et eux seuls, chacun compté une fois ; sinon les TD et TP du prof.
 */
export function masteryExercises(chapters: Chapter[]): { basis: MasteryBasis; exercises: Exercise[] } {
  const exam = new Set(chapters.flatMap((c) => c.examExercises));
  if (!exam.size) return { basis: 'td', exercises: chapters.flatMap(tdExercises) };
  return { basis: 'examens', exercises: chapters.flatMap((c) => c.exercises).filter((x) => exam.has(x.id)) };
}
