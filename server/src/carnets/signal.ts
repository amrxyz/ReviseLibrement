/**
 * La mise en relation des appareils d'un compte pour synchroniser leurs carnets. Le serveur ne voit **jamais** les notes : il dit
 * quels appareils du compte sont ouverts, et passe entre eux les quelques lignes (offre et réponse WebRTC : adresses locales et
 * empreinte de chiffrement) qui leur permettent de se connecter directement l'un à l'autre.
 *
 * Tout est en mémoire et s'efface tout seul ; rien n'est écrit en base ni sur le disque. Comme pour ai/relay.ts, l'application
 * tourne dans un seul processus (serveur Node) ou un seul Durable Object (Cloudflare) : les appareils d'un compte s'y retrouvent.
 */
export interface Device { id: string; name: string }
export interface Mail { from: string; data: unknown }

interface Entry {
  name: string;
  seen: number;
  box: (Mail & { at: number })[];
  wake: ((replaced?: boolean) => void) | null;
  /** L'onglet qui attend : un seul onglet par appareil synchronise, sinon ils se réveilleraient l'un l'autre sans fin. */
  tab: string;
}

export const POLL_MS = 20_000;
/** Sans nouvelle depuis ce délai, l'appareil n'est plus proposé. */
export const ONLINE_MS = 35_000;
const MAIL_TTL = 60_000;
const MAX_DEVICES = 8;
const MAX_MAIL = 24;

export class Signaling {
  private users = new Map<number, Map<string, Entry>>();
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  private devices(userId: number): Map<string, Entry> {
    let m = this.users.get(userId);
    if (!m) this.users.set(userId, (m = new Map()));
    for (const [id, e] of m) {
      if (this.now() - e.seen > ONLINE_MS && !e.wake) m.delete(id);
      else e.box = e.box.filter((x) => this.now() - x.at < MAIL_TTL);
    }
    return m;
  }

  private others(m: Map<string, Entry>, me: string): Device[] {
    return [...m].filter(([id, e]) => id !== me && this.now() - e.seen < ONLINE_MS).map(([id, e]) => ({ id, name: e.name })).sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  private wakeAll(m: Map<string, Entry>, except: string): void {
    for (const [id, e] of m) if (id !== except) e.wake?.();
  }

  /**
   * Attente longue : répond tout de suite s'il y a du courrier ou si la liste des appareils n'est plus celle que le demandeur
   * connaît, sinon au premier changement, au plus tard après `wait` ms.
   */
  async poll(userId: number, device: Device, known: string[], wait = POLL_MS, signal?: AbortSignal, tab = ''): Promise<{ peers: Device[]; messages: Mail[]; replaced?: boolean }> {
    const m = this.devices(userId);
    let entry = m.get(device.id);
    const isNew = !entry;
    if (!entry) {
      // Trop d'appareils : le plus ancien cède la place.
      if (m.size >= MAX_DEVICES) m.delete([...m].sort((a, b) => a[1].seen - b[1].seen)[0]![0]);
      m.set(device.id, (entry = { name: device.name, seen: this.now(), box: [], wake: null, tab }));
    }
    const renamed = entry.name !== device.name;
    entry.name = device.name;
    entry.seen = this.now();
    entry.wake?.(entry.tab !== tab); // un ancien appel du même appareil se termine
    entry.tab = tab;
    if (isNew || renamed) this.wakeAll(m, device.id);

    const same = () => this.others(m, device.id).map((d) => d.id).join() === [...known].sort().join();
    let replaced = false;
    if (!entry.box.length && same() && wait > 0 && !signal?.aborted) {
      await new Promise<void>((resolve) => {
        const done = (other?: unknown) => {
          replaced = other === true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', done);
          if (entry!.wake === done) entry!.wake = null;
          resolve();
        };
        const timer = setTimeout(done, wait);
        entry!.wake = done;
        signal?.addEventListener('abort', done, { once: true });
      });
    }
    if (signal?.aborted) return { peers: [], messages: [] };
    if (replaced) return { peers: [], messages: [], replaced: true };
    entry.seen = this.now();
    const messages = entry.box.splice(0).map(({ from, data }) => ({ from, data }));
    return { peers: this.others(this.devices(userId), device.id), messages };
  }

  /** Dépose un message pour un appareil du même compte. Faux s'il n'est pas là. */
  send(userId: number, from: string, to: string, data: unknown): boolean {
    const m = this.devices(userId);
    const sender = m.get(from);
    const target = m.get(to);
    if (!sender || !target) return false;
    sender.seen = this.now();
    target.box.push({ from, data, at: this.now() });
    if (target.box.length > MAX_MAIL) target.box.shift();
    target.wake?.();
    return true;
  }

  leave(userId: number, deviceId: string): void {
    const m = this.devices(userId);
    const e = m.get(deviceId);
    if (!e) return;
    m.delete(deviceId);
    e.wake?.();
    this.wakeAll(m, deviceId);
    if (!m.size) this.users.delete(userId);
  }
}

export const signaling = new Signaling();
