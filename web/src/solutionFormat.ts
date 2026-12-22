/**
 * Mise en forme des corrigés : le Markdown des solutions est écrit en paragraphes denses (« **3.** On compare… ; puis… ; donc… »).
 * Ce module le découpe, sans rien perdre, en blocs que l'interface met en page : une carte par ÉTAPE (pastille numérotée + titre),
 * des phrases en liste, des encadrés « À retenir » et « Piège ». Fonctions pures, testées sur tout le contenu.
 */

export type SolBlock =
  | { kind: 'md'; md: string }
  | { kind: 'step'; badge: string; label: string; title: string; md: string }
  | { kind: 'note'; tone: 'retenir' | 'attention'; label: string; md: string };

/** Découpe en blocs séparés par des lignes vides, sans couper un bloc de code ni une formule « $$ … $$ » qui contient des lignes vides. */
export function splitBlocks(md: string): string[] {
  const blocks: string[] = [];
  let cur: string[] = [];
  let fence = false;
  let math = false;
  const flush = () => {
    if (cur.length) blocks.push(cur.join('\n'));
    cur = [];
  };
  for (const line of md.replace(/\r\n/g, '\n').split('\n')) {
    const t = line.trim();
    if (/^(```|~~~)/.test(t)) fence = !fence;
    if (!fence && (t.match(/\$\$/g) ?? []).length % 2 === 1) math = !math;
    if (t === '' && !fence && !math) flush();
    else cur.push(line);
  }
  flush();
  return blocks;
}

/** Une étape : « **3.** … », « **a) Titre.** … », « **Question 2** … », « **LAB-1** — … ». */
const STEP = /^(\d+(?:\.\d+)*(?:\s*[–-]\s*\d+)?|\([a-hA-H0-9]+\)|[A-H]\.\d+|[a-hA-H]|Questions? [\d–-]+|Étape \d+|Partie \w+|LAB-\d+|Exercice \d+(?:\.\d+)?|Q\d+)(?:\s*[.):](?!\d)\s*|\s+[—–-]\s+|\s*$)(.*)$/s;
const RETENIR = /^(?:À|A) retenir\b[\s:.]*(.*)$/s;
const ATTENTION = /^(Pièges?|Attention|Erreur fréquente|Deux oublis fréquents)\b[\s:.]*(.*)$/s;

/** « **gras** reste du paragraphe » : renvoie le gras et le reste, si le bloc commence par un gras. */
function boldLead(block: string): { bold: string; rest: string } | null {
  const m = /^\*\*([^*\n][^\n]*?)\*\*([\s\S]*)$/.exec(block);
  return m ? { bold: m[1]!.trim(), rest: m[2]!.replace(/^\s*[—–:-]?\s*/, '') } : null;
}

const badgeOf = (label: string): string => label.replace(/^(?:Questions?|Étape|Partie|Exercice)\s+/, '').replace(/^\((.+)\)$/, '$1').replace(/\s*[–-]\s*/, '–');

/* ───────────── phrases ───────────── */

const ABBREVIATIONS = /(?:^|[\s(])(?:etc|cf|ex|fig|p|pp|env|vs|resp|résp|c\.-à-d|Dr|M|Mme|n°|éq|eq)$/i;

/** Une marque par caractère : 1 si le caractère est dans une formule ou un code en ligne (on n'y coupe jamais). */
function protectedMask(text: string): Uint8Array {
  const mask = new Uint8Array(text.length);
  const mark = (from: number, to: number) => { for (let k = from; k < to; k++) mask[k] = 1; };
  for (let i = 0; i < text.length; ) {
    if (text[i] === '\\' && text[i + 1] === '$') { i += 2; continue; }
    if (text.startsWith('$$', i)) {
      const end = text.indexOf('$$', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      mark(i, stop); i = stop; continue;
    }
    if (text[i] === '$') {
      let end = i + 1;
      while (end < text.length && !(text[end] === '$' && text[end - 1] !== '\\')) end++;
      const stop = Math.min(text.length, end + 1);
      mark(i, stop); i = stop; continue;
    }
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      const stop = end < 0 ? text.length : end + 1;
      mark(i, stop); i = stop; continue;
    }
    i++;
  }
  return mask;
}

/** Les phrases d'un paragraphe : après « . ? ! » devant une majuscule, et après « ; » quand les deux morceaux sont assez longs. */
export function splitSentences(text: string): string[] {
  const mask = protectedMask(text);
  const pieces: string[] = [];
  let start = 0;
  for (let i = 1; i < text.length - 1; i++) {
    if (text[i] !== ' ' || mask[i] || mask[i - 1]) continue;
    const prev = text[i - 1]!;
    const next = text[i + 1]!;
    let cut = false;
    if ('.?!'.includes(prev)) {
      if (prev === '.' && ABBREVIATIONS.test(text.slice(Math.max(0, i - 9), i - 1))) continue;
      if (prev === '.' && /(?:^|[\s(])[A-ZÉ]$/.test(text.slice(Math.max(0, i - 3), i - 1))) continue;   // initiale « M. »
      cut = /[A-ZÉÈÀÂÊÎÔÛÇ0-9_`$(«"[]|\*\*/.test(text.slice(i + 1, i + 3)) && next !== ' ';
    } else if (prev === ';') {
      cut = i - start >= 45 && text.length - i >= 30;
    }
    if (cut) { pieces.push(text.slice(start, i).trim()); start = i + 1; }
  }
  pieces.push(text.slice(start).trim());
  // un morceau trop court (« Donc. », « Oui ; ») se rattache au suivant
  const merged: string[] = [];
  for (const p of pieces) {
    if (merged.length && merged[merged.length - 1]!.length < 16) merged[merged.length - 1] += ' ' + p;
    else merged.push(p);
  }
  return merged;
}

const RAW_BLOCK = /^(\s{2,}|[-*+] |\d+[.)] |\||>|#|```|~~~|\$\$|<)/;
/** Une formule qui enchaîne des équivalences ou des implications (⟺, ⟹) : trop dense pour rester dans une phrase. */
const HEAVY = /\\(?:iff|Leftrightarrow|Longleftrightarrow|Rightarrow|Longrightarrow|implies)(?![A-Za-z])/;

/** Sort les formules à enchaînements de leur phrase : « avant », la formule seule dans un bloc, puis « après ». */
export function promoteMath(block: string): string[] {
  if (RAW_BLOCK.test(block) || block.includes('$$') || /`[^`]*\$[^`]*`/.test(block)) return [block];
  const text = block.replace(/\s*\n\s*/g, ' ').trim();
  const parts: string[] = [];
  let cursor = 0;
  for (let i = 0; i < text.length; ) {
    if (text[i] === '\\' && text[i + 1] === '$') { i += 2; continue; }
    if (text[i] === '`') { const e = text.indexOf('`', i + 1); i = e < 0 ? text.length : e + 1; continue; }
    if (text[i] !== '$') { i++; continue; }
    let end = i + 1;
    while (end < text.length && !(text[end] === '$' && text[end - 1] !== '\\')) end++;
    const expr = text.slice(i + 1, end);
    if (end < text.length && expr.length >= 30 && HEAVY.test(expr)) {
      const before = text.slice(cursor, i).trim();
      if (before) parts.push(before);
      parts.push(`$$\n${expr.trim()}\n$$`);
      cursor = end + 1;
    }
    i = end + 1;
  }
  if (!parts.length) return [block];
  const after = text.slice(cursor).replace(/^[\s,;:.]+/, '').trim();
  if (after) parts.push(after);
  return parts;
}

/** Un paragraphe de prose trop dense devient une liste de phrases ; les autres blocs (liste, tableau, code, formule, citation) restent tels quels. */
export function bulletize(block: string): string {
  if (RAW_BLOCK.test(block)) return block;
  const text = block.replace(/\s*\n\s*/g, ' ').trim();
  if (text.length < 150) return block;
  const pieces = splitSentences(text);
  if (pieces.length < 3 && !(pieces.length === 2 && text.length >= 330)) return block;
  return pieces.map((p) => `- ${p}`).join('\n');
}

/* ───────────── blocs ───────────── */

/** Le corrigé en blocs : étapes (carte), notes (encadrés) et Markdown courant. */
export function parseSolution(md: string): SolBlock[] {
  const out: SolBlock[] = [];
  let step: Extract<SolBlock, { kind: 'step' }> | null = null;
  const add = (raw: string) => {
    const text = promoteMath(raw).map(bulletize).join('\n\n');
    if (step) step.md = step.md ? `${step.md}\n\n${text}` : text;
    else {
      const last = out[out.length - 1];
      if (last?.kind === 'md') last.md += `\n\n${text}`;
      else out.push({ kind: 'md', md: text });
    }
  };
  for (const b of splitBlocks(md)) {
    const lead = boldLead(b);
    if (lead) {
      const ret = RETENIR.exec(lead.bold);
      const att = ATTENTION.exec(lead.bold);
      if (ret || att) {
        step = null;
        const m = (ret ?? att)!;
        const inline = `${m[ret ? 1 : 2] ?? ''} ${lead.rest}`.trim();
        out.push({ kind: 'note', tone: ret ? 'retenir' : 'attention', label: ret ? 'À retenir' : m[1]!, md: bulletize(inline) });
        continue;
      }
      const s = STEP.exec(lead.bold);
      if (s) {
        step = { kind: 'step', badge: badgeOf(s[1]!), label: s[1]!, title: (s[2] ?? '').replace(/[\s.:]+$/, '').trim(), md: '' };
        out.push(step);
        if (lead.rest) add(lead.rest);
        continue;
      }
    }
    add(b);
  }
  return out;
}

/** Le Markdown à plat d'un corrigé mis en forme (pour vérifier que rien ne se perd). */
export function flatten(blocks: SolBlock[]): string {
  return blocks.map((b) => (b.kind === 'md' ? b.md : b.kind === 'step' ? `**${b.label}** ${b.title}\n${b.md}` : `**${b.label}** ${b.md}`)).join('\n\n');
}
