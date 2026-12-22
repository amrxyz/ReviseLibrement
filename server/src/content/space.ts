import { catalog } from './catalog.ts';
import { ficheLabel } from './label.ts';
import type { Chapter, Exercise, SourceRef } from './schema.ts';
import { all } from '../db.ts';
import { readManifest } from '../sources/cache.ts';

/**
 * L'espace d'une matière, rangé comme l'étudiant le cherche : le CM (avec sa fiche résumé), le TD (avec ses exercices),
 * les annales, et les exercices en plus (rattachés au TD qu'ils préparent), les QCM, les examens blancs.
 * Chaque CM et chaque TD porte le PDF d'origine du prof : on le devine aux pages que les fiches citent.
 */

export type SourceKind = 'cours' | 'td' | 'tp' | 'annale' | 'guide' | 'corrige' | 'autre';

/** Le type d'un PDF se devine à son nom (CM, TD, Labs, Annales…) : on ne demande rien à personne. */
export function sourceKind(path: string): SourceKind {
  const p = path.toLowerCase();
  if (/annale|exam|rattrap|sample/.test(p)) return 'annale';
  // Corrigé d'un TD (« Correction_B/… », « Corrigé TD2 ») : ce n'est pas un sujet.
  // Les dossiers « Correction_IA », « Correction_Gemini » ne sont pas des corrigés du prof : règles suivantes.
  if (/correction|corrig/.test(p) && !/gemini|correction_ia\b/.test(p)) return 'corrige';
  if (/(^|[\s/_-])(td|serie|série)s?[\s_-]?\d*([\s._-]|$)|exercice/.test(p)) return 'td';
  if (/(^|[\s/_-])(tp|labs?)\d*([\s./_-]|$)/.test(p)) return 'tp';
  if (/guide|r[ée]sum[ée]|commandes|aide|recapitulatif|récapitulatif/.test(p)) return 'guide';
  if (/(^|[\s/_-])(cm|cours|chapitre)\d*|^\d{2}\s|slides|\bcm\b/.test(p)) return 'cours';
  return 'autre';
}

export interface SpaceFile { path: string; title: string; pages: number; kind: SourceKind }
export interface SpacePdf { file: string; title: string; page: number }

export interface SpaceExercise {
  id: string; title: string; minutes: number; difficulty: 1 | 2 | 3;
  done: boolean; attempts: number;
  /** « Où est le cours ? » disponible. */
  hasHelp: boolean;
  /** L'enseignant a fourni un corrigé pour cet exercice. */
  teacherSolution: boolean;
  /** L'exercice appartient à une partie annoncée hors programme du DS. */
  horsDs: boolean;
  /** Ce qui, dans l'exercice, sort du programme du CM ; null s'il est au programme. */
  horsProgramme: string | null;
  /** Premier PDF d'origine de l'exercice (sujet d'annale ou de TD) pour l'ouvrir directement à droite. */
  pdf: SpacePdf | null;
}
export interface SpaceChapter {
  id: string; title: string; minutes: number; formulas: number;
  read: boolean;
  quiz: { total: number; correct: number; answered: number };
  horsDs: boolean;
}
export interface SpaceCm {
  id: string; label: string; title: string; chapters: SpaceChapter[];
  pdfs: SpacePdf[];
  state: 'done' | 'doing' | 'todo';
}
export interface SpaceTd {
  horsDs: boolean;
  id: string; kind: 'td' | 'tp'; label: string; title: string; abstract: string;
  /** Chapitre du cours dont relève ce TD ('' si la fiche n'en précise pas). */
  chapter: string;
  pdfs: SpacePdf[];
  /** Corrigés du prof en PDF (déclarés par la fiche du TD). */
  corrections: SpacePdf[];
  videos: number;
  exercises: SpaceExercise[];
  done: number;
  state: 'done' | 'doing' | 'todo';
}
export interface SpaceExtraGroup {
  /** Le TD (ou TP) que ces exercices préparent ; `null` s'il n'y en a pas après le cours concerné. */
  td: { id: string; label: string; title: string } | null;
  exercises: (SpaceExercise & { from: string })[];
}
/** Une notion de l'onglet « Réviser » : sa fiche PDF simple, ses vidéos, les exercices tombés (liens dans la fiche). */
export interface SpaceRevision {
  id: string; title: string; abstract: string; read: boolean;
  pdf: SpacePdf | null; videos: number;
  /** Les exercices d'examen liés à la notion (ils font l'avancement) ; `support` : pour s'entraîner avant, hors décompte. */
  exams: SpaceExercise[]; support: SpaceExercise[];
}
export interface SpaceQcm { chapterId: string; label: string; title: string; total: number; correct: number; answered: number; horsDs: boolean }
export interface SpaceResponse {
  cm: SpaceCm[];
  td: SpaceTd[];
  extras: SpaceExtraGroup[];
  qcm: SpaceQcm[];
  /** Onglet « Réviser » : une entrée par notion (vide : pas d'onglet). */
  revision: SpaceRevision[];
  /** PDF de la matière qu'aucune carte ne montre : CM / TD / annales, pour ne rien perdre. */
  files: { cm: SpaceFile[]; td: SpaceFile[]; annale: SpaceFile[] };
  /** Atelier UML : nombre de patterns à reproduire et de notions (0 et 0 : pas d'onglet « UML »). */
  uml: { patterns: number; notions: number };
}

const fileTitle = (path: string): string => (path.split('/').pop() ?? path).replace(/\.pdf$/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

/** Un CM montre les PDF de cours, un TD ceux de TD ou de TP : une fiche de cours cite parfois un sujet de TD, ce n'est pas son PDF. */
const forCm = (k: SourceKind): boolean => k !== 'td' && k !== 'tp' && k !== 'annale' && k !== 'corrige';
const forTd = (k: SourceKind): boolean => k !== 'cours' && k !== 'annale' && k !== 'guide' && k !== 'corrige';

/** Les PDF que cite un ensemble de références, du plus cité au moins cité, avec la première page citée. */
function topFiles(refs: SourceRef[], keep: (kind: SourceKind) => boolean, max = 2, minCites = 3): SpacePdf[] {
  const by = new Map<string, { n: number; page: number }>();
  for (const r of refs) {
    if (!keep(sourceKind(r.file))) continue;
    const cur = by.get(r.file);
    by.set(r.file, { n: (cur?.n ?? 0) + 1, page: Math.min(cur?.page ?? Infinity, r.page) });
  }
  const ranked = [...by.entries()].sort((a, b) => b[1].n - a[1].n);
  return ranked.filter(([, v], i) => i === 0 || v.n >= minCites).slice(0, max).map(([file, v]) => ({ file, title: fileTitle(file), page: Number.isFinite(v.page) ? v.page : 1 }));
}

/** Tous les PDF cités, chacun une fois, dans l'ordre où ils apparaissent d'abord. */
function everyFile(refs: SourceRef[]): SpacePdf[] {
  const first = new Map<string, number>();
  for (const r of refs) first.set(r.file, Math.min(first.get(r.file) ?? Infinity, r.page));
  return [...first].map(([file, page]) => ({ file, title: fileTitle(file), page }));
}

const lite = (x: Exercise, last: Map<string, { grade: number; n: number }>, ch: Chapter): SpaceExercise => {
  const l = last.get(x.id);
  const firstSrc = x.src[0];
  return {
    id: x.id, title: x.title, minutes: x.minutes, difficulty: x.difficulty,
    done: (l?.grade ?? 0) >= 2, attempts: l?.n ?? 0,
    hasHelp: x.needs.length > 0, teacherSolution: !!x.teacherSolution,
    horsDs: !!ch.horsDs, horsProgramme: x.horsProgramme ?? null,
    pdf: firstSrc ? { file: firstSrc.file, title: fileTitle(firstSrc.file), page: firstSrc.page } : null
  };
};

export function buildSpace(userId: number, subjectId: string): SpaceResponse {
  const cat = catalog();
  const chapters = (cat.chaptersBySubject.get(subjectId) ?? []).slice().sort((a, b) => a.order - b.order);

  const status = new Map(all<{ chapter_id: string; status: string }>('SELECT chapter_id, status FROM chapter_progress WHERE user_id = ? AND subject_id = ?', userId, subjectId).map((r) => [r.chapter_id, r.status]));
  const quizLast = new Map(
    all<{ question_id: string; score: number }>(
      `SELECT question_id, score FROM question_attempts
        WHERE user_id = ? AND subject_id = ? AND id IN (SELECT MAX(id) FROM question_attempts WHERE user_id = ? AND subject_id = ? GROUP BY question_id)`,
      userId, subjectId, userId, subjectId
    ).map((r) => [r.question_id, r.score])
  );
  const exoLast = new Map(
    all<{ exercise_id: string; self_grade: number; n: number }>(
      `SELECT a.exercise_id, a.self_grade, x.n FROM exercise_attempts a
         JOIN (SELECT exercise_id, MAX(id) AS id, COUNT(*) AS n FROM exercise_attempts WHERE user_id = ? AND subject_id = ? GROUP BY exercise_id) x ON x.id = a.id`,
      userId, subjectId
    ).map((r) => [r.exercise_id, { grade: r.self_grade, n: r.n }])
  );

  const spaceChapter = (ch: Chapter): SpaceChapter => {
    const total = ch.questions.length;
    return {
      id: ch.id, title: ch.title, minutes: Math.max(10, Math.round(ch.sections.length * 3 + total)),
      formulas: ch.sections.filter((s) => s.kind === 'formule').length,
      read: status.get(ch.id) === 'done', horsDs: !!ch.horsDs,
      quiz: { total, answered: ch.questions.filter((q) => quizLast.has(q.id)).length, correct: ch.questions.filter((q) => (quizLast.get(q.id) ?? 0) >= 0.7).length }
    };
  };

  /* ── CM : les chapitres de cours d'un même CM vont ensemble ── */
  const cm: SpaceCm[] = [];
  const cmRefs = new Map<string, SourceRef[]>();
  const isRevision = (c: Chapter): boolean => ficheLabel(c.part, c.kind, c.order, c.title) === 'Réviser';
  for (const ch of chapters.filter((c) => c.kind === 'cours' && !isRevision(c))) {
    const label = ficheLabel(ch.part, ch.kind, ch.order, ch.title);
    const last = cm[cm.length - 1];
    const refs = [...ch.sections.flatMap((s) => s.src), ...ch.questions.flatMap((q) => q.src)];
    if (last && last.label === label) {
      last.chapters.push(spaceChapter(ch));
      cmRefs.get(last.id)!.push(...refs);
      continue;
    }
    const id = `${label}-${ch.id}`;
    const stripped = (ch.part || '').replace(/^(CM|ML|TD|TP)\s*\d*\s*[—:-]?\s*/i, '').trim();
    cm.push({ id, label, title: stripped || ch.title, chapters: [spaceChapter(ch)], pdfs: [], state: 'todo' });
    cmRefs.set(id, refs);
  }
  for (const c of cm) {
    // La carte des fiches de révision montre chaque fiche en PDF, dans l'ordre des chapitres ; un CM, ses deux supports les plus cités.
    c.pdfs = c.label === 'Fiches' ? everyFile(cmRefs.get(c.id)!) : topFiles(cmRefs.get(c.id)!, forCm);
    const read = c.chapters.filter((x) => x.read).length;
    const touched = c.chapters.some((x) => x.read || x.quiz.answered > 0);
    c.state = read === c.chapters.length ? 'done' : touched ? 'doing' : 'todo';
  }

  /* ── Réviser : une fiche par notion, hors CM ── */
  const revision: SpaceRevision[] = chapters.filter(isRevision).map((ch) => {
    const refs = ch.sections.flatMap((s) => s.src);
    const pdf = everyFile(refs).find((f) => /(^|[/])Fiches r[ée]vision DS[/]/i.test(f.file)) ?? null;
    const rows = (ids: string[]): SpaceExercise[] => ids.flatMap((id) => {
      const x = cat.exercises.get(id);
      const home = x && cat.chapterById.get(x.chapterId);
      return x && home ? [lite(x, exoLast, home)] : [];
    });
    return { id: ch.id, title: ch.title, abstract: ch.abstract, read: status.get(ch.id) === 'done', pdf, videos: ch.videos.length, exams: rows(ch.examExercises), support: rows(ch.supportExercises) };
  });

  /* ── TD / TP : un par chapitre, avec ses exercices (ceux de l'enseignant) ── */
  const td: SpaceTd[] = [];
  for (const ch of chapters.filter((c) => c.kind !== 'cours')) {
    const prof = ch.exercises.filter((x) => !x.tags.includes('entrainement'));
    const exercises = prof.map((x) => lite(x, exoLast, ch));
    const done = exercises.filter((x) => x.done).length;
    td.push({
      id: ch.id, kind: ch.kind as 'td' | 'tp', horsDs: !!ch.horsDs, label: ficheLabel(ch.part, ch.kind, ch.order, ch.title),
      title: ch.title.replace(/^(TD|TP|SE)\s*\d*\s*[—-]\s*/i, '') || ch.title, abstract: ch.abstract, chapter: ch.chapter,
      pdfs: topFiles(ch.exercises.flatMap((x) => x.src), forTd, 2, 2),
      corrections: ch.corrections.map((c) => ({ file: c.file, title: fileTitle(c.file), page: c.page })),
      videos: ch.videos.length, exercises, done,
      state: exercises.length > 0 && done === exercises.length ? 'done' : exercises.some((x) => x.attempts > 0) ? 'doing' : 'todo'
    });
  }

  /* ── Exercices en plus : rattachés au premier TD / TP qui suit le chapitre où ils vivent ── */
  const groups = new Map<string, SpaceExtraGroup>();
  const labelOf = (ch: Chapter): string => ficheLabel(ch.part, ch.kind, ch.order, ch.title);
  for (const ch of chapters) {
    const extra = ch.exercises.filter((x) => x.tags.includes('entrainement'));
    if (extra.length === 0) continue;
    const home = ch.kind !== 'cours' ? ch : chapters.find((c) => c.kind !== 'cours' && c.order > ch.order);
    const key = home?.id ?? '_';
    if (!groups.has(key)) {
      groups.set(key, { td: home ? { id: home.id, label: labelOf(home), title: home.title.replace(/^(TD|TP|SE)\s*\d*\s*[—-]\s*/i, '') || home.title } : null, exercises: [] });
    }
    groups.get(key)!.exercises.push(...extra.map((x) => ({ ...lite(x, exoLast, ch), from: labelOf(ch) })));
  }
  const order = new Map(chapters.map((c, i) => [c.id, i]));
  const extras = [...groups.entries()].sort((a, b) => (order.get(a[0]) ?? 1e9) - (order.get(b[0]) ?? 1e9)).map(([, g]) => g);

  /* ── QCM : un par chapitre de cours qui en a ── */
  const qcm: SpaceQcm[] = chapters.filter((c) => c.questions.length > 0).map((c) => {
    const s = spaceChapter(c);
    return { chapterId: c.id, label: labelOf(c), title: c.title, total: s.quiz.total, correct: s.quiz.correct, answered: s.quiz.answered, horsDs: s.horsDs };
  });

  /* ── PDF qu'aucune carte ne montre ── */
  const shown = new Set([...revision.flatMap((r) => (r.pdf ? [r.pdf.file] : [])), ...cm.flatMap((c) => c.pdfs.map((p) => p.file)), ...td.flatMap((t) => [...t.pdfs, ...t.corrections].map((p) => p.file))]);
  const annaleFiles = new Set(cat.papers.filter((p) => p.subject === subjectId).flatMap((p) => [p.annale?.file, p.annale?.correctionFile].filter((f): f is string => !!f)));
  const files: SpaceResponse['files'] = { cm: [], td: [], annale: [] };
  for (const f of readManifest()?.subjects[subjectId]?.files ?? []) {
    if (shown.has(f.path) || f.duplicateOf) continue;
    const kind = sourceKind(f.path);
    const row: SpaceFile = { path: f.path, title: fileTitle(f.path), pages: f.pageCount, kind };
    if (kind === 'annale') { if (!annaleFiles.has(f.path)) files.annale.push(row); }
    else if (kind === 'td' || kind === 'tp' || kind === 'corrige') files.td.push(row);
    else files.cm.push(row);
  }
  const umlPatterns = cat.umlPatterns.filter((u) => u.subject === subjectId).length;
  return { cm, td, extras, qcm, revision, files, uml: { patterns: umlPatterns, notions: umlPatterns ? cat.umlNotions.length : 0 } };
}
