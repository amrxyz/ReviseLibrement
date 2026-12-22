/**
 * Garde-fou de l'assistante en mode indice : la solution n'est pas dans la consigne, donc tout chiffre que le modèle écrit
 * sans qu'il figure dans l'énoncé, les extraits ou la question de l'étudiant, il l'a calculé lui-même, et un petit modèle se trompe
 * souvent sur un calcul (ou livre le résultat que l'étudiant devait chercher). La phrase est alors retirée et la réponse s'arrête.
 * Sans DOM : testable seul.
 */

/** Les nombres significatifs d'un texte : décimaux, ou d'au moins deux chiffres (« étape 2 » ne compte pas). */
export function numbersOf(text: string): string[] {
  const t = text.replace(/(\d)[\s\u202f\u00a0](\d{3})(?!\d)/g, '$1$2');
  return [...new Set((t.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(',', '.')).filter((n) => n.includes('.') || n.length >= 2))];
}

export interface Guard {
  allows(sentence: string): boolean;
  /** Dit à la place de la réponse quand la toute première phrase est retirée. */
  fallback: string;
}

/** Autorise toute phrase dont les nombres figurent déjà dans le contexte donné au modèle. */
export function noNewNumbers(context: string): Guard {
  const known = new Set(numbersOf(context));
  return {
    allows: (sentence) => numbersOf(sentence).every((n) => known.has(n)),
    fallback: "Commence par relire l'énoncé : repère les données et la notion du cours dont tu as besoin, puis dis-moi ce que tu essaies, et on avance ensemble."
  };
}
