import { noNewNumbers } from './answerGuard';
import { BUDGETS, generate, type ChatTurn } from './localModel';

/**
 * Côté ordinateur du relais « mon ordinateur » : cet onglet attend les questions posées depuis les autres appareils du même compte,
 * les fait traiter par le modèle chargé ici (generate, localModel.ts) et renvoie la réponse morceau par morceau. Le modèle doit déjà
 * être chargé quand on démarre. Le serveur ne fait que passer les messages (server/src/ai/relay.ts).
 */

interface Job { id: string; system: string; messages: ChatTurn[]; mode: keyof typeof BUDGETS }
export interface HostState { serving: boolean; handled: number; replaced?: boolean }

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Envoie un morceau de la réponse. Rend vrai quand l'autre appareil n'écoute plus (il faut s'arrêter). */
async function push(id: string, part: { text?: string; done?: boolean; error?: string }): Promise<boolean> {
  try {
    const res = await fetch(`/api/assistant/relay/host/jobs/${encodeURIComponent(id)}/push`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(part)
    });
    if (!res.ok) return true;
    return ((await res.json()) as { cancel?: boolean }).cancel === true;
  } catch {
    return false;
  }
}

async function serve(job: Job, stop: AbortSignal): Promise<void> {
  const ctrl = new AbortController();
  stop.addEventListener('abort', () => ctrl.abort(), { once: true });
  await push(job.id, {}); // accusé de réception : le serveur sait que la question est prise
  let pending = '';
  let last = Date.now();
  const flush = async () => {
    if (!pending) return;
    const text = pending;
    pending = '';
    last = Date.now();
    if (await push(job.id, { text })) ctrl.abort();
  };
  try {
    // Même garde-fou qu'en local : en mode indice, un chiffre absent du contexte est un calcul du modèle.
    const guard = job.mode === 'hint' || job.mode === 'step' ? noNewNumbers([job.system, ...job.messages.map((m) => m.content)].join(' ')) : undefined;
    for await (const text of generate(job.system, job.messages, BUDGETS[job.mode], ctrl.signal, guard)) {
      pending += text;
      if (/[.!?…]\s*$/.test(pending) || pending.length > 60 || Date.now() - last > 400) await flush();
    }
    await flush();
    if (!ctrl.signal.aborted) await push(job.id, { done: true });
  } catch (e) {
    await push(job.id, { error: e instanceof Error ? e.message.slice(0, 280) : 'Erreur du modèle sur ton ordinateur.' });
  }
}

/** Garde l'écran de l'ordinateur allumé tant qu'il sert (sinon la mise en veille couperait la connexion). Sans effet si non géré. */
function keepAwake(): () => void {
  let lock: { release(): Promise<void> } | null = null;
  const nav = navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } };
  const acquire = () => void nav.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => undefined);
  const onVisible = () => document.visibilityState === 'visible' && acquire();
  acquire();
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    void lock?.release().catch(() => undefined);
  };
}

/** Démarre le service. Rend la fonction qui l'arrête. */
export function startHost(onState: (s: HostState) => void): () => void {
  const ctrl = new AbortController();
  const release = keepAwake();
  let handled = 0;
  void (async () => {
    while (!ctrl.signal.aborted) {
      try {
        const res = await fetch('/api/assistant/relay/host/poll', { method: 'POST', credentials: 'same-origin', signal: ctrl.signal });
        if (res.status === 204) continue;
        // Un autre onglet du compte sert maintenant : celui-ci s'arrête (sinon les deux se relanceraient sans fin).
        if (res.status === 409) {
          onState({ serving: false, handled, replaced: true });
          break;
        }
        if (!res.ok) {
          await sleep(5000);
          continue;
        }
        const job = (await res.json()) as Job;
        onState({ serving: true, handled });
        await serve(job, ctrl.signal);
        handled++;
        onState({ serving: false, handled });
      } catch {
        if (ctrl.signal.aborted) break;
        await sleep(3000);
      }
    }
  })();
  return () => {
    ctrl.abort();
    release();
  };
}
