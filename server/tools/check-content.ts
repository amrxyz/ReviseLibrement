/**
 * npm run content:check
 * Valide le schéma du contenu ET sa traçabilité (pages et citations). Code de sortie 1 en cas d'erreur.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { loadCatalog } from '../src/content/catalog.ts';
import { verifyCatalog } from '../src/content/verify.ts';
import { readCache, readManifest } from '../src/sources/cache.ts';
import { edgeKey, layoutUml, parseUml } from '../../web/src/uml.ts';
import { resolveKey, walkVisible } from '../../web/src/umlPractice.ts';

const cat = loadCatalog();
const { findings, coverage } = verifyCatalog(cat, readCache);

/* Les corrigés marqués « calcul » doivent avoir une vérification numérique qui passe (server/verify/*.ts). */
const registry: Record<string, () => void> = {};
for (const f of readdirSync(new URL('../verify/', import.meta.url))) {
  if (f.endsWith('.ts')) Object.assign(registry, ((await import(`../verify/${f}`)) as { checks: Record<string, () => void> }).checks);
}
for (const x of cat.exercises.values()) {
  if (x.trust !== 'calcul') continue;
  const check = registry[x.id];
  if (!check) {
    findings.push({ level: 'error', where: x.id, msg: 'trust « calcul » sans vérification numérique (server/verify)' });
    continue;
  }
  try {
    check();
  } catch (e) {
    findings.push({ level: 'error', where: x.id, msg: `vérification numérique échouée : ${(e as Error).message}` });
  }
}
for (const id of Object.keys(registry)) {
  if (!cat.exercises.has(id)) findings.push({ level: 'warn', where: id, msg: 'vérification numérique orpheline (aucun exercice avec cet identifiant)' });
}

/* Labos : chaque labo du catalogue a son composant dans web/src/labs/registry.ts, et sert dans une fiche. */
{
  const registryFile = new URL('../../web/src/labs/registry.ts', import.meta.url);
  const components = existsSync(registryFile)
    ? new Set([...readFileSync(registryFile, 'utf8').matchAll(/^\s*'([a-z0-9-]+)':\s*\(\)\s*=>\s*import\(/gm)].map((m) => m[1]!))
    : new Set<string>();
  for (const lab of cat.labs) {
    if (!components.has(lab.id)) findings.push({ level: 'error', where: `labo ${lab.id}`, msg: 'aucun composant dans web/src/labs/registry.ts' });
    if (!cat.labPlacements.has(lab.id)) findings.push({ level: 'warn', where: `labo ${lab.id}`, msg: "n'est inséré dans aucune fiche" });
  }
  for (const id of components) if (!cat.labById.has(id)) findings.push({ level: 'error', where: `labo ${id}`, msg: 'composant sans entrée dans content/labs/catalog.yaml' });
}

/* Diagrammes UML : chaque bloc ```uml doit se lire (syntaxe de web/src/uml.ts), sinon l'étudiant verrait un cadre d'erreur. */
{
  const scan = (where: string, node: unknown): void => {
    if (typeof node === 'string') {
      for (const m of node.matchAll(/```uml\n([\s\S]*?)```/g)) {
        try {
          layoutUml(parseUml(m[1]!));
        } catch (e) {
          findings.push({ level: 'error', where, msg: (e as Error).message });
        }
      }
    } else if (Array.isArray(node)) node.forEach((x) => scan(where, x));
    else if (node && typeof node === 'object') for (const v of Object.values(node)) scan(where, v);
  };
  for (const ch of cat.chapters) scan(ch.id, ch);
  for (const p of cat.papers) scan(p.id, p);
  for (const n of cat.umlNotions) scan(`uml notion ${n.id}`, n);
}

/* Blocs « umlref pattern/diagramme » et « umlpattern pattern » des fiches : ils doivent viser un diagramme de l'atelier qui existe. */
for (const ch of cat.chapters) {
  for (const sec of ch.sections) {
    for (const m of sec.body.matchAll(/```umlref\n\s*([a-z0-9-]+)\/([a-z0-9-]+)\s*\n\s*```/g)) {
      const u = cat.umlPatternById.get(m[1]!);
      if (!u || !u.diagrams.some((d) => d.id === m[2])) findings.push({ level: 'error', where: `${ch.id}#${sec.id}`, msg: `umlref : diagramme inconnu « ${m[1]}/${m[2]} »` });
    }
    for (const m of sec.body.matchAll(/```umlpattern\n\s*([a-z0-9-]+)\s*\n\s*```/g)) {
      if (!cat.umlPatternById.has(m[1]!)) findings.push({ level: 'error', where: `${ch.id}#${sec.id}`, msg: `umlpattern : pattern inconnu « ${m[1]} »` });
    }
  }
}

/*
 * Pratique UML des patterns : le diagramme de référence se lit, chaque clé (pourquoi, variantes, étapes) désigne un élément
 * qui existe, la construction guidée finit par montrer tout le diagramme, et une classe piège n'est pas une vraie classe.
 */
for (const u of cat.umlPatterns) {
  for (const d of u.diagrams) {
    const where = `uml ${u.id}#${d.id}`;
    let ref: ReturnType<typeof parseUml>;
    try {
      ref = parseUml(d.uml);
      layoutUml(ref);
    } catch (e) {
      findings.push({ level: 'error', where, msg: (e as Error).message });
      continue;
    }
    for (const k of Object.keys(d.why)) if (!resolveKey(ref, k)) findings.push({ level: 'error', where, msg: `why : « ${k} » ne désigne ni une classe ni une relation du diagramme` });
    for (const a of d.accept) {
      if ('edge' in a) {
        if (!resolveKey(ref, a.edge)) findings.push({ level: 'error', where, msg: `accept : relation inconnue « ${a.edge} »` });
        for (const l of a.alt) {
          try { parseUml(l); } catch (e) { findings.push({ level: 'error', where, msg: `accept : ${(e as Error).message}` }); }
        }
      } else if (!ref.nodes.some((n) => n.id === a.node)) findings.push({ level: 'error', where, msg: `accept : classe inconnue « ${a.node} »` });
    }
    for (const x of d.distractors) if (ref.nodes.some((n) => n.id === x)) findings.push({ level: 'error', where, msg: `distractors : « ${x} » est une vraie classe du diagramme` });
    if (d.walk.length) {
      for (const [i, s] of d.walk.entries()) for (const a of s.add) if (!resolveKey(ref, a)) findings.push({ level: 'error', where, msg: `walk ${i + 1} : « ${a} » ne désigne rien` });
      const seen = walkVisible(ref, d.walk, d.walk.length);
      const lostN = ref.nodes.filter((n) => !seen.nodes.has(n.id)).map((n) => n.id);
      const lostE = ref.edges.filter((_, i) => !seen.edges.has(i)).map((e) => edgeKey(e));
      if (lostN.length || lostE.length) findings.push({ level: 'error', where, msg: `walk : la construction guidée ne montre jamais ${[...lostN, ...lostE].join(', ')}` });
    }
    const unexplained = ref.edges.filter((e) => !d.why[edgeKey(e)]).length;
    if (unexplained) findings.push({ level: 'warn', where, msg: `${unexplained} relation(s) sans « why »` });
    if (d.view === 'td' && !d.teacherSource && d.origin === 'corrige') findings.push({ level: 'error', where, msg: 'diagramme tiré du corrigé sans teacherSource' });
  }
}

/* « Où est le cours ? » : chaque renvoi d'exercice doit viser une section d'une fiche de cours de la même matière, qui cite une page du PDF. */
for (const ch of cat.chapters) {
  for (const ex of ch.exercises) {
    for (const n of ex.needs) {
      const target = cat.chapterById.get(n.chapter);
      const sec = target?.sections.find((s) => s.id === n.section);
      if (!target) findings.push({ level: 'error', where: ex.id, msg: `needs : chapitre inconnu « ${n.chapter} »` });
      else if (target.subject !== ch.subject) findings.push({ level: 'error', where: ex.id, msg: `needs : « ${n.chapter} » est d'une autre matière` });
      else if (target.kind !== 'cours') findings.push({ level: 'error', where: ex.id, msg: `needs : « ${n.chapter} » n'est pas une fiche de cours` });
      else if (!sec) findings.push({ level: 'error', where: ex.id, msg: `needs : section inconnue « ${n.chapter}#${n.section} »` });
    }
    if (ex.needs.length > 0 && ch.kind === 'cours') findings.push({ level: 'warn', where: ex.id, msg: "needs : réservé aux exercices de TD et de TP" });
  }
}

/* Annales : chaque « où est le cours » d'une question vise une section existante, ou une page d'un PDF connu de la matière. */
for (const p of cat.papers) {
  const manifest = readManifest()?.subjects[p.subject];
  const known = new Set(manifest?.files.map((f) => f.path) ?? []);
  for (const part of p.parts) for (const q of part.questions) for (const n of q.needs) {
    const where = `${p.id}/${q.id}`;
    if ('file' in n) {
      if (manifest && !known.has(n.file)) findings.push({ level: 'error', where, msg: `needs : PDF absent de l'inventaire des supports « ${n.file} »` });
      if (n.to !== undefined && n.to < n.page) findings.push({ level: 'error', where, msg: `needs : pages ${n.page}-${n.to} à l'envers` });
      continue;
    }
    const target = cat.chapterById.get(n.chapter);
    if (!target) findings.push({ level: 'error', where, msg: `needs : chapitre inconnu « ${n.chapter} »` });
    else if (target.subject !== p.subject) findings.push({ level: 'error', where, msg: `needs : « ${n.chapter} » est d'une autre matière` });
    else if (!target.sections.some((s) => s.id === n.section)) findings.push({ level: 'error', where, msg: `needs : section inconnue « ${n.chapter}#${n.section} »` });
  }
}

/* Examens blancs : un sujet se note sur 20, comme le partiel. */
for (const p of cat.papers) {
  const total = p.parts.reduce((n, part) => n + part.questions.reduce((m, q) => m + q.points, 0), 0);
  // Une annale garde le barème de son année (souvent sur 20, parfois non) ; un sujet blanc est toujours sur 20.
  if (p.kind === 'blanc' && Math.abs(total - 20) > 1e-9) findings.push({ level: 'error', where: p.id, msg: `barème total ${total} au lieu de 20` });
  if (p.kind === 'annale' && p.annale) {
    const subject = cat.subjectById.get(p.subject);
    const manifest = readManifest()?.subjects[p.subject];
    const known = new Set(manifest?.files.map((f) => f.path) ?? []);
    for (const f of [p.annale.file, p.annale.correctionFile]) {
      if (f && manifest && !known.has(f)) findings.push({ level: 'warn', where: p.id, msg: `fichier d'annale absent de l'inventaire des supports : ${f} (npm run ingest)` });
    }
    if (!subject?.sourceDir) findings.push({ level: 'warn', where: p.id, msg: "la matière n'a pas de dossier source : le sujet d'origine ne pourra pas s'ouvrir" });
    if (p.annale.correction === 'officielle' && !p.annale.correctionFile) findings.push({ level: 'warn', where: p.id, msg: "correction « officielle » sans correctionFile (le corrigé du prof n'est pas citable)" });
  }
}

const errors = findings.filter((f) => f.level === 'error');
const warns = findings.filter((f) => f.level === 'warn');

for (const f of [...errors, ...warns]) console.log(`${f.level === 'error' ? 'ERREUR ' : 'avert. '} ${f.where}: ${f.msg}`);

console.log('\nMatière           éléments  sourcés  pages citées / total   origines');
for (const c of coverage) {
  const origins = Object.entries(c.byOrigin).map(([k, v]) => `${k}:${v}`).join(' ');
  console.log(`${c.subject.padEnd(16)} ${String(c.items).padStart(8)} ${String(c.cited).padStart(8)}   ${String(c.pagesCited).padStart(5)} / ${String(c.pagesTotal).padEnd(5)}          ${origins}`);
}
console.log(`\n${cat.subjects.length} matières · ${cat.chapters.length} chapitres · ${cat.questions.size} questions · ${cat.exercises.size} exercices · ${cat.labs.length} labos · ${cat.papers.length} examens blancs`);
console.log(errors.length ? `✗ ${errors.length} erreur(s), ${warns.length} avertissement(s)` : `✓ 0 erreur, ${warns.length} avertissement(s)`);
process.exit(errors.length ? 1 : 0);
