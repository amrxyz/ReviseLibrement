import type { Catalog } from '../content/catalog.ts';
import { loadCatalog } from '../content/catalog.ts';
import { ficheLabel } from '../content/label.ts';
import type { SourceRef } from '../content/schema.ts';

/**
 * Recherche pour l'assistant vocal : une question posée à l'oral n'est pas une liste de mots-clés.
 * La recherche du site exige que *tous* les termes soient présents ; ici on classe les passages par pertinence (BM25),
 * sur les fiches, les exercices (énoncé et solution) et les QCM de toutes les matières, avec un coup de pouce
 * à la page où se trouve l'étudiant.
 */

export type PassageKind = 'section' | 'exercise' | 'question';

export interface Passage {
  kind: PassageKind;
  id: string;
  chapterId: string;
  subjectId: string;
  /** « CM2 — Optimisation sans contrainte » : la fiche d'où vient le passage. */
  chapter: string;
  title: string;
  text: string;
  src: SourceRef[];
}

export interface Scored extends Passage { score: number }
export interface RetrieveContext { chapterId?: string; subjectId?: string; exerciseId?: string }

interface Entry { passage: Passage; tf: Map<string, number>; len: number; title: Set<string> }
interface Index { entries: Entry[]; df: Map<string, number>; avgLen: number }

const STOP = new Set(
  ('le la les un une des du de d l au aux et ou mais donc or ni car que qui quoi dont ou ce cet cette ces se sa son ses ma mon mes ta ton tes notre votre leur leurs ' +
    'je tu il elle on nous vous ils elles me te lui y en ne pas plus ' +
    'est sont etre ete etait ai as a avons avez ont avoir fait faire peut peux veux veut dois doit ' +
    'dans sur sous par pour avec sans comme entre vers chez si alors aussi tres bien ' +
    'comment pourquoi quand quel quelle quels quelles combien quoi ca cela ceci voici voila ' +
    'moi toi explique expliquer explique-moi dis dire donne donner montre aide aider peux-tu peux-tu ' +
    'solution solutions exercice exercices etape etapes indice indices commencer bloque bloquee comprends comprend cet cette ' +
    // Mots d'une question vague (« quelle méthode utiliser ici ? ») : ils ne désignent aucune notion et ramenaient des fiches d'autres matières.
    'methode methodes utiliser utilise utilisee ici besoin simplement faut falloir ' +
    // « Explique cette fiche » désigne la page ouverte, pas une notion : « fiche » ramenait un exercice qui en contient le mot.
    'fiche fiches page pages chapitre chapitres cours resume resumer parle parler ' +
    // Politesse et reformulation (« réexplique-moi ça stp », « plus simplement ») : ce ne sont pas des notions.
    'reexplique reexpliquer redis stp svp plait encore simple simples facile facilement clair claire detail detaille').split(/\s+/)
);

export const fold = (s: string): string => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Racine très grossière : suffit à rapprocher « gradients » de « gradient », « convexes » de « convexe ». */
function stem(w: string): string {
  if (w.length <= 4) return w;
  const cut = w.replace(/(ements?|ations?|ement|ation|ions?|ees?|es|s|x|e)$/, '');
  return cut.length >= 4 ? cut : w;
}

export function tokens(text: string): string[] {
  return fold(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !STOP.has(w) && (w.length > 1 || /\d/.test(w)))
    .map(stem);
}

/** Le texte d'une section sans les blocs de labo ou de schéma, qui ne se lisent pas. */
const clean = (s: string): string => s.replace(/```(?:lab|uml)[\s\S]*?```/g, ' ').replace(/> \[!\w+\][^\n]*\n?/g, ' ');

function build(cat: Catalog): Index {
  const entries: Entry[] = [];
  const df = new Map<string, number>();
  let total = 0;

  const add = (passage: Passage) => {
    const tf = new Map<string, number>();
    // Le titre pèse trois fois : c'est lui qui nomme la notion.
    for (const t of [...tokens(passage.title), ...tokens(passage.title), ...tokens(passage.title), ...tokens(passage.text)]) tf.set(t, (tf.get(t) ?? 0) + 1);
    const len = [...tf.values()].reduce((a, b) => a + b, 0);
    for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    total += len;
    entries.push({ passage, tf, len, title: new Set(tokens(passage.title)) });
  };

  for (const ch of cat.chapters) {
    const label = `${ficheLabel(ch.part, ch.kind, ch.order, ch.title)} — ${ch.title}`;
    const base = { chapterId: ch.id, subjectId: ch.subject, chapter: label };
    for (const s of ch.sections) add({ ...base, kind: 'section', id: `${ch.id}#${s.id}`, title: s.title, text: clean(s.body), src: s.src });
    for (const x of ch.exercises) add({ ...base, kind: 'exercise', id: x.id, title: x.title, text: `${x.statement}\n${x.solution}`, src: x.src });
    for (const q of ch.questions) add({ ...base, kind: 'question', id: q.id, title: q.prompt.slice(0, 90), text: `${q.prompt}\n${q.explanation}`, src: q.src });
  }
  return { entries, df, avgLen: entries.length ? total / entries.length : 1 };
}

const cache = new WeakMap<Catalog, Index>();
const indexOf = (cat: Catalog): Index => {
  let idx = cache.get(cat);
  if (!idx) cache.set(cat, (idx = build(cat)));
  return idx;
};

const K1 = 1.4;
const B = 0.75;

/** Les premières sections de la fiche ouverte (hors celles déjà retenues). */
function openChapter(idx: Index, chapterId: string, taken: Set<string>, count: number): Scored[] {
  return idx.entries
    .filter((e) => e.passage.chapterId === chapterId && e.passage.kind === 'section' && !taken.has(e.passage.id))
    .slice(0, count)
    .map((e): Scored => ({ ...e.passage, score: 0 }));
}

/** Les `count` premières sections d'une fiche, dans l'ordre de lecture. */
export function firstSections(chapterId: string, count: number, cat: Catalog = loadCatalog()): Scored[] {
  return openChapter(indexOf(cat), chapterId, new Set(), count);
}

/** Les passages les plus pertinents pour une question, du meilleur au moins bon. */
/** `only` : ne chercher que ce genre de passage (par exemple les QCM d'une fiche), sans le plafond de QCM ni le repli sur la fiche ouverte. */
export function retrieve(query: string, ctx: RetrieveContext = {}, limit = 6, cat: Catalog = loadCatalog(), only?: PassageKind): Scored[] {
  const idx = indexOf(cat);
  const terms = [...new Set(tokens(query))];
  // Question sans mot de notion (« par où commencer ? ») sur une fiche ou un exercice ouvert : ce qui est sous les yeux de l'étudiant.
  if (!terms.length) return ctx.chapterId && !only ? openChapter(idx, ctx.chapterId, new Set(), 2) : [];
  const N = idx.entries.length;
  const scored: Scored[] = [];
  for (const e of idx.entries) {
    if (only && e.passage.kind !== only) continue;
    let score = 0;
    for (const t of terms) {
      const f = e.tf.get(t);
      if (!f) continue;
      const df = idx.df.get(t) ?? 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      score += (idf * f * (K1 + 1)) / (f + K1 * (1 - B + (B * e.len) / idx.avgLen));
      // Un terme du titre est le meilleur indice : la fiche s'appelle comme la notion demandée.
      if (e.title.has(t)) score += idf * 2;
    }
    if (score <= 0) continue;
    // Le cours d'abord : un exercice ou un QCM ne doit pas masquer la fiche qui explique la notion.
    if (e.passage.kind === 'question') score *= 0.8;
    else if (e.passage.kind === 'exercise') score *= 0.85;
    // L'étudiant est sur cette fiche, cet exercice ou cette matière : le contexte local passe devant.
    if (ctx.chapterId && e.passage.chapterId === ctx.chapterId) score *= 1.5;
    else if (ctx.subjectId && e.passage.subjectId === ctx.subjectId) score *= 1.2;
    scored.push({ ...e.passage, score });
  }
  scored.sort((a, b) => b.score - a.score);
  // Pas plus de deux QCM, pour laisser la place au cours.
  const out: Scored[] = [];
  let questions = 0;
  for (const s of scored) {
    if (!only && s.kind === 'question' && ++questions > 2) continue;
    out.push(s);
    if (out.length >= limit) break;
  }
  // Question vague (« je ne comprends pas ») sur une fiche ouverte : aucun mot ne la rattache à la fiche, mais c'est elle qui est sous les yeux.
  if (ctx.chapterId && !only) {
    const have = out.filter((h) => h.chapterId === ctx.chapterId).length;
    if (have < 2) {
      const own = openChapter(idx, ctx.chapterId, new Set(out.map((o) => o.id)), 2 - have);
      return [...out.slice(0, Math.max(0, limit - own.length)), ...own];
    }
  }
  return out;
}
