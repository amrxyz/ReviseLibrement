import { endsCleanly, EXTRA, inOpenBlock } from './answerFormat';
import type { Guard } from './answerGuard';
import type { Budget, ChatTurn } from './localModel';
import { takeSentences } from './speechText';
import { chatRequest, pairingToken, parseAgents, parseModels, parseRemote, type AgentInfo, type Remote } from './remoteProvider.ts';

export { normalizeRemote, providerLabel, BRIDGE_URL, type AgentInfo, type Remote } from './remoteProvider.ts';

/**
 * « Mon ordinateur » : le modèle tourne sur le PC de l'étudiant (llama.cpp, Ollama, LM Studio…) et l'iPad ou l'iPhone n'ont plus qu'à
 * envoyer la consigne et afficher la réponse. Aucune mémoire de l'appareil n'est employée, et le PC peut faire tourner un modèle bien plus
 * gros. Le lien est un serveur compatible OpenAI, joint en HTTPS (Tailscale ou Cloudflare Tunnel : Safari refuse l'HTTP depuis un site HTTPS).
 * L'adresse est propre à l'appareil : rangée dans son stockage, jamais envoyée au serveur du site.
 */

const KEY = 'revise.assistantRemote';

/** Une erreur renvoyée par le fournisseur au milieu du flux (agent non connecté, quota…). */
class ProviderError extends Error {}

export function getRemote(): Remote | null {
  try {
    return parseRemote(window.localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function setRemote(remote: Remote | null): void {
  try {
    if (remote) window.localStorage.setItem(KEY, JSON.stringify(remote));
    else window.localStorage.removeItem(KEY);
  } catch {
    /* stockage indisponible : le réglage vaut pour cette visite seulement */
  }
}

/** Le serveur (ou le pont) répond-il, et quels modèles propose-t-il ? */
export async function testRemote(url: string, token?: string): Promise<{ ok: true; model: string; models: { id: string; name: string; free?: boolean }[] } | { ok: false; message: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    const res = await fetch(`${url}/v1/models`, { signal: ctrl.signal, ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) });
    if (res.status === 401) return { ok: false, message: 'Jeton refusé : recopie celui qu’affiche le pont au lancement.' };
    if (!res.ok) return { ok: false, message: `Le serveur a répondu une erreur (${res.status}).` };
    const body = (await res.json().catch(() => null)) as { models?: { name?: string }[] } | null;
    const models = parseModels(body);
    return { ok: true, model: models[0]?.id ?? body?.models?.[0]?.name ?? 'local', models };
  } catch {
    return { ok: false, message: "Je n'arrive pas à joindre ton ordinateur : est-il allumé, le serveur (ou le pont) lancé, et l'adresse exacte ?" };
  } finally {
    clearTimeout(timer);
  }
}

/** Le lien d'appairage ouvert par `npm run bridge` (`/#pont=<jeton>`) : le jeton est mis de côté dès le chargement du site (main.tsx), car la redirection vers la connexion efface le lien ; on le rend ici une seule fois. */
const PAIRING_KEY = 'revise.pairing';

export function stashPairing(): void {
  try {
    const token = pairingToken(window.location.hash);
    if (!token) return;
    window.sessionStorage.setItem(PAIRING_KEY, token);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    /* stockage indisponible : le lien devra être rouvert une fois connecté */
  }
}

export function takePairing(): string | null {
  try {
    stashPairing();
    const token = window.sessionStorage.getItem(PAIRING_KEY);
    if (token) window.sessionStorage.removeItem(PAIRING_KEY);
    return token && pairingToken(`#pont=${token}`);
  } catch {
    return null;
  }
}

/** Les agents que le pont voit sur le PC (installés ou non). `null` : le pont ne répond pas (pas lancé, ou jeton refusé : `badToken`). */
export async function bridgeAgents(url: string, token: string): Promise<{ ok: true; agents: AgentInfo[] } | { ok: false; badToken: boolean }> {
  try {
    const res = await fetch(`${url}/v1/agents`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8_000) });
    if (res.status === 401) return { ok: false, badToken: true };
    if (!res.ok) return { ok: false, badToken: false };
    return { ok: true, agents: parseAgents(await res.json().catch(() => null)) };
  } catch {
    return { ok: false, badToken: false };
  }
}

/** Un geste du panneau, fait par le pont sur le PC : installer un agent (npm) ou ouvrir le terminal où l'on s'y connecte. */
export async function bridgeAct(url: string, token: string, action: 'install' | 'login', agent: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const res = await fetch(`${url}/v1/agents/${action}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agent }),
      signal: AbortSignal.timeout(action === 'install' ? 330_000 : 15_000)
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    return { ok: false, message: body?.error?.message || `Le pont a répondu une erreur (${res.status}).` };
  } catch {
    return { ok: false, message: 'Le pont ne répond pas : est-il toujours lancé ?' };
  }
}

/** Écrit la réponse morceau par morceau, comme `generate` (localModel.ts) : mêmes limites de longueur, même garde-fou sur les chiffres. */
export async function* generateRemote(
  remote: Remote,
  system: string,
  messages: ChatTurn[],
  budget: Budget,
  signal?: AbortSignal,
  guard?: Guard
): AsyncGenerator<string> {
  const ctrl = new AbortController();
  signal?.addEventListener('abort', () => ctrl.abort());
  // Lève ici (et non dans le try) si l'étudiant n'a pas accepté l'envoi à un fournisseur : le message est clair.
  const req = chatRequest(remote, system, messages, budget.hard + EXTRA);
  let res: Response;
  try {
    res = await fetch(req.url, { method: 'POST', signal: ctrl.signal, headers: req.headers, body: JSON.stringify(req.body) });
  } catch {
    if (signal?.aborted) return;
    throw new Error('Mon ordinateur ne répond pas : est-il allumé, et le serveur (ou le pont) lancé ?');
  }
  if (res.status === 401) throw new Error('Le jeton du pont est refusé : recopie celui qu’affiche `npm run bridge` dans les réglages de l’assistante.');
  if (!res.ok || !res.body) throw new Error(`${remote.kind === 'agent' ? 'Le fournisseur' : 'Mon ordinateur'} a répondu une erreur (${res.status}).`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let raw = '';
  let released = 0;
  let said = 0;
  let spoke = false;
  let pieces = 0;
  let blocked = false;
  let stop = false;

  const pass = function* (sentences: string[]): Generator<string> {
    for (const s of sentences) {
      if (!guard!.allows(s)) {
        blocked = true;
        return;
      }
      yield (spoke ? ' ' : '') + s;
      spoke = true;
    }
  };

  try {
    while (!stop && !blocked) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0 && !stop && !blocked) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          stop = true;
          break;
        }
        let piece = '';
        try {
          const ev = JSON.parse(data) as { choices?: { delta?: { content?: string } }[]; error?: { message?: string } };
          if (ev.error) throw new ProviderError(ev.error.message || 'Le fournisseur a répondu une erreur.');
          piece = ev.choices?.[0]?.delta?.content ?? '';
        } catch (e) {
          if (e instanceof ProviderError) throw e;
          continue;
        }
        if (!piece) continue;
        pieces++;
        raw += piece;
        const clean = raw.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '');
        if (!guard) {
          if (clean.length > said) {
            yield clean.slice(said);
            said = clean.length;
          }
        } else {
          const { sentences, rest } = takeSentences(clean.slice(released));
          released = clean.length - rest.length;
          yield* pass(sentences);
        }
        if ((pieces >= budget.hard && !inOpenBlock(clean)) || pieces >= budget.hard + EXTRA || (pieces >= budget.soft && endsCleanly(clean))) stop = true;
      }
    }
    if (guard && !signal?.aborted) {
      const clean = raw.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '');
      if (!blocked) yield* pass(takeSentences(`${clean.slice(released)}\n`).sentences);
      if (!spoke) yield guard.fallback;
    }
  } finally {
    ctrl.abort();
    reader.cancel().catch(() => undefined);
  }
}
