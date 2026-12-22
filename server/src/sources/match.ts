/** Comparaison citation / texte de page : pur calcul, sans pdf.js (utilisable aussi sur Cloudflare). */

/**
 * La citation figure-t-elle dans le texte de la page ? Les deux côtés sont normalisés. L'extraction des PDF
 * exportés de PowerPoint coupe parfois les mots (« IPv 4 », « R 1 ( config ) »), donc à défaut d'une
 * correspondance exacte on compare aussi sans aucun espace (ni ligature) : les autres lettres restent dans le même ordre.
 */
export function quoteFound(normalizedHay: string, quote: string): boolean {
  const needle = normalizeForMatch(quote);
  if (normalizedHay.includes(needle)) return true;
  // Sans espaces, et sans les groupes « ff », « fi », « fl » : certaines polices LaTeX perdent leurs ligatures
  // à l'extraction (« vérication » pour « vérification »).
  const tight = (s: string) => s.replace(/ /g, '').replace(/ffi|ffl|ff|fi|fl/g, '');
  return tight(normalizedHay).includes(tight(needle));
}

/** Normalisation pour comparer une citation et un texte de page (casse, accents, ponctuation, espaces). */
export function normalizeForMatch(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    // Accents détachés des PDF LaTeX (« ˆ etre », « ˜ n ») : ce sont des « lettres modificatives », à retirer aussi.
    .replace(/[ʰ-˿]/g, '')
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
