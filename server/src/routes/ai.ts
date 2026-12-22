/**
 * Brancher une IA sur le contenu du site.
 *
 * Deux sorties, un même contenu :
 *  - le serveur MCP local (`server/tools/mcp.ts`), que Claude Desktop, Claude Code
 *    et Gemini CLI savent lancer : l'assistant interroge alors les fiches à la demande ;
 *  - les packs de contexte Markdown (`/api/ai/pack`), à déposer dans un projet Claude,
 *    un Gem ou les connaissances d'un GPT quand le client ne peut pas joindre de
 *    serveur local (c'est le cas de ChatGPT).
 *
 * La configuration annoncée ici est construite à partir des chemins réels de la
 * machine : recopier une commande fausse serait la première cause d'échec.
 */
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { TOOLS } from '../ai/tools.ts';
import { askDocument, type AskKind } from '../ai/ask.ts';
import { packCatalogue, packMarkdown, type PackInclude, type PackScope } from '../ai/pack.ts';
import { ROOT, config } from '../config.ts';
import { catalog } from '../content/catalog.ts';
import { HttpError } from '../http.ts';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { RateLimiter } from '../auth/rateLimit.ts';

export const ai = new Hono<AppEnv>();
ai.use('*', requireAuth);

/**
 * Un pack peut peser plusieurs centaines de kilo-octets de Markdown construit à la volée :
 * on le limite par utilisateur, sans gêner l'usage normal (quelques téléchargements par séance).
 */
const packLimit = new RateLimiter(20, 10 * 60_000);

/** Chemin absolu du serveur MCP : le client le lance avec `node <ce fichier>`. */
const MCP_FILE = resolve(ROOT, 'server', 'tools', 'mcp.ts');
const MCP_NAME = 'reviselibre';
const MCP_COMMAND = 'node';

interface Snippet { client: string; title: string; language: 'json' | 'bash'; code: string; note: string }

/** Les trois clients qui savent lancer un serveur local (voir la page « Connecter une IA »). */
const snippets = (file: string): Snippet[] => {
  const desktop = JSON.stringify({ mcpServers: { [MCP_NAME]: { command: MCP_COMMAND, args: [file] } } }, null, 2);
  const cli = `claude mcp add --scope user ${MCP_NAME} -- ${MCP_COMMAND} "${file}"`;
  const gemini = JSON.stringify({ mcpServers: { [MCP_NAME]: { command: MCP_COMMAND, args: [file], env: {} } } }, null, 2);
  return [
    {
      client: 'claude-desktop',
      title: 'Claude Desktop',
      language: 'json',
      code: desktop,
      note:
        'À fusionner dans `claude_desktop_config.json` (Windows : %APPDATA%\\Claude\\, macOS : ~/Library/Application Support/Claude/), ' +
        'puis quitter complètement Claude et le rouvrir. Le contenu doit être sur le même disque que Claude : c\'est ici ton cas.'
    },
    {
      client: 'claude-code',
      title: 'Claude Code (terminal)',
      language: 'bash',
      code: cli,
      note: 'Une seule commande : le serveur est enregistré pour ton utilisateur. `claude mcp list` vérifie qu\'il répond, `/mcp` dans une session montre ses outils.'
    },
    {
      client: 'gemini-cli',
      title: 'Gemini CLI',
      language: 'json',
      code: gemini,
      note: 'À ajouter dans ~/.gemini/settings.json, à la racine du fichier (sous `mcpServers`). Relancer Gemini CLI ensuite.'
    }
  ];
};

/**
 * Consigne de cadrage : elle transforme un assistant bavard en assistant qui
 * répond sur le contenu réel, cite ses sources et avoue quand il ne sait pas.
 */
const PROMPT = [
  'Tu es mon assistant de révision.',
  "Tu réponds uniquement à partir du contenu que je te fournis (fiches de cours, fiches de TD, cartes mémoire, QCM et exercices corrigés), jamais d'après ce que tu crois savoir du programme.",
  '',
  'Règles de réponse :',
  '1. Cite la source exacte de chaque affirmation, telle qu\'elle apparaît dans le contenu : nom du PDF et page (« Maths-CM1-Intro.pdf p.12 »). Si je te demande d\'où ça vient, tu dois pouvoir le dire.',
  '2. Si l\'information n\'est pas dans le contenu, dis-le franchement et propose la question à poser à mon enseignant. Ne complète jamais un trou avec des souvenirs généraux.',
  '3. Le contenu a été rédigé par une IA à partir des PDF, sans relecture d\'un enseignant : si une formule ou un calcul te paraît faux, signale-le et montre le raisonnement qui ne tombe pas juste.',
  '4. Réponds en français, en une réponse structurée : ce qu\'il faut retenir, la formule ou la méthode exacte, puis un exemple court.',
  '5. Pour m\'entraîner, interroge-moi avec des questions du type de celles du TD (pas des définitions), une question à la fois, et corrige-moi en expliquant l\'erreur.',
  '',
  'Commence par me demander sur quelle matière et quelle fiche je veux travailler.'
].join('\n');

ai.get('/ai/config', (c) => {
  const cat = catalog();
  // Le chemin réel du serveur n'est pas une information à donner à tout étudiant : seul l'administrateur le voit.
  const file = c.get('user').role === 'admin' ? MCP_FILE : '<dossier du projet>/server/tools/mcp.ts';
  const packs = packCatalogue(cat).map((p) => ({
    scope: p.scope,
    id: p.id,
    label: p.label,
    url: `/api/ai/pack?scope=${p.scope}&include=fiches${p.id ? `&id=${encodeURIComponent(p.id)}` : ''}`,
    chapters: p.stats.chapters,
    questions: p.stats.questions,
    exercises: p.stats.exercises,
    kchars: Math.round(p.stats.chars / 100) / 10
  }));
  return c.json({
    mcp: { name: MCP_NAME, command: MCP_COMMAND, file, args: [file], snippets: snippets(file) },
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description })),
    packs,
    prompt: PROMPT,
    totals: {
      subjects: cat.subjects.length,
      chapters: cat.chapters.length,
      questions: cat.questions.size,
      exercises: cat.exercises.size
    }
  });
});

/** Le pack lui-même : un fichier Markdown, téléchargé puis donné à l'assistant. */
ai.get('/ai/pack', (c) => {
  const key = String(c.get('user').id);
  const wait = packLimit.retryAfter(key);
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de packs téléchargés. Réessaie dans ${Math.ceil(wait / 60)} min.`);
  packLimit.hit(key);
  const kind = c.req.query('scope') ?? 'site';
  const id = c.req.query('id') ?? '';
  const include: PackInclude = c.req.query('include') === 'tout' ? 'tout' : 'fiches';
  const scope: PackScope =
    kind === 'subject' ? { kind: 'subject', id } : kind === 'chapter' ? { kind: 'chapter', id } : { kind: 'site' };
  const pack = packMarkdown(scope, include, catalog());
  if (!pack) throw new HttpError(404, 'not_found', 'Matière ou fiche inconnue.');
  return new Response(pack.markdown, {
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'content-disposition': `attachment; filename="${pack.filename}"`,
      'cache-control': 'no-store',
      'x-content-chars': String(pack.stats.chars)
    }
  });
});

/**
 * Le document du bouton « Demander à une IA » : consignes + contenu de la page (fiche, exercice, sujet), prêt à coller dans
 * l'assistant de son choix. Le corrigé n'est joint que si l'étudiant le demande (`solution=1`).
 */
ai.get('/ai/ask', (c) => {
  const key = String(c.get('user').id);
  const wait = packLimit.retryAfter(key);
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de demandes. Réessaie dans ${Math.ceil(wait / 60)} min.`);
  packLimit.hit(key);
  const kind = c.req.query('kind');
  const id = c.req.query('id') ?? '';
  if (kind !== 'cm' && kind !== 'td' && kind !== 'chapter' && kind !== 'exercise' && kind !== 'paper') throw new HttpError(422, 'bad_request', 'Type de contenu inconnu.');
  const doc = askDocument(kind as AskKind, id, c.req.query('solution') === '1', catalog());
  if (!doc) throw new HttpError(404, 'not_found', 'Contenu introuvable.');
  return c.json(doc);
});

/** Où en est le contenu qu'on donne à une IA : utile pour vérifier un pack sans le télécharger. */
ai.get('/ai/status', (c) => {
  const cat = catalog();
  const chapters = cat.chapters;
  const withVideos = chapters.filter((ch) => ch.videos.length).length;
  const formulas = chapters.reduce((n, ch) => n + ch.sections.filter((s) => s.kind === 'formule').length, 0);
  const admin = c.get('user').role === 'admin';
  return c.json({
    ...(admin ? { contentDir: config.contentDir } : {}),
    chapters: chapters.length,
    withVideos,
    formulas,
    problems: cat.problems.length
  });
});
