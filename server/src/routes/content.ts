import { pdfStore } from '../sources/store.ts';
import { Hono } from 'hono';
import { z } from 'zod';
import { catalog } from '../content/catalog.ts';
import { ficheLabel } from '../content/label.ts';
import type { SourceRef } from '../content/schema.ts';
import { formulaBlock, listFiches } from '../ai/pack.ts';
import { retrieve } from '../ai/retrieve.ts';
import { publicQuestion } from '../grade.ts';
import { all, one, run } from '../db.ts';
import { body, HttpError } from '../http.ts';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { RateLimiter } from '../auth/rateLimit.ts';
import { buildPlan, classeOf, computeStats, examInfo, projection, sourcesGap } from '../progress.ts';
import { readManifest } from '../sources/cache.ts';
import { buildPath } from '../content/path.ts';
import { buildSpace } from '../content/space.ts';
import { buildNews } from '../content/news.ts';
import { dayKey } from '../leaderboard.ts';
import { normalizeForMatch } from '../sources/match.ts';

export const content = new Hono<AppEnv>();
content.use('*', requireAuth);

const subjectMeta = (id: string) => {
  const s = catalog().subjectById.get(id);
  if (!s) throw new HttpError(404, 'not_found', 'Matière inconnue.');
  return s;
};

content.get('/subjects', (c) => {
  const u = c.get('user');
  const cat = catalog();
  const { subjects: stats } = computeStats(u.id);
  const classe = classeOf(u.id);
  return c.json({
    subjects: cat.subjects.map((s) => ({
      /** Fait partie de la classe choisie (tout, tant qu'aucune n'est choisie). */
      mine: !classe || s.level === classe,
      id: s.id, name: s.name, short: s.short, code: s.code, color: s.color, level: s.level, coef: s.coef, control: s.control, threshold: s.threshold,
      summary: s.summary, stats: stats.get(s.id), exam: examInfo(s.id), gap: sourcesGap(s.id)
    }))
  });
});

content.get('/classe', (c) => c.json({ classe: classeOf(c.get('user').id) }));

content.put('/classe', async (c) => {
  const b = await body(c, z.object({ classe: z.string().max(40).refine((v) => catalog().subjects.some((s) => s.level === v), 'niveau inconnu').nullable() }));
  run('UPDATE users SET classe = ? WHERE id = ?', b.classe, c.get('user').id);
  return c.json({ classe: b.classe });
});

content.get('/subjects/:id', (c) => {
  const u = c.get('user');
  const s = subjectMeta(c.req.param('id'));
  const cat = catalog();
  const { subjects, chapters } = computeStats(u.id);
  const progress = new Map(all<{ chapter_id: string; status: string }>('SELECT chapter_id, status FROM chapter_progress WHERE user_id = ? AND subject_id = ?', u.id, s.id).map((r) => [r.chapter_id, r.status]));
  const manifest = readManifest()?.subjects[s.id];
  const cited = new Map<string, number>();
  for (const ch of cat.chaptersBySubject.get(s.id) ?? []) {
    const refs: SourceRef[] = [...ch.sections.flatMap((x) => x.src), ...ch.questions.flatMap((x) => x.src), ...ch.exercises.flatMap((x) => x.src)];
    for (const r of refs) cited.set(r.file, (cited.get(r.file) ?? 0) + 1);
  }
  return c.json({
    subject: { id: s.id, name: s.name, short: s.short, code: s.code, color: s.color, level: s.level, coef: s.coef, control: s.control, threshold: s.threshold, summary: s.summary, topics: s.topics, hasSourceDir: s.sourceDir !== null },
    stats: subjects.get(s.id),
    exam: examInfo(s.id),
    /** Nombre de questions du QCM « Spécial examen » (0 : la matière n'en a pas). */
    express: cat.express.get(s.id)?.exercises.reduce((n, e) => n + e.questions.length, 0) ?? 0,
    chapters: (cat.chaptersBySubject.get(s.id) ?? []).map((ch) => ({
      id: ch.id, title: ch.title, abstract: ch.abstract, part: ch.part, kind: ch.kind, order: ch.order, horsDs: ch.horsDs ?? null,
      label: ficheLabel(ch.part, ch.kind, ch.order, ch.title),
      objectives: ch.objectives.length,
      videos: ch.videos.length,
      counts: {
        sections: ch.sections.length,
        formulas: ch.sections.filter((x) => x.kind === 'formule').length,
        questions: ch.questions.length,
        exercises: ch.exercises.length
      },
      mastery: chapters.get(ch.id)?.mastery ?? 0,
      due: chapters.get(ch.id)?.due ?? 0,
      status: progress.get(ch.id) ?? 'todo'
    })),
    sources: (manifest?.files ?? []).map((f) => ({ path: f.path, pages: f.pageCount, cited: cited.has(f.path), duplicateOf: f.duplicateOf, lowText: f.lowTextPages.length })),
    otherSources: manifest?.other ?? []
  });
});

/** Le parcours pas à pas d'une matière : cours, puis TD ou TP, puis retour au cours (voir content/path.ts). */
content.get('/subjects/:id/path', (c) => {
  const s = subjectMeta(c.req.param('id'));
  return c.json(buildPath(c.get('user').id, s.id));
});

/** L'espace d'une matière rangé en CM / TD / exercices en plus / QCM (voir content/space.ts). */
content.get('/subjects/:id/space', (c) => {
  const s = subjectMeta(c.req.param('id'));
  return c.json(buildSpace(c.get('user').id, s.id));
});

/**
 * Toutes les fiches du semestre, avec leur récapitulatif : c'est la matière première de
 * l'espace « Fiches » (les formules à connaître par cœur). Les corps de formule sont
 * réduits à la formule elle-même ; la version intégrale reste sur la fiche, et sert aux
 * packs de contexte donnés à une IA.
 */
content.get('/fiches', (c) => {
  const fiches = listFiches({}, catalog()).map((f) => ({
    ...f,
    recap: { ...f.recap, formulas: f.recap.formulas.map((x) => ({ ...x, body: formulaBlock(x.body) })) }
  }));
  return c.json({ fiches });
});

/**
 * Les labos interactifs, dans l'ordre des matières : ce qu'ils montrent, et les fiches qui les
 * insèrent (le composant lui-même est dans le front, `web/src/labs/`).
 */
content.get('/labs', (c) => {
  const cat = catalog();
  const labs = [...cat.labs]
    .sort((a, b) => (cat.subjectById.get(a.subject)?.order ?? 99) - (cat.subjectById.get(b.subject)?.order ?? 99))
    .map((lab) => ({
      ...lab,
      placements: (cat.labPlacements.get(lab.id) ?? []).map(({ chapterId, sectionId }) => {
        const ch = cat.chapterById.get(chapterId)!;
        return {
          chapterId,
          sectionId,
          chapterTitle: ch.title,
          sectionTitle: ch.sections.find((s) => s.id === sectionId)?.title ?? '',
          label: ficheLabel(ch.part, ch.kind, ch.order, ch.title)
        };
      })
    }));
  return c.json({ labs });
});

/**
 * Atelier UML d'une matière : les notions clés du diagramme de classes et, pour chaque design pattern, ses diagrammes de
 * référence à reproduire (pages/UmlWorkshop.tsx, pages/UmlPattern.tsx). Le détail d'un pattern porte tout ce qu'il faut pour
 * s'entraîner : diagrammes, pourquoi de chaque élément, variantes acceptées, construction guidée, code du prof.
 */
content.get('/subjects/:id/uml', (c) => {
  const s = subjectMeta(c.req.param('id'));
  const cat = catalog();
  const patterns = cat.umlPatterns.filter((u) => u.subject === s.id).map((u) => ({
    id: u.id, name: u.name, en: u.en, family: u.family, order: u.order, intent: u.intent, chapter: u.chapter,
    diagrams: u.diagrams.map((d) => ({ id: d.id, title: d.title, view: d.view }))
  }));
  return c.json({ patterns, notions: patterns.length ? cat.umlNotions : [] });
});

content.get('/uml/patterns/:id', (c) => {
  const cat = catalog();
  const u = cat.umlPatternById.get(c.req.param('id'));
  if (!u) throw new HttpError(404, 'not_found', 'Pattern inconnu.');
  const ch = cat.chapterById.get(u.chapter);
  const family = cat.umlPatterns.filter((x) => x.family === u.family).map((x) => ({ id: x.id, name: x.name }));
  return c.json({ pattern: u, chapterTitle: ch?.title ?? '', family });
});

/**
 * La leçon guidée d'une fiche de cours : pour chaque section, jusqu'à deux QCM du même chapitre qui portent sur elle (classement par
 * pertinence, une question n'est donnée qu'à une seule section). L'assistante s'en sert pour vérifier ce qui vient d'être lu.
 */
content.get('/chapters/:id/lesson', (c) => {
  const cat = catalog();
  const ch = cat.chapterById.get(c.req.param('id'));
  if (!ch) throw new HttpError(404, 'not_found', 'Chapitre inconnu.');
  // Chaque question va à la section qu'elle vise le plus (son meilleur score), puis chaque section garde ses deux meilleures.
  const best = new Map<string, { section: number; score: number }>();
  const ranked = ch.sections.map((s, i) => {
    const hits = retrieve(`${plain(s.title)} ${plain(s.body).slice(0, 500)}`, { chapterId: ch.id }, 40, cat, 'question').filter((h) => h.chapterId === ch.id);
    for (const h of hits) {
      const cur = best.get(h.id);
      if (!cur || h.score > cur.score) best.set(h.id, { section: i, score: h.score });
    }
    return hits;
  });
  const sections = ch.sections.map((s, i) => {
    const questions = ranked[i]!
      .filter((h) => best.get(h.id)?.section === i)
      .slice(0, 2)
      .map((h) => cat.questions.get(h.id))
      .filter((q): q is NonNullable<typeof q> => !!q)
      .map(publicQuestion);
    return { id: s.id, questions };
  });
  c.header('cache-control', 'no-store');
  return c.json({ chapterId: ch.id, sections });
});

content.get('/chapters/:id', (c) => {
  const u = c.get('user');
  const ch = catalog().chapterById.get(c.req.param('id'));
  if (!ch) throw new HttpError(404, 'not_found', 'Chapitre inconnu.');
  const status = one<{ status: string }>('SELECT status FROM chapter_progress WHERE user_id = ? AND chapter_id = ?', u.id, ch.id)?.status ?? 'todo';
  const last = new Map(
    all<{ exercise_id: string; self_grade: number }>(
      `SELECT exercise_id, self_grade FROM exercise_attempts WHERE user_id = ? AND chapter_id = ? AND id IN (SELECT MAX(id) FROM exercise_attempts WHERE user_id = ? GROUP BY exercise_id)`,
      u.id, ch.id, u.id
    ).map((r) => [r.exercise_id, r.self_grade])
  );
  return c.json({
    chapter: {
      id: ch.id, subject: ch.subject, title: ch.title, abstract: ch.abstract, part: ch.part, kind: ch.kind, horsDs: ch.horsDs ?? null,
      label: ficheLabel(ch.part, ch.kind, ch.order, ch.title),
      objectives: ch.objectives, sections: ch.sections, videos: ch.videos,
      licence: ch.licence, credits: ch.credits,
      /**
       * Toutes les formules de la fiche, dans l'ordre du cours : le bloc « Formules à connaître ».
       * Le corps est réduit au bloc qui porte la formule (et non à la phrase d'introduction),
       * pour que le récap montre vraiment le calcul à savoir par cœur.
       */
      formulas: ch.sections.filter((x) => x.kind === 'formule').map((x) => ({ id: x.id, title: x.title, body: formulaBlock(x.body) })),
      questionCount: ch.questions.length,
      exercises: ch.exercises.map((x) => ({ id: x.id, title: x.title, difficulty: x.difficulty, minutes: x.minutes, trust: x.trust, lastGrade: last.get(x.id) ?? null }))
    },
    status
  });
});

content.put('/chapters/:id/progress', async (c) => {
  const u = c.get('user');
  const ch = catalog().chapterById.get(c.req.param('id'));
  if (!ch) throw new HttpError(404, 'not_found', 'Chapitre inconnu.');
  const b = await body(c, z.object({ status: z.enum(['todo', 'reading', 'done']) }));
  run(
    `INSERT INTO chapter_progress (user_id, chapter_id, subject_id, status, updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT (user_id, chapter_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    u.id, ch.id, ch.subject, b.status, Date.now()
  );
  return c.json({ status: b.status });
});

/**
 * La recherche parcourt tout le contenu à chaque appel (77 fiches, 608 cartes, 139 exercices) :
 * une limite par utilisateur évite qu'un onglet fou transforme le site en calcul permanent.
 */
const searchLimit = new RateLimiter(60, 60_000);

/** Texte brut lisible pour un extrait : sans balises Markdown ni commandes LaTeX. */
const plain = (s: string): string =>
  s.replace(/\\[a-zA-Z]+/g, ' ').replace(/[$*`#>|{}^_\\]/g, '').replace(/\s+/g, ' ').trim();

/** Une lettre sans accent ni majuscule : sert à retrouver, dans le texte d'origine, l'endroit où le mot cherché apparaît. */
const fold = (ch: string): string => ch.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * L'extrait montré sous un résultat : une fenêtre de texte centrée sur le premier mot trouvé (et non le début du
 * contenu), coupée aux limites de mots avec des points de suspension, pour qu'on voie le mot dans son contexte.
 */
export function snippetAround(text: string, terms: string[]): string {
  const clean = plain(text);
  let folded = '';
  const at: number[] = [];
  for (let i = 0; i < clean.length; i++) for (const f of fold(clean[i]!)) { folded += f; at.push(i); }
  let pos = -1;
  for (const t of terms) {
    const p = folded.indexOf(t);
    if (p >= 0 && (pos < 0 || p < pos)) pos = p;
  }
  const hit = pos < 0 ? 0 : at[pos]!;
  let from = Math.max(0, hit - 55);
  let to = Math.min(clean.length, hit + 140);
  if (from > 0) { const sp = clean.indexOf(' ', from); if (sp >= 0 && sp < hit) from = sp + 1; }
  if (to < clean.length) { const sp = clean.lastIndexOf(' ', to); if (sp > hit) to = sp; }
  return (from > 0 ? '… ' : '') + clean.slice(from, to).trim() + (to < clean.length ? ' …' : '');
}

/** Recherche plein texte (sans casse ni accents) dans fiches, cartes et exercices. */
content.get('/search', (c) => {
  const key = String(c.get('user').id);
  const wait = searchLimit.retryAfter(key);
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de recherches d'affilée. Réessaie dans ${wait} s.`);
  searchLimit.hit(key);
  const q = normalizeForMatch(c.req.query('q') ?? '');
  if (q.length < 2) return c.json({ results: [] });
  const terms = q.split(' ').filter(Boolean);
  const hits: { type: string; id: string; chapterId: string; subjectId: string; title: string; snippet: string; score: number }[] = [];
  const consider = (type: string, id: string, chapterId: string, subjectId: string, title: string, text: string) => {
    const nt = normalizeForMatch(`${title} ${text}`);
    if (!terms.every((t) => nt.includes(t))) return;
    const inTitle = terms.every((t) => normalizeForMatch(title).includes(t));
    hits.push({ type, id, chapterId, subjectId, title: plain(title), snippet: snippetAround(text, terms), score: inTitle ? 2 : 1 });
  };
  for (const ch of catalog().chapters) {
    for (const s of ch.sections) consider('section', `${ch.id}#${s.id}`, ch.id, ch.subject, `${s.title} — ${ch.title}`, s.body);
    for (const x of ch.exercises) consider('exercise', x.id, ch.id, ch.subject, x.title, x.statement);
  }
  hits.sort((a, b) => b.score - a.score);
  return c.json({ results: hits.slice(0, 30) });
});

/** Sert les PDF d'origine (connexion requise : ce sont les supports des enseignants). */
content.get('/sources/:subject/*', async (c) => {
  const s = subjectMeta(c.req.param('subject'));
  if (!s.sourceDir) throw new HttpError(404, 'not_found', 'Aucun support pour cette matière.');
  const prefix = `/api/sources/${s.id}/`;
  const rel = decodeURIComponent(new URL(c.req.url).pathname.slice(prefix.length));
  if (!rel.toLowerCase().endsWith('.pdf')) throw new HttpError(404, 'not_found', 'Fichier introuvable.');
  const res = await pdfStore().serve(s.sourceDir, rel, c.req.header('range'));
  if (!res) throw new HttpError(404, 'not_found', 'Fichier introuvable.');
  return res;
});

content.get('/plan', (c) => c.json(buildPlan(c.get('user').id)));
/** Les nouveautés du site (rubrique du Relevé) : les mêmes pour tout le monde. */
content.get('/news', (c) => c.json({ today: dayKey(Date.now()), days: buildNews(catalog(), dayKey(Date.now())) }));
content.get('/projection', (c) => c.json(projection(c.get('user').id)));
