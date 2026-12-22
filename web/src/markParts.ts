/** Découpe un texte en morceaux « trouvé / pas trouvé » pour les mots cherchés, sans tenir compte des accents ni de la casse. */
export function markParts(text: string, query: string): { text: string; hit: boolean }[] {
  const fold = (ch: string): string => ch.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const terms = fold(query).split(/[^\p{L}\p{N}']+/u).filter((t) => t.length >= 2);
  if (!terms.length) return [{ text, hit: false }];
  let folded = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) for (const f of fold(text[i]!)) { folded += f; at.push(i); }
  const flags = new Array<boolean>(text.length).fill(false);
  for (const t of terms) {
    for (let p = folded.indexOf(t); p >= 0; p = folded.indexOf(t, p + 1)) for (let k = p; k < p + t.length; k++) flags[at[k]!] = true;
  }
  const out: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === flags[i]) last.text += text[i];
    else out.push({ text: text[i]!, hit: flags[i]! });
  }
  return out;
}
