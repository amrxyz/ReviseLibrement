import type { ChatTurn, Mode, SourceOut } from './assistant.ts';

/**
 * Relais « mon ordinateur » : un onglet du site ouvert sur le PC de l'étudiant (qui a chargé le modèle) répond aux questions posées
 * depuis ses autres appareils (iPad, iPhone), avec le même compte. Le serveur ne fait que passer les messages :
 *
 *   iPad ──ask──► serveur ──(file d'attente)──► onglet du PC  ──► modèle
 *   iPad ◄──flux── serveur ◄──────push───────── onglet du PC
 *
 * L'état est en mémoire : toute l'application tourne dans un seul processus (serveur Node) ou un seul Durable Object (Cloudflare),
 * donc toutes les requêtes d'un compte le voient. Rien n'est écrit en base ; la réponse n'est gardée que le temps du transfert.
 */

export interface RelayJob {
  id: string;
  userId: number;
  system: string;
  messages: ChatTurn[];
  mode: Mode;
  sources: SourceOut[];
  chunks: string[];
  done: boolean;
  error?: string;
  /** L'appareil qui a posé la question s'est déconnecté : le PC doit arrêter d'écrire. */
  cancelled: boolean;
  lastActivity: number;
  waiters: Set<() => void>;
}

export type RelayEvent = { type: 'delta'; text: string } | { type: 'done' } | { type: 'error'; message: string };

interface Host {
  seen: number;
  /** Réveille la requête d'attente de l'onglet du PC (null = rien à faire, « replaced » = un autre onglet a pris le relais). */
  wake: ((job: RelayJob | null | 'replaced') => void) | null;
  queue: RelayJob[];
}

/** L'onglet du PC interroge le serveur toutes les ~25 s ; au-delà de ce délai sans nouvelle, on le dit hors ligne. */
export const HOST_ONLINE_MS = 45_000;
export const POLL_MS = 25_000;
/** Un appareil léger prend des nouvelles toutes les 4 à 12 s ; sans nouvelle depuis ce délai, on le dit déconnecté. */
export const CLIENT_ONLINE_MS = 30_000;
/** Sans la moindre nouvelle du PC pendant ce temps, la réponse est abandonnée. */
const SILENCE_MS = 60_000;
const MAX_QUEUE = 3;

export class Relay {
  private hosts = new Map<number, Host>();
  private jobs = new Map<string, RelayJob>();
  private clientsSeen = new Map<number, Map<string, number>>();
  private seq = 0;

  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  online(userId: number): boolean {
    const h = this.hosts.get(userId);
    return !!h && this.now() - h.seen < HOST_ONLINE_MS;
  }

  /** Un appareil léger (iPad, iPhone) du compte dit qu'il est là : l'ordinateur peut afficher « iPad connecté ». `cid` : un identifiant par onglet. */
  touchClient(userId: number, cid: string): void {
    let m = this.clientsSeen.get(userId);
    if (!m) this.clientsSeen.set(userId, (m = new Map()));
    m.set(cid.slice(0, 40), this.now());
    for (const [id, at] of m) if (this.now() - at > CLIENT_ONLINE_MS * 3) m.delete(id);
  }

  /** Combien d'appareils légers du compte sont connectés en ce moment. */
  clients(userId: number): number {
    const m = this.clientsSeen.get(userId);
    if (!m) return 0;
    let n = 0;
    for (const at of m.values()) if (this.now() - at < CLIENT_ONLINE_MS) n++;
    return n;
  }

  /** Le PC est-il en train de répondre à une question de ce compte ? */
  busy(userId: number): boolean {
    for (const j of this.jobs.values()) if (j.userId === userId && !j.done && !j.cancelled) return true;
    return false;
  }

  /** L'onglet du PC attend un travail. Rend `null` après `waitMs` sans question, ou `'replaced'` si un autre onglet du même compte a pris le relais. */
  poll(userId: number, waitMs = POLL_MS, signal?: AbortSignal): Promise<RelayJob | null | 'replaced'> {
    let h = this.hosts.get(userId);
    if (!h) this.hosts.set(userId, (h = { seen: 0, wake: null, queue: [] }));
    h.seen = this.now();
    // Un seul onglet sert un compte : le plus récent.
    if (h.wake) {
      h.wake('replaced');
      h.wake = null;
    }
    const next = h.queue.shift();
    if (next) return Promise.resolve(next);
    const host = h;
    return new Promise((resolve) => {
      const finish = (job: RelayJob | null | 'replaced') => {
        clearTimeout(timer);
        if (host.wake === finish) host.wake = null;
        host.seen = this.now();
        resolve(job);
      };
      const timer = setTimeout(() => finish(null), waitMs);
      host.wake = finish;
      signal?.addEventListener('abort', () => finish(null), { once: true });
    });
  }

  /** Une question à faire traiter par le PC. `null` : aucun PC en ligne pour ce compte, ou trop de questions en attente. */
  enqueue(userId: number, init: Pick<RelayJob, 'system' | 'messages' | 'mode' | 'sources'>): RelayJob | null {
    const h = this.hosts.get(userId);
    if (!h || !this.online(userId) || h.queue.length >= MAX_QUEUE) return null;
    this.sweep();
    const job: RelayJob = { id: `${this.now().toString(36)}-${(this.seq++).toString(36)}`, userId, ...init, chunks: [], done: false, cancelled: false, lastActivity: this.now(), waiters: new Set() };
    this.jobs.set(job.id, job);
    if (h.wake) {
      const wake = h.wake;
      h.wake = null;
      wake(job);
    } else h.queue.push(job);
    return job;
  }

  /** Le PC envoie un morceau de réponse (ou la fin, ou une erreur). `cancel` : l'autre appareil n'écoute plus. */
  push(userId: number, jobId: string, part: { text?: string; done?: boolean; error?: string }): { ok: boolean; cancel: boolean } {
    const job = this.jobs.get(jobId);
    if (!job || job.userId !== userId) return { ok: false, cancel: true };
    const h = this.hosts.get(userId);
    if (h) h.seen = this.now();
    job.lastActivity = this.now();
    if (part.text) job.chunks.push(part.text);
    if (part.error) {
      job.error = part.error;
      job.done = true;
    }
    if (part.done) job.done = true;
    for (const w of [...job.waiters]) w();
    return { ok: true, cancel: job.cancelled };
  }

  /** La réponse, morceau par morceau, pour l'appareil qui a posé la question. S'arrête quand `signal` est annulé (et prévient le PC). */
  async *stream(job: RelayJob, signal?: AbortSignal): AsyncGenerator<RelayEvent> {
    let at = 0;
    try {
      for (;;) {
        while (at < job.chunks.length) yield { type: 'delta', text: job.chunks[at++]! };
        if (job.error) return void (yield { type: 'error', message: job.error });
        if (job.done) return void (yield { type: 'done' });
        if (signal?.aborted) return;
        if (this.now() - job.lastActivity > SILENCE_MS) return void (yield { type: 'error', message: 'Ton ordinateur ne répond plus : est-il toujours allumé, avec le site ouvert ?' });
        await new Promise<void>((resolve) => {
          const wake = () => {
            clearTimeout(timer);
            job.waiters.delete(wake);
            resolve();
          };
          const timer = setTimeout(wake, 5_000);
          job.waiters.add(wake);
          signal?.addEventListener('abort', wake, { once: true });
        });
      }
    } finally {
      if (!job.done) job.cancelled = true;
      // Les derniers morceaux restent un instant lisibles, puis la question est oubliée.
      const forget = setTimeout(() => this.jobs.delete(job.id), 60_000) as unknown as { unref?: () => void };
      forget.unref?.();
    }
  }

  /** Oublie les questions restées sans suite depuis plus de 5 minutes. */
  private sweep(): void {
    for (const [id, j] of this.jobs) if (this.now() - j.lastActivity > 300_000) this.jobs.delete(id);
  }
}

export const relay = new Relay();
