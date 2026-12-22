import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { config } from '../config.ts';
import { datesOf, type Journal } from './journal.ts';
import { Chapter, Express, Lab, Paper, Subject, UmlNotion, UmlPattern, Walkthrough, type Exercise, type Question } from './schema.ts';

export interface ExerciseItem extends Exercise { kind: 'exercise'; chapterId: string; subjectId: string }
export type QuestionItem = Question & { chapterId: string; subjectId: string };
/** Endroit où une fiche insère un labo : la section qui contient le bloc « lab ». */
export interface LabPlacement { chapterId: string; sectionId: string }

export interface Catalog {
  subjects: Subject[];
  subjectById: Map<string, Subject>;
  chapters: Chapter[];
  chapterById: Map<string, Chapter>;
  chaptersBySubject: Map<string, Chapter[]>;
  exercises: Map<string, ExerciseItem>;
  questions: Map<string, QuestionItem>;
  labs: Lab[];
  labById: Map<string, Lab>;
  /** Pour chaque labo, les sections qui l'insèrent (dans l'ordre des fiches). */
  labPlacements: Map<string, LabPlacement[]>;
  /** Examens blancs rédigés, par matière puis par identifiant. */
  papers: Paper[];
  paperById: Map<string, Paper>;
  /** Pratique UML des design patterns (`content/uml/pattern-*.yaml`), dans l'ordre du cours. */
  umlPatterns: UmlPattern[];
  umlPatternById: Map<string, UmlPattern>;
  /** Notions clés du diagramme de classes (`content/uml/notions.yaml`). */
  umlNotions: UmlNotion[];
  /** QCM « Spécial examen », par matière (`content/express/<matière>.yaml`). */
  express: Map<string, Express>;
  /** Exercices d'annales pas à pas, par matière (`content/pas-a-pas/<matière>-*.yaml`, un fichier par sujet). */
  walkthroughs: Map<string, Walkthrough>;
  /** Journal des ajouts : clé → date d'apparition sur le site ('' : antérieur au journal) ; null sans journal. */
  added: Map<string, string> | null;
  /** Problèmes rencontrés au chargement (fichier invalide, doublon…). Vide = contenu sain. */
  problems: string[];
}

/**
 * Sur Cloudflare il n'y a pas de disque : `scripts/build-worker-bundle.mjs` précompile tous les
 * YAML en objets, rangés par chemin relatif (« subjects/maths.yaml », « maths/01-intro.yaml »).
 */
let bundled: Record<string, unknown> | null = null;
let current: Catalog | null = null;
export function useContentBundle(files: Record<string, unknown> | null): void {
  bundled = files;
  current = null;
}

function readYaml(file: string): unknown {
  return parse(readFileSync(file, 'utf8'));
}

/** Noms des fichiers .yaml d'un sous-dossier du contenu (triés), ou null s'il n'existe pas. */
function listYaml(dir: string, sub: string): string[] | null {
  if (bundled) {
    const prefix = `${sub}/`;
    const names = Object.keys(bundled).filter((k) => k.startsWith(prefix) && k.endsWith('.yaml')).map((k) => k.slice(prefix.length));
    return names.length ? names.sort() : null;
  }
  const d = join(dir, sub);
  if (!existsSync(d) || !statSync(d).isDirectory()) return null;
  return readdirSync(d).filter((n) => n.endsWith('.yaml')).sort();
}

function readEntry(dir: string, rel: string): unknown {
  return bundled ? bundled[rel] : readYaml(join(dir, rel));
}

export function loadCatalog(dir = config.contentDir): Catalog {
  const problems: string[] = [];
  const subjects: Subject[] = [];
  const chapters: Chapter[] = [];

  const subjectFiles = listYaml(dir, 'subjects');
  if (subjectFiles) {
    for (const f of subjectFiles) {
      const res = Subject.safeParse(readEntry(dir, `subjects/${f}`));
      if (res.success) subjects.push(res.data);
      else problems.push(`subjects/${f}: ${res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' ; ')}`);
    }
  }
  subjects.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const subjectById = new Map(subjects.map((s) => [s.id, s]));

  for (const s of subjects) {
    const files = listYaml(dir, s.id);
    if (!files) continue;
    for (const f of files) {
      const rel = `${s.id}/${f}`;
      let raw: unknown;
      try {
        raw = readEntry(dir, rel);
      } catch (e) {
        problems.push(`${rel}: YAML invalide — ${(e as Error).message.split('\n')[0]}`);
        continue;
      }
      const res = Chapter.safeParse(raw);
      if (!res.success) {
        problems.push(`${rel}: ${res.error.issues.slice(0, 6).map((i) => `${i.path.join('.')}: ${i.message}`).join(' ; ')}`);
        continue;
      }
      if (res.data.subject !== s.id) {
        problems.push(`${rel}: « subject » vaut ${res.data.subject}, attendu ${s.id}`);
        continue;
      }
      if (!res.data.id.startsWith(`${s.id}.`)) {
        problems.push(`${rel}: l'identifiant du chapitre doit commencer par « ${s.id}. »`);
        continue;
      }
      chapters.push(res.data);
    }
  }
  chapters.sort((a, b) => a.subject.localeCompare(b.subject) || a.order - b.order);

  const chapterById = new Map<string, Chapter>();
  const chaptersBySubject = new Map<string, Chapter[]>();
  const exercises = new Map<string, ExerciseItem>();
  const questions = new Map<string, QuestionItem>();
  const seen = new Set<string>();
  const claim = (id: string, where: string): boolean => {
    if (seen.has(id)) {
      problems.push(`${where}: identifiant en double « ${id} »`);
      return false;
    }
    seen.add(id);
    return true;
  };

  for (const ch of chapters) {
    if (!claim(ch.id, ch.id)) continue;
    chapterById.set(ch.id, ch);
    const list = chaptersBySubject.get(ch.subject) ?? [];
    list.push(ch);
    chaptersBySubject.set(ch.subject, list);
    const base = { chapterId: ch.id, subjectId: ch.subject };
    for (const x of ch.exercises) if (claim(x.id, ch.id)) exercises.set(x.id, { ...x, kind: 'exercise', ...base });
    for (const q of ch.questions) {
      if (!claim(q.id, ch.id)) continue;
      if (q.type === 'mcq' && q.answer >= q.choices.length) problems.push(`${q.id}: « answer » hors des choix`);
      if (q.type === 'multi' && q.answers.some((a) => a >= q.choices.length)) problems.push(`${q.id}: « answers » hors des choix`);
      questions.set(q.id, { ...q, ...base });
    }
  }

  for (const ch of chapters) {
    for (const id of [...ch.examExercises, ...ch.supportExercises]) {
      if (exercises.get(id)?.subjectId !== ch.subject) problems.push(`${ch.id}: exercice inconnu dans sa matière « ${id} »`);
    }
  }

  const labs: Lab[] = [];
  for (const f of listYaml(dir, 'labs') ?? []) {
    const raw = readEntry(dir, `labs/${f}`) as { labs?: unknown[] } | null;
    for (const [i, entry] of (raw?.labs ?? []).entries()) {
      const res = Lab.safeParse(entry);
      if (!res.success) {
        problems.push(`labs/${f} #${i + 1}: ${res.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join(' ; ')}`);
        continue;
      }
      if (!subjectById.has(res.data.subject)) problems.push(`labs/${f}: ${res.data.id} — matière inconnue « ${res.data.subject} »`);
      if (labs.some((l) => l.id === res.data.id)) problems.push(`labs/${f}: labo en double « ${res.data.id} »`);
      else labs.push(res.data);
    }
  }
  const labById = new Map(labs.map((l) => [l.id, l]));
  const labPlacements = new Map<string, LabPlacement[]>();
  for (const ch of chapters) {
    for (const sec of ch.sections) {
      for (const id of labRefs(sec.body)) {
        if (!labById.has(id)) {
          problems.push(`${ch.id}#${sec.id}: labo inconnu « ${id} » (absent de content/labs/)`);
          continue;
        }
        const list = labPlacements.get(id) ?? [];
        list.push({ chapterId: ch.id, sectionId: sec.id });
        labPlacements.set(id, list);
      }
    }
  }

  const papers: Paper[] = [];
  for (const f of listYaml(dir, 'examens') ?? []) {
    let raw: unknown;
    try {
      raw = readEntry(dir, `examens/${f}`);
    } catch (e) {
      problems.push(`examens/${f}: YAML invalide — ${(e as Error).message.split('\n')[0]}`);
      continue;
    }
    const res = Paper.safeParse(raw);
    if (!res.success) {
      problems.push(`examens/${f}: ${res.error.issues.slice(0, 6).map((x) => `${x.path.join('.')}: ${x.message}`).join(' ; ')}`);
      continue;
    }
    const p = res.data;
    if (!subjectById.has(p.subject)) problems.push(`examens/${f}: matière inconnue « ${p.subject} »`);
    if (!p.id.startsWith(`${p.subject}.`)) problems.push(`examens/${f}: l'identifiant doit commencer par « ${p.subject}. »`);
    if (papers.some((x) => x.id === p.id) || seen.has(p.id)) problems.push(`examens/${f}: identifiant en double « ${p.id} »`);
    const qids = new Set<string>();
    for (const part of p.parts) {
      for (const q of part.questions) {
        if (qids.has(q.id)) problems.push(`${p.id}: question en double « ${q.id} »`);
        qids.add(q.id);
        for (const r of q.refs) {
          const ch = chapterById.get(r.chapter);
          if (!ch) problems.push(`${p.id}/${q.id}: renvoi vers une fiche inconnue « ${r.chapter} »`);
          else if (r.section && !ch.sections.some((s) => s.id === r.section)) problems.push(`${p.id}/${q.id}: section inconnue « ${r.chapter}#${r.section} »`);
        }
      }
    }
    papers.push(p);
  }
  papers.sort((a, b) => a.subject.localeCompare(b.subject) || a.id.localeCompare(b.id));
  const paperById = new Map(papers.map((p) => [p.id, p]));

  const umlPatterns: UmlPattern[] = [];
  const umlNotions: UmlNotion[] = [];
  for (const f of listYaml(dir, 'uml') ?? []) {
    let raw: unknown;
    try {
      raw = readEntry(dir, `uml/${f}`);
    } catch (e) {
      problems.push(`uml/${f}: YAML invalide — ${(e as Error).message.split('\n')[0]}`);
      continue;
    }
    if (f === 'notions.yaml') {
      for (const [i, entry] of ((raw as { notions?: unknown[] } | null)?.notions ?? []).entries()) {
        const res = UmlNotion.safeParse(entry);
        if (!res.success) problems.push(`uml/${f} #${i + 1}: ${res.error.issues.slice(0, 6).map((x) => `${x.path.join('.')}: ${x.message}`).join(' ; ')}`);
        else if (umlNotions.some((n) => n.id === res.data.id)) problems.push(`uml/${f}: notion en double « ${res.data.id} »`);
        else umlNotions.push(res.data);
      }
      continue;
    }
    const res = UmlPattern.safeParse(raw);
    if (!res.success) {
      problems.push(`uml/${f}: ${res.error.issues.slice(0, 6).map((x) => `${x.path.join('.')}: ${x.message}`).join(' ; ')}`);
      continue;
    }
    const u = res.data;
    if (!subjectById.has(u.subject)) problems.push(`uml/${f}: matière inconnue « ${u.subject} »`);
    const ch = chapterById.get(u.chapter);
    if (!ch) problems.push(`uml/${f}: fiche inconnue « ${u.chapter} »`);
    else if (u.section && !ch.sections.some((s) => s.id === u.section)) problems.push(`uml/${f}: section inconnue « ${u.chapter}#${u.section} »`);
    if (umlPatterns.some((x) => x.id === u.id)) problems.push(`uml/${f}: pattern en double « ${u.id} »`);
    else umlPatterns.push(u);
  }
  umlPatterns.sort((a, b) => a.order - b.order);
  for (const n of umlNotions) {
    for (const p of n.patterns) if (!umlPatterns.some((x) => x.id === p.pattern)) problems.push(`uml/notions.yaml: ${n.id} — pattern inconnu « ${p.pattern} »`);
  }
  const umlPatternById = new Map(umlPatterns.map((u) => [u.id, u]));

  const express = new Map<string, Express>();
  for (const f of listYaml(dir, 'express') ?? []) {
    let raw: unknown;
    try {
      raw = readEntry(dir, `express/${f}`);
    } catch (e) {
      problems.push(`express/${f}: YAML invalide — ${(e as Error).message.split('\n')[0]}`);
      continue;
    }
    const res = Express.safeParse(raw);
    if (!res.success) {
      problems.push(`express/${f}: ${res.error.issues.slice(0, 6).map((x) => `${x.path.join('.')}: ${x.message}`).join(' ; ')}`);
      continue;
    }
    const x = res.data;
    if (!subjectById.has(x.subject)) problems.push(`express/${f}: matière inconnue « ${x.subject} »`);
    const types = new Set(x.types.map((t) => t.id));
    const ids = new Set<string>();
    for (const ex of x.exercises) {
      const paper = paperById.get(ex.paper);
      if (!paper?.annale || paper.subject !== x.subject) problems.push(`express/${f}: ${ex.id} — annale inconnue « ${ex.paper} »`);
      for (const q of ex.questions) {
        const id = `${ex.id}.${q.id}`;
        if (ids.has(id)) problems.push(`express/${f}: question en double « ${id} »`);
        ids.add(id);
        if (!types.has(q.type)) problems.push(`express/${f}: ${id} — type inconnu « ${q.type} »`);
        if (new Set([q.ok, ...q.no]).size !== q.no.length + 1) problems.push(`express/${f}: ${id} — deux réponses identiques`);
      }
    }
    express.set(x.subject, x);
  }

  const walkthroughs = new Map<string, Walkthrough>();
  const walked = new Set<string>();
  for (const f of listYaml(dir, 'pas-a-pas') ?? []) {
    let raw: unknown;
    try {
      raw = readEntry(dir, `pas-a-pas/${f}`);
    } catch (e) {
      problems.push(`pas-a-pas/${f}: YAML invalide — ${(e as Error).message.split('\n')[0]}`);
      continue;
    }
    const res = Walkthrough.safeParse(raw);
    if (!res.success) {
      problems.push(`pas-a-pas/${f}: ${res.error.issues.slice(0, 6).map((x) => `${x.path.join('.')}: ${x.message}`).join(' ; ')}`);
      continue;
    }
    const g = res.data;
    // Les exercices pas à pas complètent le « Spécial examen » de la matière : sans lui, ils n'ont pas de page.
    if (!express.has(g.subject)) problems.push(`pas-a-pas/${f}: pas de QCM spécial examen pour « ${g.subject} »`);
    const once = (id: string) => {
      if (walked.has(`${g.subject}.${id}`)) problems.push(`pas-a-pas/${f}: identifiant en double « ${id} »`);
      walked.add(`${g.subject}.${id}`);
    };
    for (const ex of g.exercises) {
      once(ex.id);
      const paper = paperById.get(ex.paper);
      if (!paper?.annale || paper.subject !== g.subject) problems.push(`pas-a-pas/${f}: ${ex.id} — annale inconnue « ${ex.paper} »`);
      for (const q of ex.questions) {
        once(`${ex.id}.${q.id}`);
        for (const s of q.steps) {
          once(`${ex.id}.${q.id}.${s.id}`);
          if (new Set([s.ok, ...s.no.map((n) => n.a)]).size !== s.no.length + 1) problems.push(`pas-a-pas/${f}: ${ex.id}.${q.id}.${s.id} — deux réponses identiques`);
        }
      }
    }
    const before = walkthroughs.get(g.subject)?.exercises ?? [];
    walkthroughs.set(g.subject, { subject: g.subject, exercises: [...before, ...g.exercises] });
  }

  let added: Map<string, string> | null = null;
  if (listYaml(dir, 'journal')?.includes('ajouts.yaml')) {
    try {
      const raw = readEntry(dir, 'journal/ajouts.yaml') as Partial<Journal> | null;
      added = datesOf({ avant: raw?.avant ?? [], ajouts: raw?.ajouts ?? {} });
    } catch (e) {
      problems.push(`journal/ajouts.yaml: illisible — ${(e as Error).message.split('\n')[0]}`);
    }
  }

  return { subjects, subjectById, chapters, chapterById, chaptersBySubject, exercises, questions, labs, labById, labPlacements, papers, paperById, umlPatterns, umlPatternById, umlNotions, express, walkthroughs, added, problems };
}

/** Identifiants des labos insérés dans un texte : blocs de code dont la langue est « lab ». */
export function labRefs(body: string): string[] {
  return [...body.matchAll(/^[ \t]*```lab[ \t]*\r?\n[ \t]*([a-z0-9-]+)[ \t]*\r?\n[ \t]*```/gm)].map((m) => m[1]!);
}

export function catalog(): Catalog {
  current ??= loadCatalog();
  return current;
}
export function reloadCatalog(): Catalog {
  current = loadCatalog();
  return current;
}
