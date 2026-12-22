/**
 * npm run content:audit
 * Contrôles de qualité en plus de content:check, sur tout le texte du contenu (fiches, QCM, exercices, corrigés, examens,
 * atelier UML) : formules rendues par la même chaîne que le site (remark-math + KaTeX), liens internes, blocs de code et
 * encadrés, QCM et tâches incohérents, barèmes, mots abîmés par l'extraction des PDF, mots doublés, texte en chantier.
 * Affiche un rapport ; code de sortie 1 s'il y a des erreurs (les « à relire » ne bloquent pas).
 */
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkRehype from 'remark-rehype';
import rehypeKatex from 'rehype-katex';
import { loadCatalog } from '../src/content/catalog.ts';

type Level = 'erreur' | 'relire';
const out: { level: Level; where: string; msg: string }[] = [];
const add = (level: Level, where: string, msg: string) => out.push({ level, where, msg });
const cat = loadCatalog();

/* Même normalisation des « $$ » que web/src/components/Markdown.tsx (normalizeMath). */
function fixMathFence(line: string): string[] {
  const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
  const fence = indent.length <= 3 ? indent : '';
  const body = line.slice(indent.length).trimEnd();
  const fences = (body.match(/\$\$/g) ?? []).length;
  if (fences === 0) return [line];
  if (fences === 2 && body.startsWith('$$') && body.endsWith('$$')) {
    const inner = body.slice(2, -2).trim();
    return inner ? [`${fence}$$`, `${indent}${inner}`, `${fence}$$`] : [line];
  }
  if (body.startsWith('$$')) return [`${fence}$$`, `${indent}${body.slice(2)}`];
  if (fences === 1 && body.endsWith('$$')) return [`${indent}${body.slice(0, -2)}`, `${fence}$$`];
  return [line];
}
const normalizeMath = (t: string) => t
  .replace(/([^\n])\n([ \t]*\$\$[^\n$]+\$\$[ \t]*)(?=\n|$)/g, '$1\n\n$2')
  .replace(/(^|\n)([ \t]*\$\$[^\n$]+\$\$[ \t]*)\n(?=[ \t]*\S)/g, '$1$2\n\n')
  .split('\n').flatMap(fixMathFence).join('\n');

const md = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkRehype).use(rehypeKatex, { strict: 'ignore', throwOnError: false } as never);

/** Les erreurs KaTeX d'un texte Markdown, telles que le site les afficherait (en rouge). */
function katexErrors(text: string): string[] {
  const errs: string[] = [];
  // KaTeX prévient sur la console quand un caractère n'existe pas dans ses polices (€, µ…) : il s'affiche mal.
  const warn = console.warn;
  console.warn = (...a: unknown[]) => { errs.push(`caractère absent des polices KaTeX (${String(a[0]).replace(/^No character metrics for '(.)'.*/, '$1')})`); };
  let tree: any;
  try { tree = md.runSync(md.parse(normalizeMath(text))); } finally { console.warn = warn; }
  const walk = (n: any) => {
    if (n.type === 'element' && (n.properties?.className ?? []).includes('katex-error')) errs.push(String(n.properties?.title ?? 'erreur KaTeX'));
    for (const c of n.children ?? []) walk(c);
  };
  walk(tree);
  return errs;
}

const CALLOUTS = new Set(['formule', 'retenir', 'astuce', 'attention', 'exemple', 'definition', 'methode']);
// Mots dont l'extraction PDF a perdu la ligature « fi », « ff », « fl » : jamais dans un texte rédigé (seulement dans les citations).
const LIGATURE = /\b(dénit|dénir|dénition|dénie|eet|eets|eectu\w*|dicile|diciles|diculté\w*|ecace\w*|exible|exibilité|spécier|spécique|spéciques|modier|modié\w*|modication\w*|notier|notié\w*|notication\w*|achage|acher|ache|susant\w*|diérent\w*|diérence\w*|gure|chier|chiers|nalement|inni\w*|vérier|vérié\w*|vérication\w*|simplier|simplié\w*|uniée|ore|orent|orir|réexi\w*|conit\w*|uidité)\b/i;
const PLACEHOLDER = /\b(TODO|FIXME|XXX|lorem ipsum)\b|\?\?\?|à compléter|\[\.\.\.\]/i;
const DOUBLED = /\b(le|la|les|de|des|du|un|une|et|est|en|à|que|qui|pour|dans|par|sur|il|elle|on|ce|se|ne|pas|plus|au|aux|the|a|of|to|is)\s+\1\b/i;

const chapterIds = new Set(cat.chapters.map((c) => c.id));
const exerciseIds = new Set(cat.exercises.keys());
const paperIds = new Set(cat.papers.map((p) => p.id));
const labIds = new Set(cat.labs.map((l) => l.id));
const subjectIds = new Set(cat.subjects.map((s) => s.id));

/** Tous les contrôles de texte, sur une chaîne affichée en Markdown. */
function text(where: string, s: string | undefined, opts: { markdown?: boolean } = {}) {
  if (!s) return;
  const markdown = opts.markdown ?? true;
  if (markdown) {
    try {
      // Un caractère absent des polices KaTeX (€…) s'affiche quand même, avec la police du système : à relire, pas une erreur.
      for (const e of katexErrors(s)) add(e.startsWith('caractère absent') ? 'relire' : 'erreur', where, `formule : ${e.replace(/\s+/g, ' ').slice(0, 160)}`);
    } catch (e) {
      add('erreur', where, `Markdown illisible : ${(e as Error).message}`);
    }
    // Un bloc peut s'ouvrir après une puce ou un numéro de liste (« 2. ```java »).
    const fences = (s.match(/^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?```/gm) ?? []).length;
    if (fences % 2) add('erreur', where, 'bloc de code ``` non refermé');
    for (const m of s.matchAll(/^[ \t]*>\s*\[!([a-zA-Z]+)\]/gm)) if (!CALLOUTS.has(m[1]!.toLowerCase())) add('erreur', where, `encadré inconnu [!${m[1]}]`);
    for (const m of s.matchAll(/\]\((\/[^)\s#?]+)/g)) {
      const p = m[1]!.split('/').filter(Boolean);
      const bad = (p[0] === 'chapitres' && !chapterIds.has(p[1]!)) || (p[0] === 'exercices' && !exerciseIds.has(p[1]!))
        || (p[0] === 'examens' && p[1] !== 'qcm' && !paperIds.has(p[1]!)) || (p[0] === 'labos' && p[1] && !labIds.has(p[1]))
        || (p[0] === 'matieres' && p[1] && !subjectIds.has(p[1]));
      if (bad) add('erreur', where, `lien interne cassé : ${m[1]}`);
    }
    // Un « $ » seul hors code, sur une ligne, laisse une formule ouverte.
    const prose = s.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '').replace(/\\\$/g, '');
    for (const line of prose.split('\n')) {
      const singles = line.replace(/\$\$/g, '').match(/\$/g)?.length ?? 0;
      if (singles % 2) add('relire', where, `nombre impair de « $ » : ${line.trim().slice(0, 100)}`);
    }
  }
  const plain = s.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '').replace(/\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, '');
  const lig = LIGATURE.exec(plain);
  if (lig) add('erreur', where, `mot abîmé (ligature perdue) : « ${lig[0]} »`);
  const ph = PLACEHOLDER.exec(plain);
  if (ph) add('relire', where, `texte en chantier : « ${ph[0]} »`);
  const dbl = DOUBLED.exec(plain);
  if (dbl && !/\b(nous nous|vous vous)\b/i.test(dbl[0])) add('relire', where, `mot doublé : « ${dbl[0]} »`);
  if (/�|Ã©|Ã¨|â€/.test(s)) add('erreur', where, 'caractère mal encodé');
  const openG = (plain.match(/«/g) ?? []).length, closeG = (plain.match(/»/g) ?? []).length;
  if (openG !== closeG) add('relire', where, `guillemets « » déséquilibrés (${openG} / ${closeG})`);
}

function tasks(where: string, list: any[]) {
  for (const t of list) {
    const w = `${where} › tâche ${t.id}`;
    text(w, t.prompt);
    text(w, t.explain);
    if (t.type === 'choice') {
      if (new Set(t.choices.map((c: string) => c.trim().toLowerCase())).size !== t.choices.length) add('erreur', w, 'deux choix identiques');
      if (t.answers.length === t.choices.length) add('relire', w, 'toutes les réponses sont justes');
      t.choices.forEach((c: string, i: number) => text(`${w} › choix ${i + 1}`, c));
    }
    if (t.type === 'fill') {
      t.blanks.forEach((b: any, i: number) => {
        if (b.options && new Set(b.options.map((o: string) => o.replace(/\s+/g, ''))).size !== b.options.length) add('erreur', w, `trou ${i + 1} : options en double`);
        if (b.answers.some((a: string) => !a.trim())) add('erreur', w, `trou ${i + 1} : réponse vide`);
      });
    }
    if (t.type === 'match') {
      for (const p of t.pairs) if (p.left.trim().toLowerCase() === p.right.trim().toLowerCase()) add('erreur', w, `paire qui se donne elle-même : ${p.left}`);
      const rights = new Set(t.pairs.map((p: any) => p.right));
      if (rights.size === 1 && t.pairs.length > 1) add('relire', w, 'toutes les paires ont la même réponse');
    }
    if (t.type === 'order' && t.items.length < 3) add('relire', w, 'puzzle de moins de 3 lignes');
  }
}

/* ── Fiches ── */
for (const ch of cat.chapters) {
  text(`${ch.id} › titre`, ch.title, { markdown: false });
  text(`${ch.id} › résumé`, ch.abstract);
  ch.objectives.forEach((o, i) => text(`${ch.id} › objectif ${i + 1}`, o));
  const titles = new Map<string, number>();
  for (const s of ch.sections) {
    const w = `${ch.id}#${s.id}`;
    titles.set(s.title, (titles.get(s.title) ?? 0) + 1);
    text(`${w} › titre`, s.title, { markdown: false });
    text(w, s.body);
    if (s.body.trim().length < 40) add('relire', w, 'section presque vide');
  }
  for (const [t, n] of titles) if (n > 1) add('erreur', ch.id, `titre de section en double : « ${t} »`);

  for (const q of ch.questions) {
    const w = q.id;
    text(w, q.prompt);
    text(`${w} › explication`, q.explanation);
    if (q.type === 'mcq' || q.type === 'multi') {
      if (new Set(q.choices.map((c) => c.trim().toLowerCase())).size !== q.choices.length) add('erreur', w, 'deux choix identiques');
      q.choices.forEach((c, i) => text(`${w} › choix ${i + 1}`, c));
      if (q.type === 'multi' && q.answers.length === q.choices.length) add('relire', w, 'toutes les réponses sont justes');
      if (q.type === 'multi' && new Set(q.answers).size !== q.answers.length) add('erreur', w, 'réponse en double');
    }
    if (q.type === 'cloze' && !q.prompt.includes('___')) add('erreur', w, 'question à trou sans « ___ »');
    if (q.type === 'numeric' && !Number.isFinite(q.answer)) add('erreur', w, 'réponse numérique invalide');
  }

  for (const x of ch.exercises) {
    const w = x.id;
    text(`${w} › titre`, x.title, { markdown: false });
    text(`${w} › énoncé`, x.statement);
    text(`${w} › solution`, x.solution);
    text(`${w} › explication`, x.explanation);
    text(`${w} › final`, x.final);
    x.hints.forEach((h, i) => text(`${w} › indice ${i + 1}`, h));
    x.aids.forEach((a, i) => text(`${w} › aide ${i + 1}`, a.body));
    for (const g of x.guide) g.steps.forEach((s, i) => { text(`${w} › guide ${g.q}.${i + 1}`, s.do); text(`${w} › guide ${g.q}.${i + 1} (contrôle)`, s.check); });
    tasks(w, x.tasks);
    if (x.solution.trim().length < 30) add('relire', w, 'solution très courte');
    if (x.teacherSolution && !x.teacherSource) add('erreur', w, 'corrigé du prof sans fichier source');
    if (x.trust === 'officiel' && !x.teacherSolution && !x.src.some((r) => /corrig/i.test(r.file))) add('relire', w, 'trust « officiel » sans corrigé du prof ni PDF de corrigé');
  }
}

/* Questions dont l'énoncé apparaît deux fois dans la même matière. */
{
  const seen = new Map<string, string>();
  for (const q of cat.questions.values()) {
    const k = `${q.subjectId}|${q.prompt.trim().toLowerCase().replace(/\s+/g, ' ')}`;
    if (seen.has(k)) add('relire', q.id, `même énoncé que ${seen.get(k)}`);
    else seen.set(k, q.id);
  }
}

/* ── Examens blancs et annales ── */
for (const p of cat.papers) {
  text(`${p.id} › intro`, p.intro);
  let total = 0;
  for (const part of p.parts) {
    text(`${p.id} › ${part.title}`, part.intro);
    for (const q of part.questions) {
      const w = `${p.id}/${q.id}`;
      total += q.points;
      text(w, q.prompt);
      text(`${w} › corrigé`, q.answer);
      q.grading.forEach((g, i) => text(`${w} › barème ${i + 1}`, g));
      q.aids.forEach((a, i) => text(`${w} › aide ${i + 1}`, a.body));
      tasks(w, q.tasks);
      // Barème détaillé : la somme des « n pt » doit faire les points de la question.
      const pts = q.grading.map((g) => /^\s*([0-9]+(?:[.,][0-9]+)?)\s*pts?\b/i.exec(g)?.[1]).filter((x): x is string => !!x).map((x) => Number(x.replace(',', '.')));
      if (pts.length === q.grading.length && pts.length > 1) {
        const sum = pts.reduce((a, b) => a + b, 0);
        if (Math.abs(sum - q.points) > 1e-6) add('relire', w, `barème détaillé = ${sum} pt, question notée ${q.points} pt`);
      }
    }
  }
  if (p.kind === 'blanc' && Math.abs(total - 20) > 1e-6) add('erreur', p.id, `examen blanc noté sur ${total}, pas sur 20`);
}

/* ── Atelier UML ── */
for (const n of cat.umlNotions) {
  text(`uml notion ${n.id}`, n.body);
  text(`uml notion ${n.id} › quand`, n.when);
  n.pitfalls.forEach((x, i) => text(`uml notion ${n.id} › piège ${i + 1}`, x));
  tasks(`uml notion ${n.id}`, n.tasks);
}
for (const u of cat.umlPatterns) {
  text(`uml ${u.id} › intention`, u.intent);
  for (const d of u.diagrams) {
    text(`uml ${u.id}#${d.id} › notes`, d.notes);
    for (const [k, v] of Object.entries(d.why)) text(`uml ${u.id}#${d.id} › why ${k}`, v);
    d.walk.forEach((s, i) => text(`uml ${u.id}#${d.id} › étape ${i + 1}`, s.say));
  }
}

/* ── Rapport ── */
const errors = out.filter((f) => f.level === 'erreur');
const reread = out.filter((f) => f.level === 'relire');
const group = (list: typeof out) => {
  const by = new Map<string, string[]>();
  for (const f of list) by.set(f.msg.replace(/ : .*$/, ''), [...(by.get(f.msg.replace(/ : .*$/, '')) ?? []), `${f.where} — ${f.msg}`]);
  return by;
};
for (const [title, list] of [['ERREURS', errors], ['À RELIRE', reread]] as const) {
  console.log(`\n=== ${title} (${list.length}) ===`);
  for (const [kind, lines] of group(list)) {
    console.log(`\n-- ${kind} (${lines.length})`);
    for (const l of lines) console.log(`  ${l}`);
  }
}
console.log(`\n${errors.length} erreur(s), ${reread.length} point(s) à relire.`);
process.exit(errors.length ? 1 : 0);
