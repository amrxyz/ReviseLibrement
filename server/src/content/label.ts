/**
 * Code court d'une fiche, pris dans son regroupement, puis dans son titre :
 * « CM2 — Conditions d'optimalité » → « CM2 », « TP02 » → « TP02 »,
 * part « TD » + titre « TD1 — Adaptateur… » → « TD1 ».
 * Un TD ou un TP sans numéro lisible garde un code nu (« TD », « TP ») : son rang dans la matière
 * n'est pas son numéro de séance (le TD1 d'une matière peut être son 5e chapitre).
 * Sert à étiqueter les fiches de cours, de TD et de TP partout de la même façon
 * (page de matière, espace Fiches, packs de contexte).
 */
const CODE = /^(CM|TD|TP|DM|SE)\s*([0-9]+)/i;

export function ficheLabel(part: string, kind: 'cours' | 'td' | 'tp', order: number, title = ''): string {
  const m = CODE.exec(part.trim()) ?? CODE.exec(title.trim());
  if (m) return `${m[1]!.toUpperCase()}${m[2]}`;
  // Fiche de synthèse des annales (« Annales — Exos types ») : ce n'est pas un CM numéroté.
  if (/^annales\b/i.test(part.trim())) return 'Annales';
  // Chapitres de l'onglet « Réviser » (méthode simple par notion, exercices tombés, vidéos, fiche PDF) : hors CM.
  if (/^r[ée]viser\b/i.test(part.trim())) return 'Réviser';
  // Fiche de révision finale d'une matière (formules à reconstruire, QCM) : pas un TD numéroté.
  if (/^fiche finale\b/i.test(part.trim())) return 'Fiche finale';
  // Fiches de révision par pattern (diagrammes de référence) : elles forment une seule carte, hors numérotation des CM.
  if (/^fiches de r[ée]vision\b/i.test(part.trim())) return 'Fiches';
  if (kind === 'cours') return `C${order}`;
  return kind === 'td' ? 'TD' : 'TP';
}
