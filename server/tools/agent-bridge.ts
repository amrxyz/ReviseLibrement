/**
 * Le pont « agent » : fait jouer à Claude Code, à Antigravity (Gemini, Claude, GPT-OSS), à opencode (modèles gratuits) ou à Codex le rôle de
 * l'assistante du site, avec l'abonnement déjà connecté dans leur ligne de commande. Il tourne sur ton PC et se montre au site comme un serveur
 * compatible OpenAI, que le panneau « Qui me fait parler ? » de l'assistante joint (voir web/src/remoteProvider.ts). Le même panneau
 * sait, par le pont, voir quels agents sont installés, en installer un (npm) et ouvrir le terminal de connexion : tout se règle en un clic.
 *
 *   npm run bridge                 écoute sur http://127.0.0.1:8787 et ouvre le site déjà appairé (le jeton passe dans le lien, après le #)
 *   npm run bridge -- --no-open    sans ouvrir le navigateur : le jeton s'affiche, à coller dans le panneau
 *   BRIDGE_PORT=9000 npm run bridge   autre port
 *   BRIDGE_ORIGINS=https://autre.site  origines supplémentaires autorisées ; BRIDGE_SITE=https://… le site à ouvrir
 *   CLAUDE_BIN, AGY_BIN, OPENCODE_BIN, CODEX_BIN   chemins des programmes s'ils ne sont pas dans le PATH
 *
 * Sécurité : écoute sur 127.0.0.1 seulement ; refuse toute origine qui n'est pas le site ; exige le jeton (même pour installer ou se connecter) ;
 * les agents sont lancés sans outil (claude --tools "", agy --mode plan, opencode en refus total, codex en lecture seule) dans un dossier vide ;
 * les programmes, paquets et commandes de connexion viennent d'une liste fermée ; ni les questions, ni le jeton ne sont écrits dans le journal.
 */
import { spawn, execFile } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import {
  AGENTS, agyArgs, agyEvent, allowedOrigins, claudeArgs, claudeEvent, CLAUDE_ALIASES, codexArgs, corsHeaders, launchSpec, MAX_ARG_PROMPT, OPENCODE_ENV,
  opencodeArgs, opencodeEvent, parseAgyModels, parseOpencodeModels, pickBackend, plainText, promptText, splitConversation, tokenOk, validBackend,
  type AgentSpec, type Backend, type BridgeEvent, type ChatMessage
} from './bridge-core.ts';

const PORT = Number(process.env.BRIDGE_PORT ?? 8787);
const SITE = process.env.BRIDGE_SITE || 'http://localhost:4000';
const ORIGINS = allowedOrigins((process.env.BRIDGE_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
const TIMEOUT_MS = 180_000;
const MAX_PARALLEL = 2;

/** Le jeton est gardé hors du dépôt, dans le dossier personnel : il ne change pas à chaque lancement. */
function loadToken(): string {
  if (process.env.BRIDGE_TOKEN) return process.env.BRIDGE_TOKEN;
  const file = join(homedir(), '.revise-bridge', 'token');
  try {
    const saved = readFileSync(file, 'utf8').trim();
    if (saved.length >= 24) return saved;
  } catch { /* premier lancement */ }
  const fresh = randomBytes(24).toString('hex');
  mkdirSync(join(homedir(), '.revise-bridge'), { recursive: true });
  writeFileSync(file, fresh, { mode: 0o600 });
  return fresh;
}
const TOKEN = loadToken();

/** Un dossier vide où les agents travaillent : ils n'y trouvent ni code ni notes. */
const WORKDIR = mkdtempSync(join(tmpdir(), 'revise-bridge-'));
let running = 0;

const send = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra });
  res.end(JSON.stringify(body));
};

/** Le programme de l'agent : le chemin donné par la variable d'environnement, sinon le premier du PATH (avec les extensions de Windows). */
function findBin(a: Pick<AgentSpec, 'bin' | 'envBin'>): string | null {
  const given = process.env[a.envBin];
  const names = given ? [given] : [a.bin];
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const name of names) {
    const dirs = isAbsolute(name) ? [''] : (process.env.PATH ?? '').split(delimiter).filter(Boolean);
    for (const dir of dirs) {
      for (const ext of exts) {
        const candidate = dir ? join(dir, name + ext) : name + ext;
        try {
          if (statSync(candidate).isFile()) return candidate;
        } catch { /* suivant */ }
      }
    }
  }
  return null;
}
const spec = (id: string): AgentSpec | undefined => AGENTS.find((a) => a.id === id);

function run(a: AgentSpec, args: string[], timeout: number): Promise<{ ok: boolean; out: string }> {
  const bin = findBin(a);
  if (!bin) return Promise.resolve({ ok: false, out: '' });
  let launch;
  try {
    launch = launchSpec(bin, args);
  } catch {
    return Promise.resolve({ ok: false, out: '' });
  }
  return new Promise((resolve) => {
    execFile(launch.file, launch.args, { timeout, shell: launch.shell, windowsHide: true, cwd: WORKDIR, maxBuffer: 4 << 20 }, (err, stdout) => resolve({ ok: !err, out: String(stdout ?? '') }));
  });
}

type ModelInfo = { id: string; name: string; free?: boolean };
let modelCache: { at: number; list: ModelInfo[] } | null = null;
async function listModels(): Promise<ModelInfo[]> {
  if (modelCache && Date.now() - modelCache.at < 5 * 60_000) return modelCache.list;
  const list: ModelInfo[] = [];
  const [claude, agy, opencode] = await Promise.all([run(spec('claude')!, ['--version'], 10_000), run(spec('agy')!, ['models'], 20_000), run(spec('opencode')!, ['models'], 30_000)]);
  if (claude.ok) for (const a of CLAUDE_ALIASES) list.push({ id: `claude:${a}`, name: `Claude ${a[0]!.toUpperCase()}${a.slice(1)} (Claude Code)` });
  if (agy.ok) for (const m of parseAgyModels(agy.out)) list.push({ id: `agy:${m.id}`, name: `${m.name} (Antigravity)` });
  if (opencode.ok) list.push(...parseOpencodeModels(opencode.out).sort((a, b) => Number(b.free) - Number(a.free)));
  if (findBin(spec('codex')!)) list.push({ id: 'codex', name: 'Codex (modèle par défaut)' });
  modelCache = { at: Date.now(), list };
  return list;
}

/** Ce que le panneau affiche : chaque agent de la liste, installé ou non, et ce qu'on peut faire en un clic. */
function listAgents() {
  return AGENTS.map((a) => ({
    id: a.id, label: a.label, blurb: a.blurb, verified: a.verified, found: !!findBin(a),
    oneClick: !!a.npm, install: a.npm ? `npm install -g ${a.npm}` : a.installText,
    login: !!a.login, loginHint: a.loginHint
  }));
}

/** Installe un agent de la liste avec `npm install -g` (le nom du paquet vient de la liste fermée, jamais de la requête). */
async function installAgent(a: AgentSpec): Promise<{ ok: boolean; output: string }> {
  if (!a.npm) return { ok: false, output: "Cet agent ne s'installe pas avec npm : copie la commande affichée dans un terminal." };
  const npm = findBin({ bin: 'npm', envBin: 'NPM_BIN' });
  if (!npm) return { ok: false, output: 'npm est introuvable : installe Node.js (https://nodejs.org), puis recommence.' };
  let launch;
  try {
    launch = launchSpec(npm, ['install', '-g', a.npm]);
  } catch (e) {
    return { ok: false, output: (e as Error).message };
  }
  return new Promise((resolve) => {
    execFile(launch.file, launch.args, { timeout: 300_000, shell: launch.shell, windowsHide: true, maxBuffer: 5_000_000 }, (err, stdout, stderr) => {
      modelCache = null;
      resolve({ ok: !err, output: `${stdout}${stderr}`.trim().slice(-600) });
    });
  });
}

/** Ouvre un terminal qui lance la commande de connexion de l'agent. La commande vient de la liste fermée ; la personne se connecte elle-même dedans. */
function openLogin(a: AgentSpec): { ok: boolean; message?: string } {
  if (!a.login) return { ok: false, message: "Cet agent n'a pas de connexion à faire." };
  if (!findBin(a)) return { ok: false, message: `${a.label} n'est pas installé.` };
  const command = [a.login.file, ...a.login.args].join(' ');
  try {
    if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', '""', 'cmd.exe', '/k', command], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('osascript', ['-e', `tell application "Terminal" to do script "${command}"`, '-e', 'tell application "Terminal" to activate'], { detached: true, stdio: 'ignore' }).unref();
    else spawn('x-terminal-emulator', ['-e', command], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    return { ok: false, message: "Impossible d'ouvrir un terminal : lance la commande à la main." };
  }
  modelCache = null;
  return { ok: true };
}

/** Lance l'agent et rend sa réponse morceau par morceau. */
async function* ask(backend: Backend, messages: ChatMessage[], signal: AbortSignal): AsyncGenerator<BridgeEvent> {
  const { system, prompt } = splitConversation(messages);
  const agent = spec(backend.kind)!;
  const bin = findBin(agent);
  if (!bin) {
    yield { type: 'error', message: `${agent.label} n'est pas installé sur ce PC : installe-le depuis les réglages de l'assistante.` };
    return;
  }
  let args: string[];
  let stdin: string | null = null;
  let env: NodeJS.ProcessEnv = process.env;
  let promptFile: string | null = null;
  if (backend.kind === 'claude') {
    args = claudeArgs(backend.model, system);
    stdin = prompt;
  } else if (backend.kind === 'agy') {
    args = agyArgs(backend.model, system, prompt);
    if (args[args.length - 1]!.length > MAX_ARG_PROMPT) {
      yield { type: 'error', message: 'La question et les extraits sont trop longs pour Antigravity.' };
      return;
    }
  } else if (backend.kind === 'opencode') {
    // la consigne et la question sont jointes dans un fichier du dossier de travail, supprimé ensuite
    promptFile = join(WORKDIR, `prompt-${randomBytes(6).toString('hex')}.md`);
    writeFileSync(promptFile, promptText(system, prompt), 'utf8');
    args = opencodeArgs(backend.model, WORKDIR, promptFile);
    env = { ...process.env, ...OPENCODE_ENV };
  } else {
    args = codexArgs(backend.model);
    stdin = promptText(system, prompt);
  }
  let launch;
  try {
    launch = launchSpec(bin, args);
  } catch (e) {
    if (promptFile) rmSync(promptFile, { force: true });
    yield { type: 'error', message: (e as Error).message };
    return;
  }
  const child = spawn(launch.file, launch.args, { cwd: WORKDIR, env, shell: launch.shell, windowsHide: true, stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
  const stop = () => child.kill();
  signal.addEventListener('abort', stop);
  let spawnError = '';
  child.on('error', () => { spawnError = `Impossible de lancer ${agent.label}.`; });
  if (stdin !== null) {
    child.stdin!.on('error', () => undefined);
    child.stdin!.end(stdin);
  }
  child.stderr!.resume();

  // Claude Code, Antigravity et opencode écrivent des événements JSON, un par ligne ; Codex écrit du texte simple.
  const json = backend.kind !== 'codex';
  let buf = '';
  let streamed = false;
  let ended = false;
  try {
    const exit = new Promise<void>((r) => child.once('close', () => r()));
    for await (const chunk of child.stdout!) {
      if (!json) {
        const text = plainText(String(chunk));
        if (text) {
          streamed = true;
          yield { type: 'delta', text };
        }
        continue;
      }
      buf += String(chunk);
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const ev = backend.kind === 'claude' ? claudeEvent(line, streamed) : backend.kind === 'opencode' ? opencodeEvent(line) : agyEvent(line);
        if (!ev) continue;
        if (ev.type === 'delta') streamed = true;
        if (ev.type === 'end') ended = true;
        yield ev;
        if (ev.type === 'error') return;
      }
    }
    await exit;
    if (spawnError) yield { type: 'error', message: spawnError };
    else if (!ended && !signal.aborted && !streamed) yield { type: 'error', message: 'Aucune réponse de l’agent (est-il connecté ?).' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    child.kill();
    if (promptFile) rmSync(promptFile, { force: true });
  }
}

async function readJson(req: IncomingMessage, max = 256_000): Promise<unknown> {
  let size = 0;
  const parts: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new Error('too_large');
    parts.push(c as Buffer);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

const server = createServer(async (req, res) => {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const cors = corsHeaders(origin, ORIGINS);
  // Une page web d'un autre site ne peut rien : même sans jeton, elle n'obtient aucun en-tête CORS.
  if (origin && !cors) return send(res, 403, { error: { message: 'Origine non autorisée.' } });
  const headers = cors ?? {};
  if (req.method === 'OPTIONS') {
    res.writeHead(204, headers);
    return void res.end();
  }
  if (!tokenOk(req.headers.authorization, TOKEN)) return send(res, 401, { error: { message: 'Jeton du pont manquant ou faux.' } }, headers);

  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/v1/models') {
    const models = await listModels();
    return send(res, 200, { data: models.map((m) => ({ id: m.id, name: m.name, object: 'model', ...(m.free ? { free: true } : {}) })) }, headers);
  }
  // Le réglage en un clic : quels agents sont installés, en installer un, ouvrir son terminal de connexion.
  if (req.method === 'GET' && url.pathname === '/v1/agents') return send(res, 200, { agents: listAgents() }, headers);
  if (req.method === 'POST' && (url.pathname === '/v1/agents/install' || url.pathname === '/v1/agents/login')) {
    let body: { agent?: unknown };
    try {
      body = (await readJson(req, 4_000)) as typeof body;
    } catch {
      return send(res, 400, { error: { message: 'Requête illisible.' } }, headers);
    }
    const agent = typeof body.agent === 'string' ? spec(body.agent) : undefined;
    if (!agent) return send(res, 400, { error: { message: 'Agent inconnu.' } }, headers);
    if (url.pathname.endsWith('/login')) {
      const r = openLogin(agent);
      return send(res, r.ok ? 200 : 400, r.ok ? { ok: true } : { error: { message: r.message } }, headers);
    }
    const r = await installAgent(agent);
    return send(res, r.ok ? 200 : 500, r.ok ? { ok: true } : { error: { message: r.output } }, headers);
  }
  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    let body: { model?: string; stream?: boolean; messages?: ChatMessage[] };
    try {
      body = (await readJson(req)) as typeof body;
    } catch {
      return send(res, 400, { error: { message: 'Requête illisible.' } }, headers);
    }
    const messages = (body.messages ?? []).filter((m) => m && typeof m.content === 'string' && ['system', 'user', 'assistant'].includes(m.role));
    if (!messages.some((m) => m.role === 'user')) return send(res, 400, { error: { message: 'Aucune question.' } }, headers);
    const backend = pickBackend(body.model);
    if (!validBackend(backend)) return send(res, 400, { error: { message: 'Nom de modèle invalide.' } }, headers);
    if (running >= MAX_PARALLEL) return send(res, 429, { error: { message: 'Le pont est occupé : réessaie dans un instant.' } }, headers);

    running++;
    const ctrl = new AbortController();
    res.on('close', () => ctrl.abort());
    const id = `chatcmpl-${randomBytes(6).toString('hex')}`;
    const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: body.model ?? backend.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    try {
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', ...headers });
        for await (const ev of ask(backend, messages, ctrl.signal)) {
          if (ev.type === 'delta') res.write(chunk({ content: ev.text }));
          else if (ev.type === 'error') { res.write(`data: ${JSON.stringify({ error: { message: ev.message } })}\n\n`); break; }
        }
        res.write(chunk({}, 'stop'));
        res.end('data: [DONE]\n\n');
      } else {
        let text = '';
        let error = '';
        for await (const ev of ask(backend, messages, ctrl.signal)) {
          if (ev.type === 'delta') text += ev.text;
          else if (ev.type === 'error') error = ev.message;
        }
        if (error && !text) return send(res, 502, { error: { message: error } }, headers);
        send(res, 200, { id, object: 'chat.completion', model: body.model ?? backend.model, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }] }, headers);
      }
    } finally {
      running--;
    }
    return;
  }
  send(res, 404, { error: { message: 'Introuvable.' } }, headers);
});

if (!existsSync(WORKDIR)) mkdirSync(WORKDIR, { recursive: true });
server.listen(PORT, '127.0.0.1', () => {
  // Le jeton voyage dans le fragment du lien (après le #) : il n'est jamais envoyé au serveur du site, la page le range sur cet appareil puis l'efface de la barre d'adresse.
  const pairing = `${SITE}/#pont=${TOKEN}`;
  console.log(`Pont agent prêt : http://127.0.0.1:${PORT}`);
  console.log(`Règle-le en un clic : ${process.argv.includes('--no-open') ? 'ouvre ce lien' : "le site s'ouvre tout seul, sinon ouvre ce lien"}\n\n  ${pairing}\n`);
  console.log(`Ou colle ce jeton dans le panneau de l'assistante :\n\n  ${TOKEN}\n`);
  console.log('Origines autorisées :', ORIGINS.join(', '));
  void listModels().then((m) => console.log(m.length ? `Modèles disponibles : ${m.length} (${[...new Set(m.map((x) => x.id.split(':')[0]))].join(', ')})` : "Aucun agent trouvé : installe-en un depuis les réglages de l'assistante."));
  if (!process.argv.includes('--no-open') && process.env.BRIDGE_OPEN !== '0') {
    try {
      if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', '""', pairing], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [pairing], { detached: true, stdio: 'ignore' }).unref();
    } catch { /* le lien est affiché plus haut */ }
  }
});
