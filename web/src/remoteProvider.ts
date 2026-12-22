/**
 * Le fournisseur de l'assistante quand le modèle n'est pas celui de l'appareil : la partie pure (sans React ni réseau),
 * testée par server/test/remote-provider.test.ts. Deux sortes de fournisseurs, tous deux joints par une adresse :
 *
 *   - « serveur » : un serveur compatible OpenAI sur ton ordinateur (llama.cpp, Ollama…), joint par un lien HTTPS ;
 *   - « agent »  : le pont du PC (`npm run bridge`, server/tools/agent-bridge.ts) qui fait jouer Claude Code ou Antigravity
 *                  (Gemini, Claude, GPT-OSS) avec l'abonnement déjà connecté dans leur ligne de commande.
 *
 * Avec un agent, la consigne et les extraits du cours quittent l'appareil pour le service du fournisseur : le réglage n'existe
 * donc que si l'étudiant l'a activé (`consent`). Le jeton du pont reste dans le stockage de cet appareil ; aucune clé d'API n'existe.
 */

export type ProviderKind = 'server' | 'agent';

export interface Remote {
  url: string;
  model: string;
  kind?: ProviderKind;
  /** Le jeton du pont (jamais une clé d'API d'un service) ; absent pour un serveur sans jeton. */
  token?: string;
  /** L'étudiant a accepté que ses questions partent chez le fournisseur de l'agent. Obligatoire pour `kind: 'agent'`. */
  consent?: boolean;
}

export const BRIDGE_URL = 'http://127.0.0.1:8787';

/** Les agents que le pont sait lancer (server/tools/bridge-core.ts) : le début de l'identifiant d'un modèle (`opencode:…`) dit lequel. */
export type AgentId = 'claude' | 'agy' | 'opencode' | 'codex';

/** Un agent tel que le pont le décrit (`GET /v1/agents`) : installé ou non, et ce qu'on peut faire en un clic. */
export interface AgentInfo {
  id: AgentId;
  label: string;
  blurb: string;
  found: boolean;
  /** Vrai : le pont sait l'installer (npm). Faux : seulement une commande à copier (`install`). */
  oneClick: boolean;
  install: string | null;
  /** Vrai : le bouton « Me connecter » ouvre un terminal de connexion. */
  login: boolean;
  loginHint: string;
}

const AGENT_IDS: AgentId[] = ['claude', 'agy', 'opencode', 'codex'];

/** À quel agent appartient ce modèle du pont : `claude:sonnet`, `agy:…`, `opencode:fournisseur/modèle`, `codex`. Un nom nu est un modèle d'Antigravity. */
export function modelAgent(id: string): AgentId {
  const head = id.split(':')[0] as AgentId;
  return AGENT_IDS.includes(head) ? head : 'agy';
}

/** La liste d'agents du pont, lue sans se fier à sa forme : on ignore ce qui n'est pas dans la liste connue. */
export function parseAgents(body: unknown): AgentInfo[] {
  const list = (body as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(list)) return [];
  return list.flatMap((a: Record<string, unknown>) => {
    if (!AGENT_IDS.includes(a?.id as AgentId) || typeof a.label !== 'string') return [];
    return [{
      id: a.id as AgentId, label: a.label, blurb: typeof a.blurb === 'string' ? a.blurb : '', found: a.found === true, oneClick: a.oneClick === true,
      install: typeof a.install === 'string' ? a.install : null, login: a.login === true, loginHint: typeof a.loginHint === 'string' ? a.loginHint : ''
    }];
  });
}

/** Le jeton d'un lien d'appairage (`https://site/#pont=<jeton>`, ouvert par `npm run bridge`) : seulement un jeton de la bonne forme, sinon rien. */
export function pairingToken(hash: string): string | null {
  const m = /^#pont=([a-f0-9]{24,128})$/i.exec(hash.trim());
  return m ? m[1]! : null;
}

/** L'adresse saisie, nettoyée : https obligatoire (http seulement pour cet ordinateur lui-même), sans « /v1 » ni barre finale. */
export function normalizeRemote(input: string): string | null {
  let text = input.trim();
  if (!text) return null;
  // Sans protocole : https, sauf pour ce PC lui-même (le pont écoute en http sur 127.0.0.1).
  if (!/^[a-z]+:\/\//i.test(text)) text = `${/^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(text) ? 'http' : 'https'}://${text}`;
  try {
    const u = new URL(text);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, '').replace(/\/v1$/, '')}`;
  } catch {
    return null;
  }
}

/** Le réglage tel qu'il a été rangé : on ignore ce qui n'a pas la bonne forme. */
export function parseRemote(raw: string | null): Remote | null {
  try {
    const r = raw ? (JSON.parse(raw) as Partial<Remote>) : null;
    if (!r?.url || typeof r.url !== 'string') return null;
    const kind: ProviderKind = r.kind === 'agent' ? 'agent' : 'server';
    // Un agent sans accord enregistré n'est pas utilisable : rien ne part tant que l'étudiant ne l'a pas activé.
    if (kind === 'agent' && r.consent !== true) return null;
    return { url: r.url, model: r.model || 'local', kind, ...(r.token ? { token: String(r.token) } : {}), ...(kind === 'agent' ? { consent: true } : {}) };
  } catch {
    return null;
  }
}

/** Le fournisseur qui répond, en clair : « Claude (Claude Code) », « Gemini 3.8 Flash (Antigravity) »… */
export function providerLabel(remote: Remote, names: Record<string, string> = {}): string {
  if (remote.kind !== 'agent') return `ton ordinateur (${new URL(remote.url).hostname})`;
  if (names[remote.model]) return names[remote.model]!;
  const agent = modelAgent(remote.model);
  const id = remote.model.includes(':') ? remote.model.slice(remote.model.indexOf(':') + 1) : '';
  if (agent === 'claude') return `Claude ${id} (Claude Code)`;
  if (agent === 'opencode') return `${id || remote.model} (opencode)`;
  if (agent === 'codex') return id ? `${id} (Codex)` : 'Codex';
  return `${id || remote.model} (Antigravity)`;
}

export interface ChatRequest { url: string; headers: Record<string, string>; body: Record<string, unknown> }

/** La requête de discussion : l'adresse, les en-têtes et le corps. Refuse d'écrire pour un agent dont l'étudiant n'a pas accepté l'envoi. */
export function chatRequest(remote: Remote, system: string, messages: { role: 'user' | 'assistant'; content: string }[], maxTokens: number): ChatRequest {
  if (remote.kind === 'agent' && remote.consent !== true) throw new Error("Active d'abord le fournisseur dans les réglages de l'assistante : rien n'est envoyé sans ton accord.");
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (remote.token) headers.authorization = `Bearer ${remote.token}`;
  const body: Record<string, unknown> = {
    model: remote.model,
    stream: true,
    temperature: 0.1,
    max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, ...messages]
  };
  // llama.cpp : pas de réflexion cachée pour une réponse à l'oral (inutile, et ignoré ailleurs, pour un agent).
  if (remote.kind !== 'agent') body.chat_template_kwargs = { enable_thinking: false };
  return { url: `${remote.url}/v1/chat/completions`, headers, body };
}

/** Les modèles proposés par le serveur ou le pont (`GET /v1/models`). */
export function parseModels(body: unknown): { id: string; name: string; free?: boolean }[] {
  const data = (body as { data?: { id?: unknown; name?: unknown; free?: unknown }[]; models?: { name?: unknown }[] } | null)?.data;
  const list = Array.isArray(data) ? data : [];
  return list.flatMap((m) => (typeof m?.id === 'string' ? [{ id: m.id, name: typeof m.name === 'string' ? m.name : m.id, ...(m.free === true ? { free: true } : {}) }] : []));
}

/** Dans quel groupe ranger un modèle du pont : Claude, Gemini ou autre (affichage du choix de fournisseur). */
export function modelFamily(id: string): 'Claude' | 'Gemini' | 'Autre' {
  const x = id.toLowerCase();
  if (x.includes('claude')) return 'Claude';
  if (x.includes('gemini')) return 'Gemini';
  return 'Autre';
}
