/**
 * Regroupements de matières pour le calculateur de moyenne. Vide par défaut : chaque matière pèse son coefficient.
 * Pour grouper (« pôle scientifique », « langues »…), ajoute des entrées à UES_S1 ; voir gradeCalc.ts.
 *
 * Fichier sans dépendance.
 */

/** Ce que le calculateur sait afficher d'une matière : celles du site, ou une matière de la fiche que le site n'enseigne pas. */
export interface CalcSubject {
  id: string;
  name: string;
  short: string;
  code: string;
  color: string;
  coef: number;
  threshold: number | null;
  control: 'ET' | 'CC' | 'CCI';
}

export interface UeDef {
  id: string;
  /** « UE1 » : le nom que porte l'UE dans la fiche. */
  code: string;
  name: string;
  /** Poids de l'UE dans la moyenne générale (coefficient de la fiche = crédits ECTS). */
  coef: number;
  /** Les matières du site de cette UE, dans l'ordre de la fiche. */
  subjects: readonly string[];
  /** Les matières de la fiche qui n'ont pas de cours sur le site : elles comptent dans la moyenne, on y saisit seulement la note. */
  extras: readonly CalcSubject[];
}

export const UES_S1: readonly UeDef[] = [];

/** Le poids de chaque UE, tel que le lit le calcul de la moyenne générale. */
export const ueWeights = (ues: readonly UeDef[]): Record<string, number> => Object.fromEntries(ues.map((u) => [u.id, u.coef]));

/** L'UE d'une matière (du site ou de la fiche), ou `undefined` si la maquette ne la connaît pas. */
export function ueOf(ues: readonly UeDef[], subjectId: string): UeDef | undefined {
  return ues.find((u) => u.subjects.includes(subjectId) || u.extras.some((e) => e.id === subjectId));
}
