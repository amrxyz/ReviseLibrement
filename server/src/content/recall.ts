import { tokens } from '../ai/retrieve.ts';
import { catalog, type Catalog } from './catalog.ts';
import { ficheLabel } from './label.ts';
import type { SourceRef } from './schema.ts';

/** Un passage de la section : un paragraphe, une formule `$$…$$` ou un encadré entier. */
export interface RecallBlock {
  md: string;
  /** Passage à surligner : celui qui répond à l'étape. */
  hit: boolean;
}

/** Le rappel de cours d'une étape : la section de la fiche qui sert à cette étape, avec le passage utile marqué. */
export interface Recall {
  chapterId: string;
  label: string;
  chapterTitle: string;
  sectionId: string;
  sectionTitle: string;
  pages: SourceRef[];
  blocks: RecallBlock[];
}

/** Découpe un texte Markdown en passages : une formule `$$…$$` multi-lignes, un encadré `> …` ou un bloc de code restent entiers. */
export function splitBlocks(body: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let fence = false;
  let math = false;
  const flush = () => {
    const t = cur.join('\n').trim();
    if (t) out.push(t);
    cur = [];
  };
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*```/.test(line)) fence = !fence;
    if (!fence && (line.match(/\$\$/g)?.length ?? 0) % 2 === 1) math = !math;
    if (!fence && !math && line.trim() === '') { flush(); continue; }
    // Un encadré se termine quand la ligne suivante n'est plus citée.
    if (!fence && !math && cur.length && /^\s*>/.test(cur[cur.length - 1]!) !== /^\s*>/.test(line)) flush();
    cur.push(line);
  }
  flush();
  return out;
}

/** Les mots utiles d'un texte de cours ou d'étape : les commandes LaTeX (\dfrac, \text…) ne sont pas des mots. */
// Les nombres ne comptent pas : « 1 » ou « 10 » se retrouvent partout et rapprochaient des passages sans rapport.
const words = (text: string): string[] => tokens(text.replace(/\\[a-zA-Z]+/g, ' ').replace(/\[!\w+\]/g, ' ')).filter((w) => /[a-z]/.test(w));

const HEADING = /^\s*#{1,6}\s/;
const isFormula = (md: string) => /\$\$/.test(md) || /^>\s*\[!formule\]/i.test(md);

/** Recouvrement pondéré : chaque mot de l'étape compte une fois ; un mot rare dans la section pèse plus. */
function overlap(want: Set<string>, have: string[], df: Map<string, number>, total: number): number {
  const set = new Set(have);
  let s = 0;
  for (const w of want) if (set.has(w)) s += Math.log(1 + total / (df.get(w) ?? 1));
  return s;
}

export interface RecallInput {
  /** Texte de l'étape (consigne et point de contrôle) et titre de la question. */
  step: string;
  title?: string;
  /** Sections désignées par l'exercice (`needs`), les plus sûres. */
  needs: { chapterId: string; sectionId: string }[];
  /** Fiche de l'exercice : on y cherche si `needs` ne dit rien. */
  chapterId: string;
}

/**
 * Choisit, pour une étape de la marche à suivre, la section de la fiche à relire et le passage à surligner.
 * Les sections désignées par l'exercice passent d'abord ; à défaut on regarde toutes celles de sa fiche.
 * Renvoie `null` quand rien dans le cours ne ressemble à l'étape.
 */
export function recallFor(input: RecallInput, cat: Catalog = catalog()): Recall | null {
  const want = new Set([...words(input.step), ...words(input.title ?? '')]);
  const ids = input.needs.length ? input.needs : (cat.chapterById.get(input.chapterId)?.sections ?? []).map((s) => ({ chapterId: input.chapterId, sectionId: s.id }));
  const cands = ids.flatMap((n) => {
    const ch = cat.chapterById.get(n.chapterId);
    const sec = ch?.sections.find((s) => s.id === n.sectionId);
    return ch && sec ? [{ ch, sec }] : [];
  });
  if (!cands.length) return null;

  // Rareté d'un mot parmi les passages candidats.
  const all = cands.flatMap(({ sec }) => splitBlocks(sec.body).filter((b) => !HEADING.test(b)));
  const df = new Map<string, number>();
  for (const b of all) for (const w of new Set(words(b))) df.set(w, (df.get(w) ?? 0) + 1);

  type Pick = { ch: (typeof cands)[number]['ch']; sec: (typeof cands)[number]['sec']; blocks: string[]; best: number; score: number };
  let top: Pick | null = null;
  for (const { ch, sec } of cands) {
    const blocks = splitBlocks(sec.body);
    const scores = blocks.map((b) => (HEADING.test(b) ? 0 : overlap(want, words(b), df, all.length || 1) * (isFormula(b) ? 1.25 : 1)));
    const best = scores.reduce((bi, s, i) => (s > (scores[bi] ?? 0) ? i : bi), 0);
    // La section vaut surtout par son meilleur passage, un peu par son titre.
    const score = (scores[best] ?? 0) + overlap(want, words(sec.title), df, all.length || 1) * 0.5;
    if (!top || score > top.score) top = { ch, sec, blocks, best, score };
  }
  if (!top) return null;

  // Un passage n'est surligné que si l'étape en partage au moins deux mots (ou un seul, avec deux mots du titre de la section) : un seul mot en commun est du hasard.
  const common = (text: string) => new Set(words(text).filter((w) => want.has(w))).size;
  const best = top.blocks[top.best] ?? '';
  const hasHit = top.score > 0 && (common(best) >= 2 || (common(best) >= 1 && common(top.sec.title) >= 2));
  // Aucun lien avec l'étape et rien de désigné par l'exercice : mieux vaut ne rien afficher qu'une section au hasard.
  if (!hasHit && !input.needs.length) return null;
  return {
    chapterId: top.ch.id,
    label: ficheLabel(top.ch.part, top.ch.kind, top.ch.order, top.ch.title),
    chapterTitle: top.ch.title,
    sectionId: top.sec.id,
    sectionTitle: top.sec.title,
    pages: top.sec.src.map((s) => ({ file: s.file, page: s.page, ...(s.to ? { to: s.to } : {}) })),
    // La phrase qui annonce une formule et la formule qui suit se lisent ensemble : les deux sont surlignées.
    blocks: top.blocks.map((md, i) => ({ md, hit: hasHit && (i === top!.best || (i === top!.best + 1 && /^\s*\$\$/.test(md))) }))
  };
}
