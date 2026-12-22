/**
 * Le catalogue d'outils offert à un assistant (serveur MCP, `server/tools/mcp.ts`).
 *
 * Les définitions et l'exécution vivent ici, et non dans le transport : la page
 * « Connecter une IA » du site peut donc annoncer exactement les outils que le
 * serveur expose, sans risque de divergence.
 *
 * Aucun outil ne touche à la progression d'un utilisateur : ils ne lisent que le
 * contenu pédagogique (YAML versionné), jamais la base.
 */
import { loadCatalog, type Catalog } from '../content/catalog.ts';
import { ficheLabel } from '../content/label.ts';
import type { Chapter } from '../content/schema.ts';
import { chapterMarkdown, chapterRecap, listFiches, plain, searchContent, type PackInclude } from './pack.ts';
import { labsList, paperMarkdown, papersList, resolvePaper, sourceRead, sourceSearch, sourcesList } from './sourceTools.ts';

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
}

export interface ToolResult {
  text: string;
  isError?: boolean;
}

export const TOOLS: ToolSpec[] = [
  {
    name: 'liste_matieres',
    description:
      "Liste les matières du semestre (code court, coefficient, mode de contrôle, nombre de fiches, cartes, QCM et exercices). À appeler d'abord pour connaître les identifiants de matières.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'liste_fiches',
    description:
      "Liste les fiches de révision — cours (CM), travaux dirigés (TD) et travaux pratiques (TP) — avec leur code court (« OPT · TD2 »), leurs identifiants et ce qu'elles contiennent. `type` filtre sur cours, td ou tp.",
    inputSchema: {
      type: 'object',
      properties: {
        matiere: { type: 'string', description: "Identifiant de matière (ex. « optim », « ia », « cyber »). Omettre pour toutes." },
        type: { type: 'string', enum: ['cours', 'td', 'tp'], description: 'Ne garder que les CM, ou que les TD, ou que les TP.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'chercher',
    description:
      "Cherche un mot ou une notion dans toutes les fiches, cartes mémoire, QCM et exercices corrigés (sans casse ni accents), et renvoie les passages qui contiennent tous les mots. Utiliser cet outil pour trouver l'identifiant d'une fiche avant de la lire en entier.",
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Les mots à chercher (2 mots minimum).' },
        matiere: { type: 'string', description: "Limiter à une matière (identifiant). Facultatif." },
        limite: { type: 'integer', description: 'Nombre de résultats (défaut 8, maximum 30).' }
      },
      required: ['question'],
      additionalProperties: false
    }
  },
  {
    name: 'lire_fiche',
    description:
      "Rend une fiche entière en Markdown : à savoir faire, formules, méthodes, pièges, cours, cartes mémoire, QCM et exercices corrigés — chaque bloc citant le fichier et la page du PDF d'origine (c'est la référence à citer dans la réponse). `fiche` accepte l'identifiant exact (ex. « optim.cm1.cadre ») ou une référence lisible (ex. « OPT TD2 », « CM2 optimisation »).",
    inputSchema: {
      type: 'object',
      properties: {
        fiche: { type: 'string', description: "Identifiant ou référence lisible de la fiche." },
        sans_exercices: { type: 'boolean', description: 'Pour ne garder que la fiche, sans les cartes, QCM et exercices. Utile pour une question de cours.' }
      },
      required: ['fiche'],
      additionalProperties: false
    }
  },
  {
    name: 'lire_recap',
    description:
      "Rend uniquement le récapitulatif d'une fiche : ce qu'il faut savoir par cœur (formules, méthodes, pièges) et les points clés à maîtriser. C'est le format le plus court pour réviser ou pour construire des questions d'interrogation.",
    inputSchema: {
      type: 'object',
      properties: { fiche: { type: 'string', description: 'Identifiant ou référence lisible de la fiche.' } },
      required: ['fiche'],
      additionalProperties: false
    }
  },
  {
    name: 'lire_exercice',
    description:
      "Rend un exercice de TD avec son énoncé, ses indices et sa solution rédigée (`trust` dit si la solution vient d'un corrigé officiel, d'un calcul vérifié ou d'une rédaction non vérifiée). `exercice` accepte l'identifiant exact ou une partie du titre.",
    inputSchema: {
      type: 'object',
      properties: { exercice: { type: 'string', description: "Identifiant de l'exercice ou partie de son titre." } },
      required: ['exercice'],
      additionalProperties: false
    }
  },
  {
    name: 'liste_annales',
    description:
      "Liste les sujets d'examen : annales réelles des années passées (examen, rattrapage) et sujets blancs rédigés, avec leur identifiant, leur durée, leur barème et la nature de la correction (officielle du prof, ou rédigée par IA).",
    inputSchema: {
      type: 'object',
      properties: {
        matiere: { type: 'string', description: 'Identifiant de matière. Omettre pour toutes.' },
        type: { type: 'string', enum: ['annale', 'blanc'], description: 'Ne garder que les annales réelles, ou que les sujets blancs.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'lire_annale',
    description:
      "Rend un sujet d'examen complet en Markdown : énoncé, questions avec leurs points et, par défaut, le corrigé, le barème et les renvois vers le cours. `sujet` accepte l'identifiant exact ou des mots du titre (« design patterns 2021 »).",
    inputSchema: {
      type: 'object',
      properties: {
        sujet: { type: 'string', description: "Identifiant du sujet, ou mots de son titre / de son année." },
        sans_corrige: { type: 'boolean', description: "Ne rendre que l'énoncé (pour faire passer le sujet à l'étudiant)." }
      },
      required: ['sujet'],
      additionalProperties: false
    }
  },
  {
    name: 'liste_sources',
    description: "Liste les PDF d'origine des enseignants (cours, TD, TP, annales) dont le texte brut est lisible, avec leur nombre de pages.",
    inputSchema: {
      type: 'object',
      properties: { matiere: { type: 'string', description: 'Identifiant de matière. Omettre pour toutes.' } },
      additionalProperties: false
    }
  },
  {
    name: 'chercher_source',
    description:
      "Cherche des mots dans le texte brut de tous les PDF des enseignants (page par page) et renvoie les pages qui les contiennent tous, avec le fichier et le numéro de page. À utiliser quand une notion n'apparaît pas dans les fiches rédigées, ou pour vérifier ce que dit exactement le support d'origine.",
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Les mots à chercher.' },
        matiere: { type: 'string', description: 'Limiter à une matière (identifiant). Facultatif.' },
        limite: { type: 'integer', description: 'Nombre de pages renvoyées (défaut 8, maximum 30).' }
      },
      required: ['question'],
      additionalProperties: false
    }
  },
  {
    name: 'lire_source',
    description:
      "Rend le texte brut de pages d'un PDF d'origine (jusqu'à 8 pages par appel). `fichier` accepte le chemin exact (voir `liste_sources`) ou une partie du nom (« TD2 », « Examen 2021 »).",
    inputSchema: {
      type: 'object',
      properties: {
        fichier: { type: 'string', description: 'Chemin ou partie du nom du PDF.' },
        matiere: { type: 'string', description: 'Identifiant de matière, pour lever une ambiguïté. Facultatif.' },
        page: { type: 'integer', description: 'Première page (à partir de 1).' },
        page_fin: { type: 'integer', description: 'Dernière page (8 pages au plus après la première).' }
      },
      required: ['fichier', 'page'],
      additionalProperties: false
    }
  },
  {
    name: 'liste_labos',
    description: "Liste les labos interactifs du site (simulations à manipuler) : ce que chacun montre, la notion du cours qu'il illustre et la fiche où il est inséré.",
    inputSchema: {
      type: 'object',
      properties: { matiere: { type: 'string', description: 'Identifiant de matière. Omettre pour tous.' } },
      additionalProperties: false
    }
  }
];

/* ------------------------------------------------------------- résolution */

const norm = (s: string): string => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Identifiant de matière à partir d'un identifiant, d'un code court ou d'un nom
 * (« OPT », « optimisation », « systèmes »).
 *
 * La comparaison se fait sur des **mots entiers** : sans cela, une référence fantaisiste
 * comme « inexistante » contiendrait « sta » et serait rapprochée de Statistiques, si
 * bien que l'outil répondrait sur la mauvaise matière au lieu de le dire.
 */
function resolveSubject(cat: Catalog, ref: string): string | undefined {
  const q = norm(ref);
  if (!q) return undefined;
  const words = q.split(/[^a-z0-9]+/).filter(Boolean);
  const exact = cat.subjects.find((s) => s.id === q || norm(s.code) === q || norm(s.name) === q || norm(s.short) === q);
  if (exact) return exact.id;
  return cat.subjects.find((s) => {
    const name = norm(s.name);
    const short = norm(s.short);
    const code = norm(s.code);
    return words.includes(code) || words.includes(short) || name.includes(q) || short.includes(q);
  })?.id;
}

/** Une fiche, par identifiant exact puis par référence lisible (« OPT TD2 », « CM2 optimisation », un titre). */
export function resolveFiche(cat: Catalog, ref: string): Chapter | undefined {
  const raw = ref.trim();
  const exact = cat.chapterById.get(raw) ?? cat.chapterById.get(raw.toLowerCase().replace(/\s+/g, ''));
  if (exact) return exact;

  const tokens = norm(raw).split(' ').filter(Boolean);
  const subject = tokens.map((t) => resolveSubject(cat, t)).find(Boolean);
  const code = tokens.map((t) => /^(cm|td|tp)(0*[0-9]{1,2})$/.exec(t)).find(Boolean);

  let list = subject ? cat.chaptersBySubject.get(subject) ?? [] : cat.chapters;
  if (code) list = list.filter((c) => ficheLabel(c.part, c.kind, c.order, c.title).toLowerCase() === `${code[1]}${Number(code[2])}`);

  const rest = tokens.filter((t) => !code || !/^(cm|td|tp)(0*[0-9]{1,2})$/.test(t)).join(' ');
  const byTitle = list.find((c) => norm(`${c.title} ${c.abstract}`).includes(rest) && rest.length > 2);
  if (byTitle) return byTitle;
  return list.length === 1 ? list[0] : undefined;
}

/* -------------------------------------------------------------- exécution */

const arg = (args: Record<string, unknown>, key: string): string | undefined => {
  const v = args[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};

const subjectsTable = (cat: Catalog): string => {
  const rows = cat.subjects.map((s) => {
    const list = cat.chaptersBySubject.get(s.id) ?? [];
    const qcm = list.reduce((n, c) => n + c.questions.length, 0);
    const exos = list.reduce((n, c) => n + c.exercises.length, 0);
    const td = list.filter((c) => c.kind !== 'cours').length;
    return `| ${s.id} | ${s.name} | ${s.code} | ${s.coef} | ${td} | ${qcm} | ${exos} |`;
  });
  return [
    '| identifiant | matière | code | coef. | fiches de TD/TP | QCM | exercices |',
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    '',
    '_Il n\'y a de fiches que pour les matières listées ci-dessus : les autres n\'ont pas encore de support._'
  ].join('\n');
};

const ficheLine = (f: ReturnType<typeof listFiches>[number]): string =>
  `- **${f.code} ${f.label}** · ${f.title} — identifiant \`${f.id}\` · ${f.counts.formulas} formule(s), ${f.counts.sections} section(s), ${f.counts.questions} QCM, ${f.counts.exercises} exercice(s)${f.abstract ? `\n  - ${f.abstract}` : ''}`;

function recapMarkdown(ch: Chapter, cat: Catalog): string {
  const r = chapterRecap(ch);
  const s = cat.subjectById.get(ch.subject);
  const out = [`# Récap — ${s?.code ?? ''} ${ficheLabel(ch.part, ch.kind, ch.order, ch.title)} · ${ch.title}`.replace('  ', ' '), ''];
  if (r.keys.length) {
    out.push('## Points clés à maîtriser', '');
    r.keys.forEach((k, i) => out.push(`${i + 1}. ${k}`));
    out.push('');
  }
  if (r.formulas.length) {
    out.push('## Formules à connaître par cœur', '');
    for (const f of r.formulas) out.push(`**${f.title}**`, '', f.body.trim(), '');
  }
  if (r.methodes.length) {
    out.push('## Méthodes', '');
    for (const m of r.methodes) out.push(`**${m.title}**`, '', m.body.trim(), '');
  }
  if (r.pieges.length) {
    out.push('## Pièges', '');
    for (const p of r.pieges) out.push(`**${p.title}**`, '', p.body.trim(), '');
  }
  if (out.length <= 3) out.push('_Cette fiche n’a pas de récapitulatif : ses sections sont des notions, des méthodes ou des exemples. Utiliser `lire_fiche`._');
  return out.join('\n');
}

function exerciseMarkdown(cat: Catalog, ch: Chapter, exerciseId: string): string | undefined {
  const x = cat.exercises.get(exerciseId);
  if (!x) return undefined;
  const s = cat.subjectById.get(x.subjectId);
  return [
    `# ${x.title}`,
    '',
    `Matière : ${s?.name ?? x.subjectId} · fiche ${ficheLabel(ch.part, ch.kind, ch.order, ch.title)} (${ch.title}) · difficulté ${x.difficulty}/3 · ${x.minutes} min · solution : ${x.trust}`,
    '',
    '## Énoncé',
    '',
    x.statement.trim(),
    '',
    ...(x.hints.length ? ['## Indices', '', ...x.hints.map((h) => `- ${h}`), ''] : []),
    ...(x.teacherSolution ? [`## Corrigé du prof${x.teacherSource ? ` (${x.teacherSource})` : ''}`, '', x.teacherSolution.trim(), ''] : []),
    ...(x.explanation ? ['## Explication pas à pas (rédigée par IA)', '', x.explanation.trim(), ''] : []),
    '## Solution',
    '',
    x.solution.trim(),
    '',
    ...(x.final ? ['## Résultat', '', plain(x.final), ''] : []),
    `*Source : ${x.src.map((r) => `${r.file} p.${r.page}`).join(' ; ')}*`
  ].join('\n');
}

/** Exécute un outil. Ne lève jamais : une erreur d'usage revient en texte, pour que l'assistant puisse se corriger. */
export function runTool(name: string, args: Record<string, unknown>, cat: Catalog = loadCatalog()): ToolResult {
  try {
    if (name === 'liste_matieres') return { text: subjectsTable(cat) };

    if (name === 'liste_fiches') {
      const ref = arg(args, 'matiere');
      const subject = ref ? resolveSubject(cat, ref) : undefined;
      if (ref && !subject) return { text: `Matière « ${ref} » inconnue. Identifiants valides : ${cat.subjects.map((s) => s.id).join(', ')}.`, isError: true };
      const kind = arg(args, 'type') as Chapter['kind'] | undefined;
      const fiches = listFiches({ subject, kind }, cat);
      if (!fiches.length) return { text: 'Aucune fiche pour ce filtre.', isError: true };
      return { text: `${fiches.length} fiche(s)${subject ? ` — ${cat.subjectById.get(subject)?.name}` : ''}${kind ? ` (${kind})` : ''} :\n\n${fiches.map(ficheLine).join('\n')}` };
    }

    if (name === 'chercher') {
      const query = arg(args, 'question');
      if (!query) return { text: 'Préciser « question ».', isError: true };
      const ref = arg(args, 'matiere');
      const subject = ref ? resolveSubject(cat, ref) : undefined;
      if (ref && !subject) return { text: `Matière « ${ref} » inconnue.`, isError: true };
      const limit = Math.min(Math.max(Number(args.limite) || 8, 1), 30);
      const hits = searchContent(query, { subject, limit }, cat);
      if (!hits.length) return { text: `Aucun passage ne contient « ${query} ». Essayer d'autres mots, ou \`liste_fiches\` pour parcourir les fiches.` };
      return {
        text: [
          `${hits.length} passage(s) pour « ${query} » :`,
          '',
          ...hits.map((h) => `### ${h.title}\n_fiche ${h.chapter} (\`${h.chapterId}\`) · ${h.type} \`${h.id}\`_\n\n${h.snippet}`),
          '',
          'Pour le texte complet et les sources, appeler `lire_fiche` avec l’identifiant de la fiche.'
        ].join('\n')
      };
    }

    if (name === 'lire_fiche' || name === 'lire_recap') {
      const ref = arg(args, 'fiche');
      if (!ref) return { text: 'Préciser « fiche ».', isError: true };
      const ch = resolveFiche(cat, ref);
      if (!ch) return { text: `Fiche « ${ref} » introuvable. Appeler \`liste_fiches\` pour voir les références disponibles.`, isError: true };
      if (name === 'lire_recap') return { text: recapMarkdown(ch, cat) };
      const include: PackInclude = args.sans_exercices === true ? 'fiches' : 'tout';
      return { text: chapterMarkdown(ch, cat.subjectById.get(ch.subject), include) };
    }

    if (name === 'lire_exercice') {
      const ref = arg(args, 'exercice');
      if (!ref) return { text: 'Préciser « exercice ».', isError: true };
      const direct = cat.exercises.get(ref);
      const x = direct ?? [...cat.exercises.values()].find((e) => norm(`${e.title} ${e.id}`).includes(norm(ref)));
      if (!x) return { text: `Exercice « ${ref} » introuvable.`, isError: true };
      const ch = cat.chapterById.get(x.chapterId)!;
      return { text: exerciseMarkdown(cat, ch, x.id)! };
    }

    const subjectArg = (): { id?: string; error?: ToolResult } => {
      const ref = arg(args, 'matiere');
      if (!ref) return {};
      const id = resolveSubject(cat, ref);
      return id ? { id } : { error: { text: `Matière « ${ref} » inconnue. Identifiants valides : ${cat.subjects.map((s) => s.id).join(', ')}.`, isError: true } };
    };

    if (name === 'liste_annales') {
      const s = subjectArg();
      if (s.error) return s.error;
      return { text: papersList(cat, s.id, arg(args, 'type')) };
    }

    if (name === 'lire_annale') {
      const ref = arg(args, 'sujet');
      if (!ref) return { text: 'Préciser « sujet ».', isError: true };
      const { paper, candidates } = resolvePaper(cat, ref);
      if (!paper) {
        return {
          text: candidates.length
            ? `Plusieurs sujets correspondent à « ${ref} » : ${candidates.slice(0, 12).map((p) => `\`${p.id}\``).join(', ')}. Préciser l'identifiant.`
            : `Sujet « ${ref} » introuvable. Appeler \`liste_annales\` pour voir les identifiants.`,
          isError: true
        };
      }
      return { text: paperMarkdown(cat, paper, args.sans_corrige !== true) };
    }

    if (name === 'liste_sources') {
      const s = subjectArg();
      if (s.error) return s.error;
      return { text: sourcesList(cat, s.id) };
    }

    if (name === 'chercher_source') {
      const query = arg(args, 'question');
      if (!query) return { text: 'Préciser « question ».', isError: true };
      const s = subjectArg();
      if (s.error) return s.error;
      return { text: sourceSearch(cat, query, s.id, Math.min(Math.max(Number(args.limite) || 8, 1), 30)) };
    }

    if (name === 'lire_source') {
      const file = arg(args, 'fichier');
      if (!file) return { text: 'Préciser « fichier ».', isError: true };
      const s = subjectArg();
      if (s.error) return s.error;
      return sourceRead(cat, file, s.id, Number(args.page) || 1, args.page_fin === undefined ? undefined : Number(args.page_fin));
    }

    if (name === 'liste_labos') {
      const s = subjectArg();
      if (s.error) return s.error;
      return { text: labsList(cat, s.id) };
    }

    return { text: `Outil inconnu : ${name}. Outils disponibles : ${TOOLS.map((t) => t.name).join(', ')}.`, isError: true };
  } catch (e) {
    return { text: `Échec de l'outil ${name} : ${(e as Error).message}`, isError: true };
  }
}
