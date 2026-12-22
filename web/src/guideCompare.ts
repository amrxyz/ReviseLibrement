/**
 * Comparer ce que l'étudiant tape au point de contrôle d'une étape du guide. La comparaison est mécanique : on compare des nombres, jamais
 * du texte. Les écritures usuelles sont reconnues (virgule ou point, espaces des milliers, zéros inutiles, fraction ou décimal, exposants).
 */

interface Num {
  /** Valeur écrite sans zéro inutile, ou « a/b » pour une fraction. */
  key: string;
  /** Valeur décimale (une fraction y est ramenée), arrondie : sert à rapprocher « 1/2 » et « 0,5 ». */
  dec: string;
  neg: boolean;
}

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹';

const plain = (n: string): string => {
  const d = n.replace(',', '.');
  return d.includes('.') ? d.replace(/0+$/, '').replace(/\.$/, '') : d.replace(/^0+(?=\d)/, '');
};
const round = (x: number): string => String(Math.round(x * 1e6) / 1e6);

/** Le texte débarrassé du LaTeX qui gêne la lecture des nombres (fractions, espaces fines, exposants, signes). */
function flatten(text: string): string {
  return text
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => `^${SUPERSCRIPT.indexOf(c)}`)
    .replace(/[−–]/g, '-')
    .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2')
    .replace(/\\[dt]?frac\s*(\d)(\d)/g, '$1/$2')
    .replace(/\\[,;:! ]|~/g, '')
    .replace(/[  ]/g, ' ')
    // « 2 000 000 » et « 2\,000\,000 » : des milliers, pas trois nombres.
    .replace(/(\d)[ ](?=\d{3}(?!\d))/g, '$1')
    .replace(/[{}$\\]/g, '');
}

/** Les nombres d'un texte, avec leur signe (un « - » collé au chiffre après un opérateur ou au début, pas une soustraction). */
function parse(text: string): Num[] {
  const flat = flatten(text);
  const out: Num[] = [];
  const re = /(-?)(\d+(?:[.,]\d+)?)(?:\/(\d+(?:[.,]\d+)?))?/g;
  for (let m = re.exec(flat); m; m = re.exec(flat)) {
    let neg = m[1] === '-';
    if (neg) {
      const before = flat.slice(0, m.index).trimEnd().slice(-1);
      if (before && /[\p{L}\d)\]]/u.test(before)) neg = false;
    }
    const a = plain(m[2]!);
    const b = m[3] ? plain(m[3]) : null;
    const value = b && Number(b) !== 0 ? Number(a) / Number(b) : Number(a);
    out.push({ key: b ? `${a}/${b}` : a, dec: round(value), neg });
  }
  return out;
}

/** Les nombres d'un texte (les fractions LaTeX deviennent « a/b »). */
export function numbers(text: string): string[] {
  return [...new Set(parse(text).map((n) => n.key))];
}

/** Le résultat de chaque calcul : ce qui suit le dernier « = » ou « ≈ » de chaque morceau (« 8000×8 = 64 » : 64). Sans « = », tous les nombres du morceau. */
function finals(check: string): Num[] {
  return check.split(/;| et | donc | soit |\.\s/).flatMap((clause) => {
    const ends = [clause.lastIndexOf('=') + 1, clause.lastIndexOf('≈') + 1, ...['\\approx', '\\simeq'].map((w) => (clause.lastIndexOf(w) >= 0 ? clause.lastIndexOf(w) + w.length : 0))];
    return parse(clause.slice(Math.max(...ends)));
  });
}

/** Cette réponse contient-elle ce nombre ? Un nombre négatif attendu doit être écrit négatif ; « 1/2 » et « 0,5 » se valent. */
function has(answer: Num[], want: Num): boolean {
  return answer.some((a) => (a.key === want.key || a.dec === want.dec) && (!want.neg || a.neg));
}

/** `ok` : le point de contrôle est retrouvé (tous ses nombres, ou le résultat de chacun de ses calculs) ; `no` : il en manque ; `unknown` : le point de contrôle n'a pas de nombre. */
export function compareResult(answer: string, check: string): 'ok' | 'no' | 'unknown' {
  const want = parse(check);
  if (!want.length) return 'unknown';
  const have = parse(answer);
  if (want.every((n) => has(have, n))) return 'ok';
  const last = finals(check);
  return last.length && last.every((n) => has(have, n)) ? 'ok' : 'no';
}
