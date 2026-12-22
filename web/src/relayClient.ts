import { api } from './api';

/**
 * Côté appareil léger (iPad, iPhone) du relais « mon ordinateur » : un onglet du site ouvert sur le PC du même compte fait tourner
 * le modèle (relayHost.ts) ; le serveur ne fait que passer la question et la réponse (server/src/ai/relay.ts).
 */

export interface RelaySource { kind: 'section' | 'exercise' | 'question'; id: string; chapterId: string; subjectId: string; title: string; chapter: string }
export type RelayEvent =
  | { type: 'sources'; sources: RelaySource[] }
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

/** Un identifiant par onglet : le serveur compte les appareils connectés sans en connaître le nom. */
const cid = ((): string => {
  try {
    const k = 'revise.relayCid';
    let v = window.sessionStorage.getItem(k);
    if (!v) window.sessionStorage.setItem(k, (v = Math.random().toString(36).slice(2, 12)));
    return v;
  } catch {
    return Math.random().toString(36).slice(2, 12);
  }
})();

/** Ce que le serveur sait du relais de ce compte. `role` : un appareil léger se signale ainsi, pour que l'ordinateur puisse afficher « iPad connecté ». */
export async function relayStatus(role: 'client' | 'host'): Promise<{ hostOnline: boolean; hostBusy: boolean; clients: number }> {
  const r = await api.get<{ hostOnline: boolean; hostBusy?: boolean; clients?: number }>(`/assistant/relay/status?role=${role}&cid=${cid}`);
  return { hostOnline: !!r.hostOnline, hostBusy: !!r.hostBusy, clients: r.clients ?? 0 };
}

/** Un ordinateur du compte sert-il en ce moment ? */
export async function relayOnline(): Promise<boolean> {
  try {
    return (await relayStatus('client')).hostOnline;
  } catch {
    return false;
  }
}

export interface AskBody {
  messages: { role: 'user' | 'assistant'; content: string }[];
  context: { chapterId?: string; exerciseId?: string; subjectId?: string };
}

/** Pose la question au PC du compte et rend sa réponse au fil de l'eau. */
export async function* askRelay(body: AskBody, signal: AbortSignal): AsyncGenerator<RelayEvent> {
  const res = await fetch('/api/assistant/relay/ask', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    signal,
    body: JSON.stringify(body)
  });
  if (!res.ok || !res.body) {
    const j = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(j?.message ?? "Mon ordinateur ne répond pas pour l'instant.");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) yield JSON.parse(line) as RelayEvent;
    }
  }
}
