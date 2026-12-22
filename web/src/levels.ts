/** Niveaux (classes, années, promotions) : ceux des matières présentes, dans leur ordre d'affichage. */
const NOMS: Record<string, string> = { '6e': 'Sixième', '5e': 'Cinquième', '4e': 'Quatrième', '3e': 'Troisième', '2de': 'Seconde', '1re': 'Première', Tle: 'Terminale' };

export function niveaux(subjects: { level: string }[]): [string, string][] {
  return [...new Set(subjects.map((s) => s.level))].map((id) => [id, NOMS[id] ?? id]);
}
