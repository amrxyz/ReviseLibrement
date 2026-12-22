import type { Catalog } from '../content/catalog.ts';
import { resolveNeeds, questionNeeds } from '../content/needs.ts';
import { ficheLabel } from '../content/label.ts';
import { chapterMarkdown, plain } from './pack.ts';

/**
 * « Demander à une IA » : le document que l'étudiant colle dans l'assistant de son choix, construit pour ce qu'il a choisi :
 *   cm        un CM entier (toutes ses fiches, dans l'ordre) ;
 *   td        un TD ou un TP entier (sa fiche et tous ses exercices du prof, avec le cours qu'ils demandent) ;
 *   chapter   une fiche seule ;
 *   exercise  un exercice ;
 *   paper     une annale ou un examen blanc.
 * Les consignes viennent d'abord, puis le contenu ; la question de l'étudiant est ajoutée à la fin par l'application.
 * Le corrigé n'est inclus que sur demande.
 */
export type AskKind = 'cm' | 'td' | 'chapter' | 'exercise' | 'paper';
export interface AskDocument { title: string; markdown: string; chars: number }

type ExerciseItem = NonNullable<ReturnType<Catalog['exercises']['get']>>;

const rules = (what: string, withSolution: boolean): string =>
  [
    `Tu es mon assistant de révision. Je travaille sur ${what}, reproduit ci-dessous.`,
    '',
    'Règles :',
    "1. Réponds en français, à partir du contenu ci-dessous ; cite le CM, le TD ou la page du PDF quand une source est indiquée. Si une information n'y est pas, dis-le au lieu de l'inventer.",
    withSolution
      ? "2. Le corrigé est joint : tu peux t'en servir pour expliquer, mais montre la démarche et pourquoi elle marche, pas seulement le résultat."
      : "2. Je n'ai pas joint le corrigé : guide-moi par des indices et des questions avant de donner la solution complète, sauf si je te la demande.",
    "3. Ce texte a été rédigé par une IA d'après les supports des enseignants, sans relecture : si un énoncé, une formule ou un résultat te paraît faux, signale-le et montre ton raisonnement.",
    '4. Termine par ce que je dois retenir, en deux ou trois phrases.',
    ''
  ].join('\n');

/** Les sections de cours que l'énoncé demande de connaître : de quoi répondre sans le cours sous la main. */
function courseContext(needs: ReturnType<typeof resolveNeeds>, cat: Catalog, max = 3): string {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of needs) {
    if (!n.chapterId || !n.sectionId || seen.has(`${n.chapterId}/${n.sectionId}`) || seen.size >= max) continue;
    seen.add(`${n.chapterId}/${n.sectionId}`);
    const sec = cat.chapterById.get(n.chapterId)?.sections.find((s) => s.id === n.sectionId);
    if (sec) out.push(`### ${n.label} — ${sec.title}`, '', sec.body.trim(), '');
  }
  return out.length ? ["## Le cours qui s'y rapporte", '', ...out].join('\n') : '';
}

/** Un exercice en Markdown : énoncé, renvois au cours, puis le corrigé (celui de l'enseignant d'abord) si on le demande. */
function exerciseBlock(x: ExerciseItem, withSolution: boolean, level: 1 | 3): string[] {
  const h = '#'.repeat(level);
  const needs = resolveNeeds(x.needs);
  const out = [`${h} ${x.title}`, '', `*difficulté ${x.difficulty}/3 · ${x.minutes} min*`, '', x.statement.trim(), ''];
  if (needs.length) out.push(`${h}# Où est le cours`, '', ...needs.map((n) => `- ${n.label} — ${n.sectionTitle}${n.pages[0] ? ` (${n.pages[0].file}, p. ${n.pages[0].page})` : ''}`), '');
  if (withSolution) {
    if (x.teacherSolution) out.push(`${h}# Corrigé de l'enseignant`, '', x.teacherSolution.trim(), '');
    out.push(`${h}# Solution`, '', x.solution.trim(), '');
    if (x.final) out.push(`**Résultat.** ${plain(x.final)}`, '');
  }
  return out;
}

/** « TD1 — Intro… » : certains titres portent déjà leur étiquette, on ne la répète pas. */
const titled = (label: string, title: string): string => (title.toLowerCase().startsWith(label.toLowerCase()) ? title : `${label} — ${title}`);

/** Le titre sans son étiquette (« TD1 — Intro… » → « Intro… »). */
const untitled = (label: string, title: string): string => (title.toLowerCase().startsWith(label.toLowerCase()) ? title.slice(label.length).replace(/^\s*[—:-]\s*/, '') || title : title);

const labelOf = (ch: { part: string; kind: 'cours' | 'td' | 'tp'; order: number; title: string }): string => ficheLabel(ch.part, ch.kind, ch.order, ch.title);

export function askDocument(kind: AskKind, id: string, withSolution: boolean, cat: Catalog): AskDocument | null {
  /* Un CM entier : toutes les fiches du même CM, dans l'ordre (un CM peut en compter plusieurs). */
  if (kind === 'cm') {
    const first = cat.chapterById.get(id);
    if (!first) return null;
    const label = labelOf(first);
    const chapters = (cat.chaptersBySubject.get(first.subject) ?? []).filter((c) => c.kind === 'cours' && labelOf(c) === label).sort((a, b) => a.order - b.order);
    const subject = cat.subjectById.get(first.subject);
    const title = (first.part || first.title).replace(/^CM\s*\d*\s*[—:-]?\s*/i, '') || first.title;
    const body = chapters.map((c) => chapterMarkdown(c, subject, 'fiches')).join('\n\n---\n\n');
    const what = `le ${label} entier « ${title} » (${subject?.name ?? first.subject}), ${chapters.length} fiche${chapters.length > 1 ? 's' : ''}`;
    const markdown = `${rules(what, withSolution)}\n---\n\n${body}\n`;
    return { title: `${label} — ${title}`, markdown, chars: markdown.length };
  }

  /* Un TD ou un TP entier : sa fiche, puis tous les exercices du prof avec le cours qu'ils demandent. */
  const asked = kind === 'td' || kind === 'chapter' ? cat.chapterById.get(id) : undefined;
  if (kind === 'td' || (kind === 'chapter' && asked && asked.kind !== 'cours')) {
    const ch = asked;
    if (!ch) return null;
    const subject = cat.subjectById.get(ch.subject);
    const label = labelOf(ch);
    const items = ch.exercises.filter((x) => !x.tags.includes('entrainement')).map((x) => cat.exercises.get(x.id)).filter((x): x is ExerciseItem => !!x);
    const context = courseContext(items.flatMap((x) => resolveNeeds(x.needs)), cat, 6);
    const what = `le ${label} entier « ${untitled(label, ch.title)} » (${subject?.name ?? ch.subject}), avec ses ${items.length} exercice${items.length > 1 ? 's' : ''}`;
    const parts = [rules(what, withSolution), '---', '', chapterMarkdown(ch, subject, 'fiches'), ''];
    if (items.length) parts.push(`## Exercices du ${label} (${items.length})`, '', ...items.flatMap((x) => exerciseBlock(x, withSolution, 3)));
    if (context) parts.push(context, '');
    const markdown = parts.join('\n');
    return { title: titled(label, ch.title), markdown, chars: markdown.length };
  }

  /* Une fiche de cours seule. */
  if (kind === 'chapter') {
    const ch = cat.chapterById.get(id);
    if (!ch) return null;
    const subject = cat.subjectById.get(ch.subject);
    const label = labelOf(ch);
    const markdown = `${rules(`la fiche « ${titled(label, ch.title)} » (${subject?.name ?? ch.subject})`, withSolution)}\n---\n\n${chapterMarkdown(ch, subject, 'fiches')}\n`;
    return { title: titled(label, ch.title), markdown, chars: markdown.length };
  }

  if (kind === 'exercise') {
    const x = cat.exercises.get(id);
    if (!x) return null;
    const ch = cat.chapterById.get(x.chapterId);
    const subject = cat.subjectById.get(x.subjectId);
    const context = courseContext(resolveNeeds(x.needs), cat);
    const parts = [
      rules(`l'exercice « ${x.title} » (${subject?.name ?? x.subjectId}${ch ? `, ${labelOf(ch)}` : ''})`, withSolution),
      '---', '',
      ...exerciseBlock(x, withSolution, 1)
    ];
    if (context) parts.push(context, '');
    const markdown = parts.join('\n');
    return { title: x.title, markdown, chars: markdown.length };
  }

  const p = cat.paperById.get(id);
  if (!p) return null;
  const subject = cat.subjectById.get(p.subject);
  const sujet = p.kind === 'annale' && p.annale ? `l'annale « ${p.title} »` : `le sujet « ${p.title} »`;
  const parts = [
    rules(`${sujet} (${subject?.name ?? p.subject})`, withSolution),
    '---', '',
    `# ${p.title}`, '',
    `*${p.minutes} min · ${p.documents}*`, ''
  ];
  if (p.intro.trim()) parts.push(p.intro.trim(), '');
  const needs: ReturnType<typeof resolveNeeds> = [];
  for (const part of p.parts) {
    parts.push(`## ${part.title} (${part.questions.reduce((n, q) => n + q.points, 0)} pt)`, '');
    if (part.intro.trim()) parts.push(part.intro.trim(), '');
    part.questions.forEach((q, i) => {
      parts.push(`**Question ${i + 1}** (${q.points} pt)`, '', q.prompt.trim(), '');
      needs.push(...questionNeeds(q));
      if (withSolution) parts.push('**Corrigé.**', '', q.answer.trim(), '');
    });
  }
  const context = courseContext(needs, cat);
  if (context) parts.push(context, '');
  const markdown = parts.join('\n');
  return { title: p.title, markdown, chars: markdown.length };
}
