import type { Catalog } from '../content/catalog.ts';
import { loadCatalog } from '../content/catalog.ts';
import { ficheLabel } from '../content/label.ts';
import { resolveNeeds } from '../content/needs.ts';
import type { GuideQuestion, SourceRef } from '../content/schema.ts';
import { plain } from './pack.ts';
import { firstSections, fold, retrieve, tokens, type Passage, type RetrieveContext, type Scored } from './retrieve.ts';

/**
 * L'assistant vocal : une prof qui répond à voix haute, d'après le contenu du site.
 * Ce fichier assemble la consigne et les extraits (recherche + page où se trouve l'étudiant) ;
 * le modèle qui rédige (LFM3-1.7B) tourne dans le navigateur de l'étudiant : web/src/localModel.ts.
 */

export interface ChatTurn { role: 'user' | 'assistant'; content: string }

export interface AssistantRequest {
  /** La conversation, du plus ancien au plus récent : le dernier message est la question posée. */
  messages: ChatTurn[];
  /** Où se trouve l'étudiant : une fiche, un exercice, une matière ; et, en mode guide, l'étape de la marche à suivre qu'il travaille. */
  context?: RetrieveContext & { focus?: StepFocus | SectionFocus };
}

/** L'étape d'un exercice (marche à suivre, `guide:` du contenu) sur laquelle l'étudiant demande de l'aide. `reveal` : il demande le point de contrôle. */
/** La section d'une fiche de cours que l'étudiant lit dans la leçon guidée et dont il demande l'explication. */
export interface SectionFocus { section: string }

export interface StepFocus { q: number; s: number; reveal?: boolean }

/** Une source affichable sous la réponse : une pastille qui renvoie à la fiche et à la page du PDF. */
export interface SourceOut {
  kind: Passage['kind'];
  id: string;
  chapterId: string;
  subjectId: string;
  title: string;
  chapter: string;
  src?: SourceRef;
}

// Le modèle tourne sur l'appareil de l'étudiant : chaque jeton d'entrée se paie en temps de calcul, les extraits restent courts.
const MAX_EXTRACT = 1100;
const MAX_EXTRACTS = 3;
/** « cette fiche », « ce cours », « ici » : la question désigne la page ouverte. */
const DEICTIC = /\b(cette|cet|ce) (fiche|page|cours|chapitre|section|partie|texte|document)\b|\bici\b/;
const DEICTIC_G = /\b(cette|cet|ce) (fiche|page|cours|chapitre|section|partie|texte|document)\b|\bici\b/gi;

/**
 * L'extrait d'un passage, centré sur ce que l'étudiant demande. Quand le passage est trop long, on garde les paragraphes (ou les lignes d'un tableau)
 * qui parlent de la question, dans l'ordre du texte, au lieu des seuls premiers : la réponse se trouvait souvent après la coupure, et le modèle
 * répondait alors de tête (une élasticité infinie, dans un tableau en fin de section, était donnée « verticale » au lieu d'« horizontale »).
 */
export function focusedExcerpt(text: string, query: string, max = MAX_EXTRACT): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const want = new Set(tokens(query));
  if (!want.size) return excerpt(t, max);

  interface Piece { text: string; group: number; head: boolean }
  const pieces: Piece[] = [];
  t.split(/\n{2,}/).forEach((block, group) => {
    // Un long bloc (tableau, liste) se lit ligne par ligne ; l'en-tête d'un tableau accompagne ses lignes.
    if (block.length <= max * 0.5) return void pieces.push({ text: block, group, head: false });
    const lines = block.split('\n');
    // La ligne de séparation d'un tableau (|---|---|) et la ligne d'en-tête au-dessus.
    const sep = lines.findIndex((l) => /^\|[\s:|-]+\|$/.test(l.trim()));
    lines.forEach((line, i) => pieces.push({ text: line, group, head: sep > 0 && (i === sep || i === sep - 1) }));
  });
  const score = (p: Piece) => new Set(tokens(p.text).filter((w) => want.has(w))).size;
  const ranked = pieces.map((p, i) => ({ p, i, s: p.head ? 0 : score(p) })).sort((x, y) => y.s - x.s || x.i - y.i);

  // Rien dans le passage ne ressemble à la question : le début du passage est ce qu'il y a de mieux.
  if (!ranked.length || ranked[0]!.s === 0) return excerpt(t, max);
  const kept = new Set<number>();
  let used = 0;
  for (const { p, i, s } of ranked) {
    if (s === 0 && kept.size) break;
    const need = [i, ...(p.head ? [] : pieces.flatMap((q, j) => (q.group === p.group && q.head ? [j] : [])))].filter((j) => !kept.has(j));
    const size = need.reduce((n, j) => n + pieces[j]!.text.length + 2, 0);
    if (used + size > max) continue;
    need.forEach((j) => kept.add(j));
    used += size;
  }
  if (!kept.size) return excerpt(t, max);
  const order = [...kept].sort((x, y) => x - y);
  let out = '';
  order.forEach((j, k) => {
    const prev = order[k - 1];
    const cur = pieces[j]!;
    if (k === 0) out = (j > 0 ? '[…] ' : '') + cur.text;
    else if (j === prev! + 1) out += (pieces[prev!]!.group === cur.group ? '\n' : '\n\n') + cur.text;
    else out += '\n\n[…]\n\n' + cur.text;
  });
  return out + (order[order.length - 1]! < pieces.length - 1 ? ' […]' : '');
}

/** Coupe un extrait sur une fin de paragraphe pour ne pas lire une phrase tronquée. */
function excerpt(text: string, max = MAX_EXTRACT): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const para = cut.lastIndexOf('\n\n');
  return (para > max * 0.5 ? cut.slice(0, para) : cut).trim() + ' […]';
}

/**
 * La consigne est écrite pour un petit modèle (1,7 milliard de paramètres) : courte, impérative, et les interdits sont
 * répétés en dernier (voir REMINDER), là où il les suit le mieux.
 */
const RULES = [
  "Tu es la professeure particulière d'un élève ou d'un étudiant. Il te parle à voix haute ; il lit ta réponse à l'écran et elle est aussi lue à voix haute.",
  '',
  'FORMAT (Markdown aéré, 4 à 8 phrases courtes au total, en français, avec tutoiement) :',
  "- Commence par l'idée en une ou deux phrases, puis laisse une ligne vide.",
  "- La formule principale va SEULE sur sa ligne, entre doubles signes dollar, par exemple : $$f(x) = x^2$$ — et dis-la aussi en mots dans une phrase (« x au carré »).",
  "- L'essentiel va dans un encadré : une ligne « > [!retenir] Titre court », puis le texte sur une ligne « > … ». Genres possibles : formule, definition, retenir, attention (un piège), exemple, astuce, methode.",
  "- Mets les mots importants en **gras**. Pas de titre, pas de tableau.",
  '',
  'CONTENU :',
  "- Appuie-toi uniquement sur l'EXERCICE et les EXTRAITS DU COURS ci-dessous. N'invente aucun chiffre, aucune formule. Si ce n'est pas dedans, dis « ce n'est pas dans le cours ».",
  "- Ne donne jamais de numéro de cours ni de page de ta tête : la source s'affiche déjà sous ta réponse. Si tu la cites, recopie le titre et la page de l'extrait tels qu'ils sont écrits.",
  "- Pour un exercice : rappelle la notion, puis donne la méthode dans un encadré « > [!methode] Méthode » avec UNE étape numérotée par ligne (« > 1. … », « > 2. … », 3 à 5 étapes très courtes), puis pose une question à l'étudiant pour qu'il essaie.",
  "- Si l'étudiant te donne sa réponse, dis si elle est juste ; sinon explique l'erreur."
].join('\n');

const REMINDER_HINT = "RAPPEL : la solution n'est PAS fournie. Tu ne fais AUCUN calcul et tu n'écris AUCUN résultat chiffré : donne la notion, la méthode en mots, et une question. 100 mots au maximum.";
const REMINDER_SOLUTION = "RAPPEL : explique la solution fournie pas à pas, en reprenant exactement ses valeurs et ses résultats, sans en ajouter. 150 mots au maximum.";
const REMINDER_STEP = "RAPPEL : explique UNIQUEMENT l'étape en cours : pourquoi on la fait et comment, en une à trois phrases simples. Ne fais pas les étapes suivantes et n'écris aucun résultat chiffré (le point de contrôle n'est pas fourni). 80 mots au maximum.";
const REMINDER_SECTION = "RAPPEL : explique cette section avec tes mots : l'idée, puis la formule ou la règle principale dite en mots, puis à quoi elle sert. Appuie-toi uniquement sur la section fournie, sans citer de page ni de numéro de cours (elle est sous les yeux de l'étudiant). 120 mots au maximum.";
const REMINDER_COURSE = "RAPPEL : réponds avec les extraits ci-dessus, sans rien inventer, en Markdown aéré (formule seule sur sa ligne entre $, essentiel dans un encadré > [!retenir], mots importants en **gras**). 120 mots au maximum.";

/** L'étape de la marche à suivre sur laquelle l'étudiant travaille, mise en forme pour la consigne. `null` si l'étape n'existe pas. */
function stepContext(guide: GuideQuestion[], focus: StepFocus): { text: string; revealed: boolean } | null {
  const q = guide[focus.q];
  const step = q?.steps[focus.s];
  if (!q || !step) return null;
  const revealed = !!focus.reveal && !!step.check;
  const done = q.steps.slice(0, focus.s).map((s, i) => `${i + 1}. ${excerpt(s.do, 120)}`);
  const text = [
    "ÉTAPE EN COURS (l'étudiant suit la marche à suivre de cet exercice et demande de l'aide sur cette étape précise) :",
    `Question${q.q === '—' ? '' : ` ${q.q}`} — ${q.title}`,
    `Étape ${focus.s + 1} sur ${q.steps.length} : ${step.do}`,
    ...(done.length ? ['Étapes déjà faites :', ...done] : []),
    revealed
      ? `POINT DE CONTRÔLE (l'étudiant le demande : dis-lui ce qu'il doit trouver et explique pourquoi, sans changer la valeur) : ${step.check!}`
      : "Le point de contrôle n'est pas fourni : ne donne pas le résultat de l'étape, aide à la faire."
  ];
  return { text: text.join('\n'), revealed };
}

function exerciseContext(id: string, cat: Catalog, withSolution: boolean, withHints = true): string {
  const x = cat.exercises.get(id);
  if (!x) return '';
  const out = [
    `EXERCICE SUR LEQUEL L'ÉTUDIANT TRAVAILLE : ${x.title}`,
    "(C'est le seul exercice dont il est question : si un extrait du cours plus bas parle d'un autre exercice, ignore-le.)",
    '',
    excerpt(x.statement, 1600)
  ];
  // En mode guide, les indices (qui donnent des résultats intermédiaires) ne sont pas joints : seule l'étape en cours l'est.
  if (withHints && x.hints.length) out.push('', "Indices prévus par l'exercice :", ...x.hints.map((h, i) => `${i + 1}. ${excerpt(plain(h), 300)}`));
  if (withSolution) out.push('', "SOLUTION de l'exercice (l'étudiant l'a demandée : explique-la pas à pas, fidèlement, sans rien changer aux résultats) :", excerpt(x.solution, 1900));
  else out.push('', "La solution n'est pas jointe : l'étudiant doit d'abord chercher. Guide-le par des indices, sans donner le résultat final.");
  const needs = resolveNeeds(x.needs).filter((n) => n.chapterId && n.sectionId).slice(0, 2);
  for (const n of needs) {
    const sec = cat.chapterById.get(n.chapterId!)?.sections.find((s) => s.id === n.sectionId);
    if (sec) out.push('', `Cours nécessaire — ${n.label}, ${sec.title} :`, excerpt(sec.body, 800));
  }
  return out.join('\n');
}

/** L'étudiant demande-t-il la solution, le corrigé ou le résultat ? Sinon, la solution reste hors du contexte : elle ne peut pas fuiter. */
export const wantsSolution = (text: string): boolean => /(?<![\p{L}])(solution|corrig[ée]s?|r[ée]ponses?|r[ée]sultats?|montre[- ]moi comment on (fait|r[ée]sout)|donne[- ]moi (tout|la fin))(?![\p{L}])/iu.test(text);

/** Ce que l'étudiant demande : un indice sur un exercice, l'explication d'une solution, ou une question de cours. Le navigateur en tire la longueur de la réponse. */
export type Mode = 'hint' | 'solution' | 'course' | 'step' | 'section';
export interface Prepared { system: string; messages: ChatTurn[]; sources: SourceOut[]; mode: Mode }

/** La consigne, les extraits trouvés et la conversation : tout ce qu'il faut envoyer au modèle. */
export function prepare(req: AssistantRequest, cat: Catalog = loadCatalog()): Prepared {
  const turns = req.messages.slice(-8);
  // Une relance (« et pour la suite ? ») n'a de sens qu'avec la question d'avant : on cherche sur les deux dernières questions.
  const users = turns.filter((m) => m.role === 'user').slice(-2).map((m) => m.content);
  // « Continue » reprend une réponse coupée : on cherche avec la question d'avant, pas avec le mot « continue ».
  const continuing = users.length > 1 && /^continue\b/.test(fold(users[users.length - 1]!));
  const query = continuing ? users[0]! : users.join(' ');

  const ctx = { ...req.context };
  const ex = ctx.exerciseId ? cat.exercises.get(ctx.exerciseId) : undefined;
  if (ex) { ctx.chapterId = ex.chapterId; ctx.subjectId = ex.subjectId; }
  const ch = ctx.chapterId ? cat.chapterById.get(ctx.chapterId) : undefined;
  if (ch) ctx.subjectId = ch.subject;

  // Les extraits de l'exercice (déjà donnés en entier) ne sont pas répétés.
  // L'exercice ouvert est déjà donné en entier plus bas : ni lui, ni la fiche qui en reprend l'énoncé (avec son corrigé) ne sont répétés.
  const squash = (t: string) => t.replace(/\s+/g, ' ').trim();
  const own = ex ? squash(ex.statement).slice(0, 80) : '';
  // Leçon guidée : la section que l'étudiant lit en ce moment.
  const rawFocus = req.context?.focus;
  const sectionId = rawFocus && 'section' in rawFocus ? rawFocus.section : null;
  const section = sectionId && ch ? ch.sections.find((x) => x.id === sectionId) : undefined;
  // En lisant une section, on cherche à partir de la section elle-même (« explique cette section » ne désigne rien) et seulement dans la fiche.
  // « Explique-moi cette fiche » : aucune notion nommée, la question désigne la page ouverte. On donne son plan et ses premières sections,
  // au lieu de chercher dans tout le catalogue un passage qui contient le mot « fiche ».
  // Une question qui désigne la page (« réexplique-moi cette fiche stp ») reste dans la fiche : jamais d'extraits d'une autre matière.
  const lastUser = continuing ? users[0]! : users[users.length - 1] ?? '';
  const deictic = DEICTIC.test(fold(lastUser));
  const noNotion = !tokens(lastUser.replace(DEICTIC_G, ' ')).length;
  // Sans notion nommée, ce n'est la fiche qu'en début de conversation : ensuite (« explique plus simplement »), c'est le sujet qu'on traitait.
  const overview = !!ch && !ex && !section && (deictic || (noNotion && users.length < 2));
  const inChapter = (): Scored[] => {
    // une notion nommée (« l'état dans cette fiche ») se cherche dans la fiche ; le reste de la place va à ses premières sections
    const own = noNotion ? [] : retrieve(query, ctx, 30, cat).filter((h) => h.chapterId === ch!.id && h.kind === 'section').slice(0, MAX_EXTRACTS);
    const have = new Set(own.map((h) => h.id));
    return [...own, ...firstSections(ch!.id, MAX_EXTRACTS, cat).filter((h) => !have.has(h.id))].slice(0, MAX_EXTRACTS);
  };
  const hits = overview
    ? inChapter()
    : section
    // seulement des sections voisines : un exercice ou un QCM de la fiche (qui reprend la notion avec ses propres exemples) détournait l'explication
    ? retrieve(`${plain(section.title)} ${plain(section.body).slice(0, 300)}`, ctx, 8, cat, 'section').filter((h) => h.chapterId === ch!.id && h.id !== `${ch!.id}#${section.id}`).slice(0, 2)
    : retrieve(query, ctx, MAX_EXTRACTS + 4, cat)
        .filter((h) => h.id !== ctx.exerciseId && !(own && squash(h.text).includes(own)))
        .slice(0, MAX_EXTRACTS);

  const parts = [RULES];
  const where = [
    ch ? `Fiche ouverte : ${ch.title}` : '',
    ctx.subjectId ? `Matière : ${cat.subjectById.get(ctx.subjectId)?.name ?? ctx.subjectId}` : ''
  ].filter(Boolean);
  if (where.length) parts.push('', where.join(' · '));
  // En mode guide, la solution complète n'est jamais jointe : seule l'étape en cours (et son point de contrôle, sur demande) l'est.
  const focus = ex && rawFocus && 'q' in rawFocus ? stepContext(ex.guide, rawFocus) : null;
  const withSolution = !focus && users.some(wantsSolution);
  if (ex) parts.push('', exerciseContext(ex.id, cat, withSolution, !focus));
  if (focus) parts.push('', focus.text);
  if (section) parts.push('', `SECTION DU COURS QUE L'ÉTUDIANT LIT EN CE MOMENT (il suit le cours section par section et te demande de l'expliquer) :
${section.title}
${excerpt(section.body, 1800)}`);
  if (overview) parts.push('', `PLAN DE LA FICHE OUVERTE : ${ch!.sections.map((s) => s.title).join(' ; ')}`);
  if (hits.length) {
    parts.push('', 'EXTRAITS DU COURS (le contenu du site, relu et sourcé) :');
    hits.forEach((h, i) => {
      const page = h.src[0] ? ` — ${h.src[0].file}, p. ${h.src[0].page}` : '';
      parts.push('', `[Extrait ${i + 1}] ${h.chapter} · ${h.title}${page}`, focusedExcerpt(h.text, query));
    });
  } else if (!ex) {
    parts.push('', "Aucun extrait du cours ne correspond à la question : dis-le, puis réponds prudemment, en signalant que ça ne vient pas du cours.");
  }

  const seen = new Set<string>();
  const sources: SourceOut[] = [];
  for (const h of hits) {
    const key = h.kind === 'exercise' ? h.id : h.chapterId;
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push({ kind: h.kind, id: h.id, chapterId: h.chapterId, subjectId: h.subjectId, title: h.title, chapter: h.chapter, ...(h.src[0] ? { src: h.src[0] } : {}) });
    if (sources.length >= 3) break;
  }

  if (section && ch) {
    sources.unshift({ kind: 'section', id: `${ch.id}#${section.id}`, chapterId: ch.id, subjectId: ch.subject, title: section.title, chapter: `${ficheLabel(ch.part, ch.kind, ch.order, ch.title)} — ${ch.title}`, ...(section.src[0] ? { src: section.src[0] } : {}) });
    sources.splice(3);
  }

  parts.push('', section ? REMINDER_SECTION : focus && !focus.revealed ? REMINDER_STEP : ex ? (withSolution || focus ? REMINDER_SOLUTION : REMINDER_HINT) : REMINDER_COURSE);

  // Le modèle reçoit au plus 8 tours, en commençant par une question de l'étudiant.
  const first = turns.findIndex((m) => m.role === 'user');
  const mode: Mode = section ? 'section' : focus ? (focus.revealed ? 'solution' : 'step') : ex ? (withSolution ? 'solution' : 'hint') : 'course';
  return { system: parts.join('\n'), messages: first < 0 ? [] : turns.slice(first), sources, mode };
}
