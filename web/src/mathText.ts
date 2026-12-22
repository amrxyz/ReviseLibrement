/**
 * Les « formules à trous » (tâches `fill`) sont écrites en texte brut dans les fiches :
 *
 *     1/2 x^T H x = 1/2 ( 0 x1^2 + 2 (−1/8) x1 x2 + 1/8 x2^2 ) = − {{2}} x1 x2 + {{3}} x2^2
 *
 * Affichées telles quelles, elles ressemblent à du code. Ici on les remet en forme : chaque ligne
 * qui est une formule devient du LaTeX (vraies fractions, exposants, indices, ‖·‖, √…), chaque ligne de
 * phrase reste du texte, et les commandes réseau / le code gardent leur affichage monospace.
 *
 * Un trou {{n}} devient, dans la formule, un emplacement réservé (classe `fh fh-n`) : le composant y
 * pose son champ de réponse. Une formule déjà écrite en LaTeX (`language: math`) passe par la même voie.
 */

/** Une ligne prête à afficher : du texte (les nombres sont les indices de trou) ou des morceaux de LaTeX. */
export type FormulaLine =
  | { kind: 'prose'; parts: (string | number)[] }
  | { kind: 'math'; chunks: string[] };

const HOLE = /\{\{(\d+)\}\}/g;

/** Emplacement d'un trou dans une formule : une boîte vide, aussi large que la réponse la plus longue. */
const slot = (i: number, width: number) => `\\htmlClass{fh fh-${i}}{\\phantom{${'0'.repeat(width)}}}`;

/** Ce qui n'est pas une formule : commandes d'un routeur, adresses IP, conflits Git, code, mise en page à colonnes. */
export function isCodeLike(code: string): boolean {
  return code.split('\n').some((l) =>
    /#|\(config|\d+\.\d+\.\d+\.\d+|^<{3,}|^>{3,}|^={3,}|\/\/|\s!\s|=>|;\s*$/.test(l) ||
    // une ligne qui commence par des espaces prolonge la précédente (matrices ASCII, schémas) : la mise en page prime
    /^\s+\S/.test(l) ||
    /^(git|R\d|S\d|Router|Switch|PC)\b/.test(l.trim())
  );
}

/** Formule saisie en texte brut → lignes affichables. */
export function formulaLines(code: string, width: (hole: number) => number): FormulaLine[] {
  return code.replace(/\n$/, '').split('\n').map((line) => lineOf(line, width));
}

/** Formule déjà écrite en LaTeX (`language: math`) : seuls les trous sont remplacés. */
export function mathSourceLines(code: string, width: (hole: number) => number): FormulaLine[] {
  return code.replace(/\n$/, '').split('\n').map((line) => ({
    kind: 'math' as const,
    chunks: [line.replace(HOLE, (_, n: string) => slot(Number(n) - 1, width(Number(n) - 1)))]
  }));
}

// ─── ligne : texte ou formule ────────────────────────────────────────────────

const FUNCTIONS = new Set(['sum', 'exp', 'sin', 'cos', 'tan', 'ln', 'log', 'det', 'tr', 'max', 'min', 'sup', 'inf', 'mod', 'grad', 'arg', 'lim', 'cov', 'var']);
const GREEK = new Set(['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'lambda', 'mu', 'nu', 'pi', 'rho', 'sigma', 'tau', 'phi', 'omega', 'theta', 'eta', 'kappa']);
const FR_SMALL = new Set(['de', 'du', 'en', 'et', 'la', 'le', 'un', 'ou', 'si', 'on', 'au', 'se', 'ce', 'ne', 'ni', 'sa', 'ma', 'ta', 'à']);
const LETTER = 'A-Za-z\\u00C0-\\u024F\\u0370-\\u03FF';

function lineOf(line: string, width: (hole: number) => number): FormulaLine {
  const plain = line.replace(HOLE, ' ');
  const words = (plain.match(new RegExp(`(?<![${LETTER}])[a-z\\u00E0-\\u00FF][${LETTER}']{2,}`, 'g')) ?? [])
    .filter((w) => !FUNCTIONS.has(w) && !GREEK.has(w));
  if (words.length >= 3) return { kind: 'prose', parts: proseParts(line) };
  // Les colonnes alignées avec des espaces deviennent des morceaux séparés : ils passent à la ligne sur un écran étroit.
  const pieces = line.trim().split(/\s{2,}/).filter(Boolean);
  // …mais jamais au milieu d'une égalité ou d'un couple : un morceau qui finit (ou commence) par un opérateur reste collé au voisin
  const merged: string[] = [];
  for (const p of pieces) {
    const prev = merged[merged.length - 1];
    const open = prev === undefined ? 0 : (prev.match(/\(/g) ?? []).length - (prev.match(/\)/g) ?? []).length;
    if (prev !== undefined && (open > 0 || /[→⇔⇒=≈≥≤≠<>⊕∈+\-−×:,(]$/.test(prev) || /^[→⇔⇒=≈≥≤≠<>⊕∈+\-−×,)]/.test(p))) merged[merged.length - 1] = `${prev} ${p}`;
    else merged.push(p);
  }
  return { kind: 'math', chunks: merged.map((c) => toTex(c, width)) };
}

function proseParts(line: string): (string | number)[] {
  const parts: (string | number)[] = [];
  let last = 0;
  for (const m of line.trim().matchAll(HOLE)) {
    const text = line.trim().slice(last, m.index);
    if (text) parts.push(text);
    parts.push(Number(m[1]) - 1);
    last = m.index! + m[0].length;
  }
  const rest = line.trim().slice(last);
  if (rest) parts.push(rest);
  return parts;
}

// ─── texte brut → LaTeX ──────────────────────────────────────────────────────

type Tok =
  | { t: 'num' | 'word' | 'op' | 'sup' | 'sub' | 'hole'; v: string; sp: boolean }
  | { t: 'id'; v: string; sp: boolean; bar: boolean };

const SUP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
const SUB: Record<string, string> = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', '₋': '-' };

function tokenize(src: string): Tok[] {
  const re = new RegExp([
    '(?<hole>\\{\\{\\d+\\}\\})',
    `(?<word>[${LETTER}]+['’][${LETTER}]{3,})`,
    `(?<id>[${LETTER}]+)(?<bar>\\u0304)?`,
    '(?<num>\\d{1,3}(?: \\d{3})+(?:,\\d+)?(?!\\d)|\\d+(?:[.,]\\d+)?)',
    '(?<sup>[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+)',
    '(?<sub>[₀₁₂₃₄₅₆₇₈₉₋]+)',
    '(?<op>\\|\\||[<>]=|[\\s\\S])'
  ].join('|'), 'gu');
  const toks: Tok[] = [];
  let sp = false;
  for (const m of src.matchAll(re)) {
    const g = m.groups!;
    if (g.op !== undefined && /^\s$/.test(g.op)) { sp = true; continue; }
    if (g.hole !== undefined) toks.push({ t: 'hole', v: /\d+/.exec(g.hole)![0], sp });
    else if (g.word !== undefined) toks.push({ t: 'word', v: g.word, sp });
    else if (g.id !== undefined) toks.push({ t: 'id', v: g.id, sp, bar: g.bar !== undefined });
    else if (g.num !== undefined) toks.push({ t: 'num', v: g.num, sp });
    else if (g.sup !== undefined) toks.push({ t: 'sup', v: [...g.sup].map((c) => SUP[c]).join(''), sp });
    else if (g.sub !== undefined) toks.push({ t: 'sub', v: [...g.sub].map((c) => SUB[c]).join(''), sp });
    else toks.push({ t: 'op', v: g.op!, sp });
    sp = false;
  }
  return toks;
}

/** Un morceau de la séquence : un opérande (atome) ou un opérateur ; `inner` = contenu d'une parenthèse nue. */
interface Item { atom: boolean; tex: string; inner?: string; ident?: boolean; op?: string; text?: string }

const OPS: Record<string, string> = {
  '×': '\\times', '≈': '\\approx', '≥': '\\geq', '≤': '\\leq', '≠': '\\neq', '⇔': '\\Leftrightarrow', '⇒': '\\Rightarrow',
  '→': '\\to', '←': '\\leftarrow', '⊕': '\\oplus', '∈': '\\in', '¬': '\\neg', '…': '\\ldots', '%': '\\%', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil',
  '‖': '\\|', '||': '\\|', '−': '-', '–': '{-}', '—': '{-}', ';': ';\\,', '&': '\\&', '#': '\\#', '$': '\\$', '~': '\\sim', '\\': '\\backslash',
  '«': '\\text{``}', '»': "\\text{''}", 'µ': '\\mu', '°': '^\\circ', '<=': '\\leq', '>=': '\\geq', '{': '\\{', '}': '\\}', '_': '\\_',
  '·': '\\cdot', '∞': '\\infty', '≡': '\\equiv', '∑': '\\sum', '∏': '\\prod'
};
const FRACTIONS: Record<string, string> = { '½': '\\tfrac{1}{2}', '¼': '\\tfrac{1}{4}', '¾': '\\tfrac{3}{4}' };

function wordTex(w: string): string {
  if (w === 'sum') return '\\sum';
  if (FUNCTIONS.has(w)) return w === 'grad' ? '\\nabla' : `\\operatorname{${w}}`;
  if (GREEK.has(w)) return `\\${w === 'phi' ? 'varphi' : w}`;
  const m = new RegExp(`^([${LETTER}])(min|max|opt)$`).exec(w);
  if (m) return `${m[1]}_{\\${m[2] === 'opt' ? 'text{opt}' : m[2]}}`;
  if (w === 'sum') return '\\sum';
  if (w.length === 1) return w;
  if (/^[A-Z]{2,}$/.test(w)) return `\\text{${w}}`;
  if (w.length === 2 && !FR_SMALL.has(w) && w[0] !== w[1] && /^[a-zA-Z]{2}$/.test(w)) return w.split('').join(' ');
  return `\\text{${w}}`;
}

function toTex(src: string, width: (hole: number) => number): string {
  const toks = tokenize(src);
  // Parenthèses mal appariées (un morceau coupé au milieu d'une matrice, par exemple) : on les garde telles quelles.
  let depth = 0; let balanced = true;
  for (const k of toks) if (k.t === 'op') { if (k.v === '(') depth++; else if (k.v === ')' && --depth < 0) balanced = false; }
  if (depth !== 0) balanced = false;
  const normsPaired = toks.filter((k) => k.t === 'op' && k.v === '||').length % 2 === 0;
  let langles = 0;
  let pos = 0;

  const operand = (): Item | null => {
    const k = toks[pos];
    if (!k) return null;
    if (k.t === 'num') { pos++; return { atom: true, tex: numTex(k.v) }; }
    if (k.t === 'hole') { pos++; return { atom: true, tex: slot(Number(k.v) - 1, width(Number(k.v) - 1)) }; }
    if (k.t === 'id' || k.t === 'word') { pos++; return identItem(k); }
    if (k.t === 'op' && k.v === '(' && balanced) return group();
    if (k.t === 'op' && k.v === '√') { pos++; const o = operand(); return o ? { atom: true, tex: `\\sqrt{${o.inner ?? o.tex}}` } : { atom: false, tex: '\\sqrt{}' }; }
    return null;
  };

  const identItem = (k: Tok): Item => {
    let tex = k.t === 'word' ? `\\text{${k.v}}` : wordTex(k.v);
    if (k.t === 'id' && k.bar) tex = `\\bar{${tex}}`;
    const d = toks[pos];
    // x1, g0, u2… : les chiffres collés à une lettre sont un indice
    if (k.t === 'id' && d && d.t === 'num' && !d.sp && /^\d+$/.test(d.v) && k.v.length <= 5) { tex = `${tex}_{${d.v}}`; pos++; }
    const isText = tex.startsWith('\\text{') && tex.endsWith('}') && !tex.slice(6, -1).includes('{');
    return { atom: true, tex, ident: true, ...(isText ? { text: tex.slice(6, -1) } : {}) };
  };

  const group = (): Item => {
    pos++; // (
    const inner = sequence(')');
    return { atom: true, tex: `\\left(${inner}\\right)`, inner };
  };

  const sequence = (close: string | null): string => {
    const items: Item[] = [];
    const last = () => items[items.length - 1];
    while (pos < toks.length) {
      const k = toks[pos]!;
      if (k.t === 'op' && k.v === ')' && close === ')') { pos++; break; }
      // f(x), exp(…) : une parenthèse collée à un nom de fonction en fait partie
      if (k.t === 'op' && k.v === '(' && balanced) {
        const g = group();
        const prev = last();
        if (prev?.ident && !k.sp) { prev.tex += g.tex; prev.ident = false; } else items.push(g);
        continue;
      }
      // ‖ … ‖ : une norme est un seul opérande (l'exposant qui suit s'y attache)
      if (k.t === 'op' && k.v === '||' && normsPaired) {
        pos++;
        if (close === '||') break;
        const inner = sequence('||');
        items.push({ atom: true, tex: `\\left\\|${inner}\\right\\|`, inner });
        continue;
      }
      if (k.t === 'op' && k.v === "'" && last()?.atom) { pos++; last()!.tex += "'"; continue; }
      if (k.t === 'sup' || k.t === 'sub') {
        pos++;
        const prev = last();
        const part = `${k.t === 'sup' ? '^' : '_'}{${k.v}}`;
        if (prev?.atom) { prev.tex += part; prev.inner = undefined; } else items.push({ atom: true, tex: part });
        continue;
      }
      if (k.t === 'op' && (k.v === '^' || k.v === '_')) {
        pos++;
        const prev = last();
        // exposant ou indice : le signe éventuel + un opérande ; sans opérande, « u^ » est un chapeau
        let neg = '';
        if (toks[pos]?.t === 'op' && (toks[pos]!.v === '−' || toks[pos]!.v === '-') && !toks[pos]!.sp && (toks[pos + 1]?.t === 'num' || toks[pos + 1]?.t === 'id')) { neg = '-'; pos++; }
        let arg: string | null = null;
        const nk = toks[pos];
        if (nk && (nk.t === 'id' || nk.t === 'word') && k.v === '_') {
          pos++;
          arg = nk.v.length >= 4 || (nk.v.length >= 2 && /[^a-z]/.test(nk.v)) ? `\\text{${nk.v}}` : nk.v;
          const d = toks[pos];
          if (d && d.t === 'num' && !d.sp && /^\d+$/.test(d.v)) { arg += d.v; pos++; }
        } else if (nk && (nk.t === 'id' || nk.t === 'num' || nk.t === 'hole' || (nk.t === 'op' && nk.v === '(' && balanced))) {
          const o = operand();
          arg = o ? o.inner ?? o.tex : null;
          if (arg === 'T') arg = '\\top';
        }
        if (arg === null) {
          if (k.v === '^' && prev?.atom) prev.tex = `\\hat{${prev.tex}}`;
          else items.push({ atom: false, tex: k.v === '^' ? '\\hat{}' : '\\_' });
        } else if (prev?.atom) {
          const base = /[\^_]/.test(prev.tex) ? `{${prev.tex}}` : prev.tex;
          prev.tex = `${base}${k.v}{${neg}${arg}}`;
          prev.inner = undefined;
        } else items.push({ atom: true, tex: `${k.v}{${neg}${arg}}` });
        continue;
      }
      if (k.t === 'op' && k.v === '/') { pos++; items.push({ atom: false, tex: '/', op: '/' }); continue; }
      if (k.t === 'op' && k.v === '*') {
        pos++;
        const prev = last();
        const next = toks[pos];
        // h*(G) : une étoile collée est un exposant ; « a * b » est un produit
        if (!k.sp && prev?.atom && (!next || next.sp || (next.t === 'op' && (next.v === '(' || next.v === ')')))) { prev.tex += '^{*}'; prev.inner = undefined; }
        else items.push({ atom: false, tex: '\\cdot' });
        continue;
      }
      if (k.t === 'op' && (k.v === '<' || k.v === '>')) {
        pos++;
        const next = toks[pos];
        if (k.v === '<' && next && !next.sp) { langles++; items.push({ atom: false, tex: '\\langle' }); }
        else if (k.v === '>' && !k.sp && langles > 0) { langles--; items.push({ atom: false, tex: '\\rangle' }); }
        else items.push({ atom: false, tex: k.v });
        continue;
      }
      if (k.t === 'op' && FRACTIONS[k.v]) { pos++; items.push({ atom: true, tex: FRACTIONS[k.v]! }); continue; }
      if (k.t !== 'op' || k.v === '√') {
        const o = operand();
        if (o) {
          // « meilleur pas » : des mots qui se suivent forment un seul texte
          const prev = last();
          if (o.text && prev?.text) { prev.tex = `${prev.tex.slice(0, -1)} ${o.text}}`; prev.text = `${prev.text} ${o.text}`; } else items.push(o);
          continue;
        }
      }
      // opérateur ou symbole isolé
      pos++;
      items.push({ atom: false, tex: OPS[k.v] ?? k.v });
    }
    return collapse(items);
  };

  return sequence(null);
}

function numTex(v: string): string {
  return v.replace(',', '{,}').replace(/ /g, '\\,');
}

/** a / b devient une vraie fraction ; le numérateur et le dénominateur perdent leurs parenthèses englobantes. */
function collapse(items: Item[]): string {
  const out: Item[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const prev = out[out.length - 1];
    const next = items[i + 1];
    if (it.op === '/' && prev?.atom && next?.atom) {
      out.pop();
      i++;
      out.push({ atom: true, tex: `\\dfrac{${prev.inner ?? prev.tex}}{${next.inner ?? next.tex}}` });
    } else out.push(it.op === '/' ? { atom: false, tex: '/' } : it);
  }
  return out.map((x) => x.tex).join(' ');
}
