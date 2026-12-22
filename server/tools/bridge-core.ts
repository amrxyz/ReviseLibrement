/**
 * Le pont « agent » (tools/agent-bridge.ts) : la partie sans entrée-sortie, testée par server/test/agent-bridge.test.ts.
 *
 * Le pont fait tourner, sur le PC de l'étudiant, la ligne de commande d'un agent déjà connecté à son abonnement
 * (Claude Code : `claude`, ou Antigravity : `agy`, qui propose Gemini, Claude et GPT-OSS) et la montre au site
 * comme un serveur compatible OpenAI. Aucune clé d'API n'existe nulle part : la connexion est celle de la ligne de commande.
 */

export type AgentKind = 'claude' | 'agy' | 'opencode' | 'codex';
export type Backend = { kind: AgentKind; model: string };
export interface ChatMessage { role: string; content: string }

/**
 * Les agents que le pont sait lancer : une liste fermée, ni le nom d'un programme, ni une commande ne viennent jamais d'une requête.
 * `npm` : le paquet installé « -g » en un clic ; `installText` : la commande à copier quand il n'y a pas d'installation en un clic ;
 * `login` : ce que le bouton « Me connecter » lance dans un terminal (la personne se connecte elle-même, rien ne transite par le pont).
 */
export interface AgentSpec {
  id: AgentKind;
  label: string;
  /** Le nom du programme, et la variable d'environnement qui permet d'en donner le chemin. */
  bin: string;
  envBin: string;
  blurb: string;
  verified: boolean;
  npm: string | null;
  installText: string | null;
  login: { file: string; args: string[] } | null;
  loginHint: string;
}

export const AGENTS: AgentSpec[] = [
  {
    id: 'claude', label: 'Claude Code', bin: 'claude', envBin: 'CLAUDE_BIN', blurb: 'Avec ton abonnement Claude', verified: false,
    npm: '@anthropic-ai/claude-code', installText: null, login: { file: 'claude', args: [] }, loginHint: 'Dans le terminal qui s’ouvre, tape /login puis suis les instructions.'
  },
  {
    id: 'agy', label: 'Antigravity (Google)', bin: 'agy', envBin: 'AGY_BIN', blurb: 'Avec ton compte Google : Gemini, Claude, GPT-OSS', verified: true,
    npm: null, installText: 'irm https://antigravity.google/cli/install.ps1 | iex   (macOS / Linux : curl -fsSL https://antigravity.google/cli/install.sh | bash)',
    login: { file: 'agy', args: [] }, loginHint: 'Dans le terminal qui s’ouvre, connecte ton compte Google.'
  },
  {
    id: 'opencode', label: 'opencode', bin: 'opencode', envBin: 'OPENCODE_BIN', blurb: 'Modèles gratuits inclus, sans compte', verified: true,
    npm: 'opencode-ai', installText: null, login: null, loginHint: ''
  },
  {
    id: 'codex', label: 'Codex (OpenAI)', bin: 'codex', envBin: 'CODEX_BIN', blurb: 'Avec ton compte ChatGPT (non testé ici)', verified: false,
    npm: '@openai/codex', installText: null, login: { file: 'codex', args: ['login'] }, loginHint: 'Dans le terminal qui s’ouvre, connecte ton compte ChatGPT.'
  }
];

/** Le modèle choisi quand la requête n'en nomme pas : Codex et Claude ont leur propre défaut. */
const DEFAULT_MODEL: Record<AgentKind, string> = { claude: 'sonnet', agy: 'gemini-3.8-flash-low', opencode: 'opencode/deepseek-v4.1-flash-free', codex: '' };

/** Les modèles que `claude` accepte par alias (le site les propose tels quels). */
export const CLAUDE_ALIASES = ['sonnet', 'opus', 'haiku'];

/**
 * `claude:sonnet` → Claude Code ; `agy:gemini-3.8-flash-low` ou un nom nu → Antigravity ; `opencode:opencode/beam-free` → opencode ;
 * `codex` ou `codex:gpt-5` → Codex. Sans nom : Antigravity, comme avant.
 */
export function pickBackend(model: string | undefined, fallbackAgy = DEFAULT_MODEL.agy): Backend {
  const m = (model ?? '').trim();
  for (const kind of ['claude', 'opencode', 'codex'] as const) {
    if (m === kind || m.startsWith(`${kind}:`)) return { kind, model: m.slice(kind.length + 1) || DEFAULT_MODEL[kind] };
  }
  if (m === 'agy' || !m) return { kind: 'agy', model: fallbackAgy };
  return { kind: 'agy', model: m.startsWith('agy:') ? m.slice(4) || fallbackAgy : m };
}

/** Un nom de modèle ne sert que d'argument de ligne de commande : on refuse tout ce qui n'est pas un identifiant simple. */
export const validModel = (m: string): boolean => /^[\w][\w.:-]{0,79}$/.test(m);

/** Les noms d'opencode ont la forme « fournisseur/modèle » (avec parfois ~ ou @) ; Codex peut se passer de nom (son modèle par défaut). */
export function validBackend(b: Backend): boolean {
  if (b.kind === 'opencode') return /^[A-Za-z0-9][\w.~@+:/-]{0,119}$/.test(b.model) && !b.model.includes('..');
  if (b.kind === 'codex') return b.model === '' || validModel(b.model);
  return validModel(b.model);
}

/**
 * La consigne (rôle « system ») et la conversation, en deux textes. La conversation d'un seul message est envoyée telle quelle ;
 * sinon elle est écrite en dialogue, le modèle répondant au dernier message de l'étudiant.
 */
export function splitConversation(messages: ChatMessage[]): { system: string; prompt: string } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content.trim()).filter(Boolean).join('\n\n');
  const turns = messages.filter((m) => m.role === 'user' || m.role === 'assistant');
  if (turns.length === 1) return { system, prompt: turns[0]!.content.trim() };
  const lines = turns.map((m) => `${m.role === 'user' ? 'ÉTUDIANT' : 'PROF'} : ${m.content.trim()}`);
  return { system, prompt: `Conversation jusqu'ici :\n\n${lines.join('\n\n')}\n\nRéponds uniquement au dernier message de l'ÉTUDIANT, sans répéter le rôle.` };
}

/** Une ligne de commande Windows est limitée à ≈ 32 000 caractères : `agy` reçoit le prompt en argument. */
export const MAX_ARG_PROMPT = 28_000;

const NO_TOOLS = "Réponds directement par du texte, sans utiliser aucun outil (ni fichier, ni commande, ni recherche web).";

/** Les arguments de `claude` : pas d'outil, pas de réglages ni de mémoire du PC, pas de session gardée ; la consigne passe par --system-prompt, la question par l'entrée standard. */
export function claudeArgs(model: string, system: string): string[] {
  return ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence', '--setting-sources', '', '--tools', '', '--disable-slash-commands', '--model', model, '--system-prompt', `${system}\n\n${NO_TOOLS}`.trim()];
}

/** Les arguments d'`agy` : mode « plan » (lecture seule, aucune permission accordée), la consigne est jointe à la question. */
export function agyArgs(model: string, system: string, prompt: string): string[] {
  const text = `${system ? `${system}\n\n${NO_TOOLS}\n\n---\n\n` : ''}${prompt}`;
  return ['--mode', 'plan', '--model', model, '--output-format', 'stream-json', `-p=${text}`];
}

/** opencode : la consigne et la question sont dans un fichier joint (`-f` doit venir en dernier : il accepte plusieurs fichiers et prendrait sinon le message pour l'un d'eux). */
export function opencodeArgs(model: string, dir: string, promptFile: string): string[] {
  return ['run', 'Réponds à la demande décrite dans le fichier joint, en texte seulement et sans utiliser aucun outil.', '--format', 'json', '--dir', dir, '-m', model, '-f', promptFile];
}

/** Aucune permission pour les outils d'opencode, quelle que soit la configuration de la personne : il répond, il ne touche à rien. */
export const OPENCODE_ENV = { OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { edit: 'deny', bash: 'deny', webfetch: 'deny', external_directory: 'deny' } }) };

/** Codex : mode lecture seule, la consigne et la question arrivent sur l'entrée standard (« - »). */
export function codexArgs(model: string): string[] {
  return ['exec', '--sandbox', 'read-only', ...(model ? ['-m', model] : []), '-'];
}

/** Le texte d'un fichier de consigne pour les agents qui lisent un fichier ou l'entrée standard : la consigne, la règle « pas d'outil », puis la question. */
export function promptText(system: string, prompt: string): string {
  return `${system ? `${system}

${NO_TOOLS}

---

` : ''}${prompt}`;
}

export type BridgeEvent = { type: 'delta'; text: string } | { type: 'error'; message: string } | { type: 'end' };

const parse = (line: string): Record<string, any> | null => {
  try {
    const v = JSON.parse(line);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};

/** Une ligne du flux d'`agy` (--output-format stream-json). */
export function agyEvent(line: string): BridgeEvent | null {
  const o = parse(line);
  if (!o) return null;
  if (o.event === 'step_update' && o.step_update?.step_type === 'agent_response' && typeof o.step_update.text_delta === 'string') {
    return o.step_update.text_delta ? { type: 'delta', text: o.step_update.text_delta } : null;
  }
  if (o.event === 'result') {
    return o.result?.status === 'SUCCESS' ? { type: 'end' } : { type: 'error', message: `Antigravity a répondu une erreur (${String(o.result?.status ?? 'inconnue')}).` };
  }
  return null;
}

/**
 * Une ligne du flux de `claude` (--output-format stream-json --include-partial-messages). Si le texte n'est pas arrivé morceau par morceau,
 * le message complet de l'assistant le remplace (`streamed` : des morceaux ont déjà été envoyés).
 */
export function claudeEvent(line: string, streamed: boolean): BridgeEvent | null {
  const o = parse(line);
  if (!o) return null;
  if (o.type === 'stream_event' && o.event?.type === 'content_block_delta' && o.event.delta?.type === 'text_delta') {
    return o.event.delta.text ? { type: 'delta', text: o.event.delta.text } : null;
  }
  if (o.type === 'assistant') {
    if (o.error === 'authentication_failed') return { type: 'error', message: "Claude Code n'est pas connecté : lance `claude` dans un terminal, puis /login." };
    if (o.error) return { type: 'error', message: `Claude Code a répondu une erreur (${String(o.error)}).` };
    if (!streamed) {
      const text = (o.message?.content ?? []).filter((b: { type?: string }) => b.type === 'text').map((b: { text?: string }) => b.text ?? '').join('');
      return text ? { type: 'delta', text } : null;
    }
    return null;
  }
  if (o.type === 'result') return o.is_error ? { type: 'error', message: 'Claude Code a répondu une erreur.' } : { type: 'end' };
  return null;
}

/** Une ligne du flux d'opencode (`--format json`) : le texte arrive par blocs complets (`text`), la fin par `step_finish` avec la raison « stop ». */
export function opencodeEvent(line: string): BridgeEvent | null {
  const o = parse(line);
  if (!o) return null;
  if (o.type === 'text' && typeof o.part?.text === 'string') return o.part.text ? { type: 'delta', text: o.part.text } : null;
  if (o.type === 'error') {
    const message = String(o.error?.data?.message ?? o.error?.message ?? '');
    return { type: 'error', message: /auth|api key|credential|unauthori/i.test(message) ? "opencode n'a pas accès à ce modèle : choisis un modèle gratuit (-free) ou connecte un compte avec `opencode auth login`." : 'opencode a répondu une erreur.' };
  }
  if (o.type === 'step_finish' && o.part?.reason === 'stop') return { type: 'end' };
  return null;
}

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
/** La sortie d'un agent qui écrit du texte simple (Codex) : sans les codes de couleur du terminal. */
export const plainText = (chunk: string): string => chunk.replace(ANSI, '').replace(/\r/g, '');

/**
 * Comment lancer un programme : sous Windows, un script npm (« .cmd ») ne se lance que par l'interpréteur de commandes, avec chaque argument entre guillemets.
 * On refuse alors tout argument ou chemin qui contient un caractère que cet interpréteur interpréterait.
 */
export function launchSpec(bin: string, args: string[], platform: string = process.platform): { file: string; args: string[]; shell: boolean } {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(bin)) return { file: bin, args, shell: false };
  const unsafe = /["'`$&|;<>%^\n\r]/;
  if ([bin, ...args].some((a) => unsafe.test(a))) throw new Error('Un chemin contient un caractère spécial que Windows ne sait pas passer sûrement : déplace le dossier ou définis le chemin du programme.');
  return { file: `"${bin}"`, args: args.map((a) => `"${a}"`), shell: true };
}

/** Les modèles d'`opencode models` : un identifiant « fournisseur/modèle » par ligne ; ceux qui finissent par « -free » sont gratuits. */
export function parseOpencodeModels(output: string): { id: string; name: string; free: boolean }[] {
  return output
    .replace(ANSI, '')
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/)[0] ?? '')
    .filter((id) => id.includes('/') && validBackend({ kind: 'opencode', model: id }))
    .slice(0, 400)
    .map((id) => ({ id: `opencode:${id}`, name: `${id} (opencode)`, free: /-free$/.test(id) }));
}

/** Les origines autorisées à parler au pont : le site et le serveur de développement, jamais une page quelconque. */
export function allowedOrigins(extra: string[] = []): string[] {
  return ['http://localhost:4000', 'http://127.0.0.1:4000', 'http://localhost:5173', 'http://127.0.0.1:5173', ...extra];
}

/** Les en-têtes CORS pour cette origine, ou `null` si elle n'est pas autorisée. `Access-Control-Allow-Private-Network` : Chrome le demande pour qu'un site HTTPS joigne 127.0.0.1. */
export function corsHeaders(origin: string | undefined, allowed: string[]): Record<string, string> | null {
  if (!origin || !allowed.includes(origin)) return null;
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-private-network': 'true',
    vary: 'Origin'
  };
}

/** Le jeton du pont (affiché au lancement, recopié dans le panneau) : comparé sans s'arrêter au premier caractère différent. */
export function tokenOk(header: string | undefined, token: string): boolean {
  const given = /^Bearer (.+)$/.exec(header ?? '')?.[1] ?? '';
  if (given.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= given.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

/** Les modèles d'`agy models` : une ligne « identifiant<TAB>nom ». */
export function parseAgyModels(output: string): { id: string; name: string }[] {
  return output
    .split(/\r?\n/)
    .map((l) => l.split('\t'))
    .filter((p) => p.length >= 2 && validModel(p[0]!.trim()))
    .map((p) => ({ id: p[0]!.trim(), name: p[1]!.trim() }));
}
