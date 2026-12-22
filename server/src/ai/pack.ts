/**
 * Récapitulatifs de fiche et packs de contexte, en Markdown.
 *
 * Une seule source, trois usages :
 *  - l'espace « Fiches » du site : le récap de ce qu'il faut savoir par cœur ;
 *  - l'export `/api/ai/pack`, qu'on donne à ChatGPT, Gemini ou Claude ;
 *  - le serveur MCP (`server/tools/mcp.ts`), qui laisse un assistant interroger
 *    le contenu exact, avec ses sources.
 *
 * Rien n'est recopié à la main : tout est dérivé du catalogue YAML, donc un pack
 * ne peut pas diverger de ce que le site affiche.
 */
import { loadCatalog, type Catalog } from '../content/catalog.ts';
import { ficheLabel } from '../content/label.ts';
import type { Chapter, Question, Section, SourceRef, Subject } from '../content/schema.ts';

export type PackScope = { kind: 'site' } | { kind: 'subject'; id: string } | { kind: 'chapter'; id: string };
/** `fiches` : le texte des fiches seulement. `tout` : plus les cartes, les QCM et les exercices corrigés. */
export type PackInclude = 'fiches' | 'tout';

export interface RecapSection { id: string; title: string; body: string; src: SourceRef[] }
export interface ChapterRecap {
  /** Ce qu'il faut savoir refaire, repris des objectifs de la fiche. */
  keys: string[];
  formulas: RecapSection[];
  methodes: RecapSection[];
  pieges: RecapSection[];
}

export interface PackStats { subjects: number; chapters: number; questions: number; exercises: number; chars: number; approxTokens: number }

export interface PackRow { scope: PackScope['kind']; id: string | null; label: string; chapters: number; stats: PackStats }

export interface FicheRow {
  id: string;
  subjectId: string;
  subject: string;
  code: string;
  color: string;
  label: string;
  title: string;
  abstract: string;
  part: string;
  kind: Chapter['kind'];
  order: number;
  counts: { sections: number; formulas: number; questions: number; exercises: number; videos: number };
  recap: ChapterRecap;
}

export interface Hit {
  type: 'section' | 'question' | 'exercise';
  id: string;
  chapterId: string;
  subjectId: string;
  chapter: string;
  title: string;
  snippet: string;
}

/* ------------------------------------------------------------------ outils */

/** Normalisation pour la recherche : sans casse ni accents (même règle que la recherche du site). */
const norm = (s: string): string => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Texte lisible hors Markdown et hors LaTeX, pour les aperçus et les extraits. */
export const plain = (s: string): string =>
  s.replace(/\\[a-zA-Z]+/g, ' ').replace(/[$*`#>|{}^_\\]/g, '').replace(/\s+/g, ' ').trim();

/** Premier bloc d'un corps de section : c'est la phrase d'entrée du propos. */
export const firstBlock = (body: string): string => (body.trim().split(/\n\s*\n/)[0] ?? body).trim();

/**
 * Le bloc qui porte réellement la formule. Nos sections « formule » commencent presque
 * toujours par une phrase d'introduction, puis posent le calcul en display math (`$$…$$`) :
 * prendre le premier bloc donnerait donc l'introduction, jamais la formule. On cherche
 * le premier bloc à display math, et on retombe sur le premier bloc si la section est
 * purement rédigée.
 */
export const formulaBlock = (body: string): string => {
  const blocks = body.trim().split(/\n\s*\n/);
  return (blocks.find((b) => b.includes('$$')) ?? blocks[0] ?? body).trim();
};

const refsLine = (list: SourceRef[]): string =>
  [...new Set(list.map((r) => `${r.file} p.${r.page}${r.to && r.to !== r.page ? `–${r.to}` : ''}`))].join(' ; ');

/* ------------------------------------------------------------------ récaps */

/** Ce qu'il faut savoir par cœur d'une fiche : formules, méthodes, pièges et points clés. */
export function chapterRecap(ch: Chapter): ChapterRecap {
  const pick = (kind: Section['kind']): RecapSection[] =>
    ch.sections.filter((s) => s.kind === kind).map((s) => ({ id: s.id, title: s.title, body: s.body, src: s.src }));
  return { keys: ch.objectives, formulas: pick('formule'), methodes: pick('methode'), pieges: pick('piege') };
}

/** Le récap est-il vide ? (une fiche sans formule ni piège n'a pas de bloc à afficher) */
export const hasRecap = (r: ChapterRecap): boolean => r.formulas.length > 0 || r.methodes.length > 0 || r.pieges.length > 0;

/* ------------------------------------------------------------------ packs */

export function scopeChapters(cat: Catalog, scope: PackScope): Chapter[] {
  if (scope.kind === 'site') return cat.chapters;
  if (scope.kind === 'subject') return cat.chaptersBySubject.get(scope.id) ?? [];
  const ch = cat.chapterById.get(scope.id);
  return ch ? [ch] : [];
}

function questionMarkdown(q: Question): string {
  const lines = [`- **${q.prompt}**`];
  if (q.type === 'mcq') lines.push(`  - Choix : ${q.choices.map((c, i) => `${i === q.answer ? '✔ ' : ''}${c}`).join(' · ')}`);
  else if (q.type === 'multi') lines.push(`  - Choix : ${q.choices.map((c, i) => `${q.answers.includes(i) ? '✔ ' : ''}${c}`).join(' · ')}`);
  else if (q.type === 'tf') lines.push(`  - Réponse : ${q.answer ? 'vrai' : 'faux'}`);
  else if (q.type === 'numeric') lines.push(`  - Réponse : ${q.answer}${q.unit ? ` ${q.unit}` : ''}`);
  else lines.push(`  - Réponse : ${q.answers.join(' ou ')}`);
  lines.push(`  - Explication : ${plain(q.explanation)}`);
  return lines.join('\n');
}

/** Une fiche entière en Markdown : c'est le document qu'un assistant lit. */
export function chapterMarkdown(ch: Chapter, subject: Subject | undefined, include: PackInclude = 'tout'): string {
  const recap = chapterRecap(ch);
  const out: string[] = [];
  // Certains titres portent déjà leur étiquette (« TD1 — Intro… ») : on ne la répète pas.
  const label = ficheLabel(ch.part, ch.kind, ch.order, ch.title);
  out.push(ch.title.toLowerCase().startsWith(label.toLowerCase()) ? `# ${ch.title}` : `# ${label} — ${ch.title}`);
  out.push('');
  out.push(`Matière : **${subject?.name ?? ch.subject}**${subject ? ` (code ${subject.code}, coef. ${subject.coef})` : ''} · partie : ${ch.part || '—'} · identifiant : \`${ch.id}\``);
  if (ch.abstract) out.push('', `> ${ch.abstract}`);
  if (ch.horsDs) out.push('', `> **Hors programme du DS.** ${ch.horsDs}`);

  if (recap.keys.length) {
    out.push('', '## À savoir faire', '');
    recap.keys.forEach((k, i) => out.push(`${i + 1}. ${k}`));
    out.push('');
  }
  if (recap.formulas.length) {
    out.push('', '## Formules à connaître par cœur', '');
    for (const f of recap.formulas) out.push(`### ${f.title}`, '', f.body.trim(), '', `*Source : ${refsLine(f.src)}*`, '');
  }
  if (recap.methodes.length) {
    out.push('## Méthodes', '');
    for (const m of recap.methodes) out.push(`### ${m.title}`, '', m.body.trim(), '', `*Source : ${refsLine(m.src)}*`, '');
  }
  if (recap.pieges.length) {
    out.push('## Pièges à éviter', '');
    for (const p of recap.pieges) out.push(`### ${p.title}`, '', p.body.trim(), '', `*Source : ${refsLine(p.src)}*`, '');
  }

  const autres = ch.sections.filter((s) => !['formule', 'methode', 'piege'].includes(s.kind));
  if (autres.length) {
    out.push('## Fiche', '');
    for (const s of autres) {
      out.push(`### ${s.title}`, '', s.body.trim(), '', `*Source : ${refsLine(s.src)}*`, '');
    }
  }

  if (ch.videos.length) {
    out.push('## Pour comprendre (vidéos externes)', '');
    for (const v of ch.videos) out.push(`- [${v.title}](${v.url})${v.channel ? ` — ${v.channel}` : ''}${v.why ? ` : ${plain(v.why)}` : ''}`);
    out.push('');
  }

  if (include === 'tout') {
    if (ch.questions.length) {
      out.push(`## QCM (${ch.questions.length})`, '');
      for (const q of ch.questions) out.push(questionMarkdown(q));
      out.push('');
    }
    if (ch.exercises.length) {
      out.push(`## Exercices corrigés (${ch.exercises.length})`, '');
      for (const x of ch.exercises) {
        out.push(`### ${x.title}`, '', `*difficulté ${x.difficulty}/3 · ${x.minutes} min · solution ${x.trust} · source : ${refsLine(x.src)}*`, '', x.statement.trim(), '');
        if (x.hints.length) out.push(...x.hints.map((h) => `> Indice : ${h}`), '');
        out.push('**Solution.**', '', x.solution.trim(), '');
        if (x.final) out.push(`**Résultat.** ${plain(x.final)}`, '');
      }
    }
  }
  return out.join('\n');
}

const HEADER = (what: string, date: string): string =>
  [
    `<!-- Contexte de révision — ${what} -->`,
    `# ReviseLibre — ${what}`,
    '',
    `Export du ${date}. Contenu rédigé par une IA à partir des PDF des enseignants : ` +
      `aucun enseignant ne l'a relu. Chaque bloc cite le fichier et la page d'origine — renvoie à cette page en cas de doute.`,
    ''
  ].join('\n');

function statsOf(chapters: Chapter[], markdown: string): PackStats {
  const subjects = new Set(chapters.map((c) => c.subject));
  return {
    subjects: subjects.size,
    chapters: chapters.length,
    questions: chapters.reduce((n, c) => n + c.questions.length, 0),
    exercises: chapters.reduce((n, c) => n + c.exercises.length, 0),
    chars: markdown.length,
    approxTokens: Math.round(markdown.length / 4)
  };
}

const filenameOf = (scope: PackScope, include: PackInclude): string => {
  const depth = include === 'tout' ? 'complet' : 'fiches';
  if (scope.kind === 'site') return `reviselibre-${depth}.md`;
  if (scope.kind === 'subject') return `revisions-${scope.id}-${depth}.md`;
  return `revision-${scope.id.replace(/\./g, '-')}-${depth}.md`;
};

/** Construit un pack de contexte. Renvoie `null` si la matière ou la fiche n'existe pas. */
export function packMarkdown(
  scope: PackScope,
  include: PackInclude = 'fiches',
  cat: Catalog = loadCatalog()
): { filename: string; markdown: string; stats: PackStats } | null {
  const chapters = scopeChapters(cat, scope);
  if (!chapters.length) return null;
  const what =
    scope.kind === 'site'
      ? 'tout le semestre'
      : scope.kind === 'subject'
        ? (cat.subjectById.get(scope.id)?.name ?? scope.id)
        : `${ficheLabel(chapters[0]!.part, chapters[0]!.kind, chapters[0]!.order, chapters[0]!.title)} — ${chapters[0]!.title}`;
  const date = new Date().toISOString().slice(0, 10);
  const parts = [HEADER(what, date)];

  let current = '';
  for (const ch of chapters) {
    if (ch.subject !== current) {
      current = ch.subject;
      const s = cat.subjectById.get(ch.subject);
      parts.push(`\n---\n\n# Matière : ${s?.name ?? ch.subject}${s ? ` (${s.code}, coefficient ${s.coef})` : ''}`, s?.summary ? `\n${s.summary}` : '', '\n---\n');
    }
    parts.push(chapterMarkdown(ch, cat.subjectById.get(ch.subject), include), '\n---\n');
  }
  const markdown = parts.join('\n');
  return { filename: filenameOf(scope, include), markdown, stats: statsOf(chapters, markdown) };
}

/* ------------------------------------------------------- index et recherche */

function toRow(cat: Catalog, ch: Chapter): FicheRow {
  const s = cat.subjectById.get(ch.subject);
  return {
    id: ch.id,
    subjectId: ch.subject,
    subject: s?.name ?? ch.subject,
    code: s?.code ?? '',
    color: s?.color ?? '#7aa2ff',
    label: ficheLabel(ch.part, ch.kind, ch.order, ch.title),
    title: ch.title,
    abstract: ch.abstract,
    part: ch.part,
    kind: ch.kind,
    order: ch.order,
    counts: {
      sections: ch.sections.length,
      formulas: ch.sections.filter((x) => x.kind === 'formule').length,
      questions: ch.questions.length,
      exercises: ch.exercises.length,
      videos: ch.videos.length
    },
    recap: chapterRecap(ch)
  };
}

/** Toutes les fiches, ou celles d'une matière ; `kind` filtre cours / TD / TP. */
export function listFiches(
  opts: { subject?: string; kind?: Chapter['kind'] } = {},
  cat: Catalog = loadCatalog()
): FicheRow[] {
  return scopeChapters(cat, opts.subject ? { kind: 'subject', id: opts.subject } : { kind: 'site' })
    .filter((ch) => !opts.kind || ch.kind === opts.kind)
    .map((ch) => toRow(cat, ch));
}

/** Recherche plein texte dans les fiches, les cartes, les QCM et les exercices. */
export function searchContent(
  query: string,
  opts: { subject?: string; limit?: number } = {},
  cat: Catalog = loadCatalog()
): Hit[] {
  const q = norm(query).replace(/[^a-z0-9]+/g, ' ').trim();
  if (q.length < 2) return [];
  const terms = q.split(' ').filter(Boolean);
  const hits: (Hit & { score: number })[] = [];
  const chapters = scopeChapters(cat, opts.subject ? { kind: 'subject', id: opts.subject } : { kind: 'site' });

  const consider = (type: Hit['type'], id: string, ch: Chapter, title: string, text: string) => {
    const hay = norm(`${title} ${text}`);
    if (!terms.every((t) => hay.includes(t))) return;
    const inTitle = terms.every((t) => norm(title).includes(t));
    const at = norm(text).indexOf(terms[0]!);
    const from = Math.max(0, at - 80);
    hits.push({
      type,
      id,
      chapterId: ch.id,
      subjectId: ch.subject,
      chapter: `${ficheLabel(ch.part, ch.kind, ch.order, ch.title)} — ${ch.title}`,
      title: plain(title).slice(0, 120),
      snippet: (from > 0 ? '…' : '') + plain(text.slice(from, from + 240)),
      score: inTitle ? 2 : 1
    });
  };

  for (const ch of chapters) {
    for (const s of ch.sections) consider('section', `${ch.id}#${s.id}`, ch, `${s.title} — ${ch.title}`, s.body);
    for (const x of ch.exercises) consider('exercise', x.id, ch, x.title, `${x.statement} ${x.solution}`);
    for (const q of ch.questions) consider('question', q.id, ch, q.prompt.slice(0, 80), `${q.prompt} ${q.explanation}`);
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, opts.limit ?? 20).map(({ score: _score, ...h }) => h);
}

/** Les packs proposés au téléchargement : tout le semestre, puis une entrée par matière. */
export function packCatalogue(cat: Catalog = loadCatalog()): PackRow[] {
  const rows: PackRow[] = [];
  const site = packMarkdown({ kind: 'site' }, 'fiches', cat);
  if (site) rows.push({ scope: 'site', id: null, label: 'Tout le semestre', chapters: site.stats.chapters, stats: site.stats });
  for (const s of cat.subjects) {
    const chapters = cat.chaptersBySubject.get(s.id);
    if (!chapters?.length) continue;
    const pack = packMarkdown({ kind: 'subject', id: s.id }, 'fiches', cat);
    if (!pack) continue;
    rows.push({ scope: 'subject', id: s.id, label: s.name, chapters: pack.stats.chapters, stats: pack.stats });
  }
  return rows;
}

export { ficheLabel };
