/**
 * Les outils qui vont au-delà des fiches : annales et sujets rédigés, texte brut des PDF des enseignants, labos.
 * Même principe que `tools.ts` : du texte Markdown, des sources citées, jamais la progression d'un utilisateur.
 */
import type { Catalog } from '../content/catalog.ts';
import { ficheLabel } from '../content/label.ts';
import type { Paper, PaperQuestion } from '../content/schema.ts';
import { readCache, type CachedFile, type SubjectCache } from '../sources/cache.ts';
import { normalizeForMatch } from '../sources/match.ts';
import { plain } from './pack.ts';

const norm = (s: string): string => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/* ───────────── Annales et sujets blancs ───────────── */

const sessionLabel = (p: Paper): string =>
  p.kind === 'annale' && p.annale ? `annale ${p.annale.year} (${p.annale.session}${p.annale.track ? `, ${p.annale.track}` : ''}) · correction ${p.annale.correction}` : 'sujet blanc rédigé';

export function papersList(cat: Catalog, subject: string | undefined, kind: string | undefined): string {
  const list = cat.papers.filter((p) => (!subject || p.subject === subject) && (!kind || p.kind === kind));
  if (!list.length) return 'Aucun sujet pour ce filtre.';
  const rows = list.map((p) => {
    const qs = p.parts.reduce((n, part) => n + part.questions.length, 0);
    const pts = p.parts.reduce((n, part) => n + part.questions.reduce((m, q) => m + q.points, 0), 0);
    return `- **${p.title}** — identifiant \`${p.id}\` · ${cat.subjectById.get(p.subject)?.name ?? p.subject} · ${sessionLabel(p)} · ${p.minutes} min · ${qs} question(s), ${pts} pts${p.annale ? ` · PDF : ${p.annale.file}` : ''}\n  - ${p.summary}`;
  });
  return `${list.length} sujet(s) :\n\n${rows.join('\n')}`;
}

export function resolvePaper(cat: Catalog, ref: string): { paper?: Paper; candidates: Paper[] } {
  const raw = ref.trim();
  const exact = cat.paperById.get(raw);
  if (exact) return { paper: exact, candidates: [] };
  const q = norm(raw);
  const words = q.split(' ').filter(Boolean);
  const candidates = cat.papers.filter((p) => {
    const hay = norm(`${p.id} ${p.title} ${p.subject} ${p.annale ? `${p.annale.year} ${p.annale.session} ${p.annale.track ?? ''}` : ''}`);
    return words.every((w) => hay.includes(w));
  });
  return candidates.length === 1 ? { paper: candidates[0], candidates } : { candidates };
}

const by = (p: Paper, q: PaperQuestion): string => {
  const who = q.answerBy ?? (p.annale?.correction === 'officielle' ? 'prof' : 'ia');
  return who === 'prof' ? 'corrigé officiel du prof' : 'corrigé rédigé par IA';
};

export function paperMarkdown(cat: Catalog, p: Paper, withAnswers: boolean): string {
  const s = cat.subjectById.get(p.subject);
  const out = [
    `# ${p.title}`,
    '',
    `${s?.name ?? p.subject} · ${sessionLabel(p)} · ${p.minutes} min · documents : ${p.documents}${p.annale ? ` · sujet d'origine : ${p.annale.file}${p.annale.correctionFile ? ` · corrigé : ${p.annale.correctionFile}` : ''}` : ''}`,
    ''
  ];
  if (p.summary) out.push(`_${p.summary}_`, '');
  if (p.intro.trim()) out.push(p.intro.trim(), '');
  p.parts.forEach((part, i) => {
    out.push(`## Partie ${i + 1} — ${part.title}`, '');
    if (part.intro.trim()) out.push(part.intro.trim(), '');
    for (const q of part.questions) {
      out.push(`### Question \`${q.id}\` (${q.points} pt${q.points > 1 ? 's' : ''})`, '', q.prompt.trim(), '');
      if (!withAnswers) continue;
      out.push(`**Corrigé** (${by(p, q)}) :`, '', q.answer.trim(), '');
      if (q.grading.length) out.push('**Barème** :', '', ...q.grading.map((g) => `- ${g}`), '');
      const refs = [...q.refs.map((r) => `${r.chapter}${r.section ? `#${r.section}` : ''}`), ...q.needs.flatMap((n) => ('file' in n ? [`${n.file} p.${n.page}${n.to ? `-${n.to}` : ''} (${n.title})`] : []))];
      if (refs.length) out.push(`_Où est le cours : ${[...new Set(refs)].join(' ; ')}_`, '');
    }
  });
  return out.join('\n');
}

/* ───────────── Texte brut des PDF ───────────── */

interface PageIndex { subject: string; file: string; pages: string[]; folded: string[] }
const indexes = new Map<string, PageIndex>();

function indexOf(subject: string, file: string, f: CachedFile): PageIndex {
  const key = `${subject}/${file}/${f.sha256}`;
  let ix = indexes.get(key);
  if (!ix) {
    ix = { subject, file, pages: f.pages, folded: f.pages.map((p) => normalizeForMatch(p)) };
    indexes.set(key, ix);
  }
  return ix;
}

const caches = (cat: Catalog, subject?: string): SubjectCache[] =>
  cat.subjects.filter((s) => !subject || s.id === subject).map((s) => readCache(s.id)).filter((c): c is SubjectCache => !!c);

export function sourcesList(cat: Catalog, subject?: string): string {
  const rows: string[] = [];
  for (const c of caches(cat, subject)) {
    const name = cat.subjectById.get(c.subject)?.name ?? c.subject;
    rows.push(`### ${name} (\`${c.subject}\`)`, '');
    for (const [file, f] of Object.entries(c.files)) rows.push(`- \`${file}\` — ${f.pageCount} page(s)`);
    rows.push('');
  }
  return rows.length ? `${rows.join('\n')}\nPour lire une page : \`lire_source\` avec \`matiere\`, \`fichier\` et \`page\`.` : 'Aucun PDF indexé.';
}

/** Un fichier par chemin exact ou partie du nom (« TD2 », « Examen 2021 »), dans une matière ou dans toutes. */
export function findSource(cat: Catalog, ref: string, subject?: string): { found?: { subject: string; file: string; f: CachedFile }; candidates: string[] } {
  const q = norm(ref);
  const all: { subject: string; file: string; f: CachedFile }[] = [];
  for (const c of caches(cat, subject)) for (const [file, f] of Object.entries(c.files)) all.push({ subject: c.subject, file, f });
  const exact = all.filter((x) => x.file === ref.trim());
  if (exact.length === 1) return { found: exact[0], candidates: [] };
  const words = q.split(' ').filter(Boolean);
  const hits = all.filter((x) => words.length > 0 && words.every((w) => norm(x.file).includes(w)));
  return hits.length === 1 ? { found: hits[0], candidates: [] } : { candidates: hits.map((h) => `${h.subject}: ${h.file}`) };
}

export function sourceRead(cat: Catalog, ref: string, subject: string | undefined, page: number, pageEnd: number | undefined): { text: string; isError?: boolean } {
  const { found, candidates } = findSource(cat, ref, subject);
  if (!found) {
    return {
      text: candidates.length
        ? `Plusieurs fichiers correspondent à « ${ref} » : ${candidates.slice(0, 12).join(' ; ')}. Préciser \`matiere\` et le nom complet.`
        : `Fichier « ${ref} » introuvable. Appeler \`liste_sources\` pour voir les PDF disponibles.`,
      isError: true
    };
  }
  const last = found.f.pageCount;
  const from = Math.min(Math.max(1, Math.floor(page) || 1), last);
  const to = Math.min(Math.max(from, Math.floor(pageEnd ?? from) || from), last, from + 7);
  const out = [`# ${found.file} — pages ${from}${to > from ? `–${to}` : ''} / ${last}`, ''];
  for (let p = from; p <= to; p++) out.push(`## Page ${p}`, '', (found.f.pages[p - 1] ?? '').trim() || '_(page sans texte : schéma ou image)_', '');
  if (to < last) out.push(`_Suite : \`lire_source\` avec page ${to + 1}._`);
  return { text: out.join('\n') };
}

export function sourceSearch(cat: Catalog, query: string, subject: string | undefined, limit: number): string {
  const terms = normalizeForMatch(query).split(' ').filter(Boolean);
  if (terms.join('').length < 2) return 'Donner au moins un mot de deux lettres.';
  const hits: { score: number; subject: string; file: string; page: number; snippet: string }[] = [];
  for (const c of caches(cat, subject)) {
    for (const [file, f] of Object.entries(c.files)) {
      const ix = indexOf(c.subject, file, f);
      ix.folded.forEach((folded, i) => {
        if (!terms.every((t) => folded.includes(t))) return;
        const count = terms.reduce((n, t) => n + (folded.split(t).length - 1), 0);
        const raw = ix.pages[i]!;
        const at = raw.toLowerCase().indexOf(query.trim().split(/\s+/)[0]!.toLowerCase());
        const from = Math.max(0, at < 0 ? 0 : at - 120);
        hits.push({ score: count, subject: c.subject, file, page: i + 1, snippet: `${from > 0 ? '…' : ''}${plain(raw.slice(from, from + 360)).replace(/\s+/g, ' ')}` });
      });
    }
  }
  if (!hits.length) return `Aucune page de PDF ne contient « ${query} ». Essayer d'autres mots, ou \`chercher\` pour les fiches.`;
  hits.sort((a, b) => b.score - a.score);
  const top = hits.slice(0, limit);
  return [
    `${hits.length} page(s) contiennent « ${query} » (les ${top.length} plus pertinentes) :`,
    '',
    ...top.map((h) => `- **${h.file}** p.${h.page} (\`${h.subject}\`) : ${h.snippet}`),
    '',
    'Pour lire la page entière : `lire_source` avec `fichier` et `page`.'
  ].join('\n');
}

/* ───────────── Labos ───────────── */

export function labsList(cat: Catalog, subject?: string): string {
  const list = cat.labs.filter((l) => !subject || l.subject === subject);
  if (!list.length) return 'Aucun labo pour ce filtre.';
  return `${list.length} labo(s) interactif(s) (on les manipule sur le site ; voici ce qu'ils montrent) :\n\n${list
    .map((l) => {
      const where = (cat.labPlacements.get(l.id) ?? []).map((p) => {
        const ch = cat.chapterById.get(p.chapterId);
        return ch ? `\`${ch.id}\` (${ficheLabel(ch.part, ch.kind, ch.order, ch.title)})` : '';
      }).filter(Boolean);
      return `- **${l.title}** (\`${l.id}\`, ${cat.subjectById.get(l.subject)?.name ?? l.subject}) — notion : ${l.concept}. ${l.summary}${where.length ? ` Inséré dans : ${where.join(', ')}.` : ''}`;
    })
    .join('\n')}`;
}
