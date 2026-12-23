/**
 * La synchronisation vue de l'application : qui est là, se connecter, accepter, suivre l'avancement.
 *
 * Le serveur ne sert qu'à se trouver : il dit quels appareils du compte sont ouverts, et passe entre eux les quelques lignes qui
 * établissent une connexion WebRTC directe (rien n'est gardé, voir server/src/carnets/signal.ts). Les notes passent ensuite
 * d'un appareil à l'autre par le réseau local, chiffrées (DTLS), sans relais : aucun serveur STUN ni TURN n'est configuré.
 */
import { newId } from './ids';
import { PeerSession, type Trusted } from './peer';
import type { CarnetStore } from './store';

export type PeerStatus = 'online' | 'connecting' | 'asking' | 'waiting' | 'syncing' | 'synced' | 'error';

export interface PeerInfo {
  id: string;
  name: string;
  trusted: boolean;
  online: boolean;
  status: PeerStatus;
  message?: string;
  progress?: { done: number; total: number };
  lastSync?: number;
}

export interface SyncState {
  /** Ce navigateur sait-il établir une connexion directe ? */
  supported: boolean;
  reachable: boolean;
  /** Un autre onglet de cet appareil s'occupe de la synchronisation. */
  paused: boolean;
  deviceName: string;
  auto: boolean;
  peers: PeerInfo[];
}

interface Signal { kind: 'offer' | 'answer' | 'bye'; session: string; sdp?: string }
interface PollReply { peers: { id: string; name: string }[]; messages: { from: string; data: Signal }[]; replaced?: boolean }

interface Connection { session: string; pc: RTCPeerConnection; peer?: PeerSession; offering: boolean; timer: number }

const OPEN_TIMEOUT = 20_000;
const FAIL = 'Connexion directe impossible. Vérifie que les deux appareils sont sur le même Wi-Fi (certains réseaux publics bloquent les appareils entre eux : un partage de connexion du téléphone fonctionne).';

export function defaultDeviceName(ua = navigator.userAgent, touch = navigator.maxTouchPoints): string {
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 2) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Téléphone Android' : 'Tablette Android') : /Windows/.test(ua) ? 'PC Windows' : /Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'PC Linux' : 'Appareil';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser ? `${system} (${browser})` : system;
}

export class SyncManager {
  private store: CarnetStore;
  private userId: number;
  private running = false;
  private abort: AbortController | null = null;
  private listeners = new Set<() => void>();
  private peers = new Map<string, PeerInfo>();
  private links = new Map<string, Connection>();
  private trusted = new Map<string, Trusted>();
  private name = defaultDeviceName();
  private auto = true;
  private reachable = true;
  private paused = false;
  private tab = newId();
  private pokeTimer = 0;
  private retryAt = new Map<string, number>();
  private unsubscribe: (() => void) | null = null;
  private resume: (() => void) | null = null;
  private state: SyncState;

  constructor(store: CarnetStore, userId: number) {
    this.store = store;
    this.userId = userId;
    this.state = this.snapshot();
  }

  private snapshot(): SyncState {
    const peers = [...this.peers.values()];
    // Les appareils déjà acceptés mais éteints restent dans la liste.
    for (const t of this.trusted.values()) if (!this.peers.has(t.id)) peers.push({ id: t.id, name: t.name, trusted: true, online: false, status: 'online' });
    return {
      supported: typeof RTCPeerConnection !== 'undefined',
      reachable: this.reachable,
      paused: this.paused,
      deviceName: this.name,
      auto: this.auto,
      peers: peers.map((p) => ({ ...p, trusted: this.trusted.has(p.id) })).sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
    };
  }

  getState = (): SyncState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private changed(): void {
    this.state = this.snapshot();
    for (const fn of this.listeners) fn();
  }

  async start(): Promise<void> {
    if (this.running || !this.state.supported) return;
    this.running = true;
    this.name = (await this.store.meta<string>('deviceName')) ?? this.name;
    this.auto = (await this.store.meta<boolean>('autoSync')) ?? true;
    this.trusted = new Map(((await this.store.meta<Trusted[]>('trusted')) ?? []).map((t) => [t.id, t]));
    this.unsubscribe = this.store.subscribe((e) => {
      // Après une écriture (ici, ou reçue d'un troisième appareil), les autres viennent chercher.
      if (e.source === 'tab' || !this.links.size) return;
      clearTimeout(this.pokeTimer);
      this.pokeTimer = window.setTimeout(() => {
        for (const c of this.links.values()) c.peer?.poke();
      }, 700);
    });
    window.addEventListener('pagehide', this.leave);
    this.changed();
    void this.loop();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.abort?.abort();
    this.resume?.();
    this.unsubscribe?.();
    window.removeEventListener('pagehide', this.leave);
    clearTimeout(this.pokeTimer);
    this.leave();
    for (const id of [...this.links.keys()]) this.drop(id);
    this.peers.clear();
    this.changed();
  }

  private leave = (): void => {
    navigator.sendBeacon?.('/api/carnets/signal/leave', new Blob([JSON.stringify({ device: this.store.deviceId })], { type: 'application/json' }));
  };

  private async post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const res = await fetch(`/api/carnets/signal${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error(`Serveur : ${res.status}`);
    return (await res.json()) as T;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      this.abort = new AbortController();
      try {
        const r = await this.post<PollReply>('/poll', { device: { id: this.store.deviceId, name: this.name }, known: [...this.peers.values()].filter((p) => p.online).map((p) => p.id), tab: this.tab }, this.abort.signal);
        if (!this.running) return;
        this.reachable = true;
        if (r.replaced) {
          await this.standBy();
          continue;
        }
        this.presence(r.peers);
        for (const m of r.messages) await this.onSignal(m.from, m.data).catch((e: Error) => this.setStatus(m.from, 'error', e.message));
        this.autoConnect();
      } catch (e) {
        if (!this.running) return;
        if ((e as Error).name === 'AbortError') continue;
        this.reachable = false;
        this.changed();
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }

  /** On laisse la main à l'autre onglet, et on la reprend quand celui-ci revient au premier plan. */
  private async standBy(): Promise<void> {
    this.paused = true;
    for (const id of [...this.links.keys()]) this.drop(id);
    this.peers.clear();
    this.changed();
    await new Promise<void>((resolve) => {
      this.resume = () => {
        window.removeEventListener('focus', this.resume!);
        this.resume = null;
        resolve();
      };
      window.addEventListener('focus', this.resume);
    });
    this.paused = false;
    this.changed();
  }

  /** « Reprendre ici ». */
  takeOver(): void {
    this.resume?.();
  }

  private presence(list: { id: string; name: string }[]): void {
    const online = new Set(list.map((p) => p.id));
    for (const p of list) {
      const known = this.peers.get(p.id);
      this.peers.set(p.id, known ? { ...known, name: p.name, online: true } : { ...p, online: true, trusted: false, status: 'online' });
    }
    // Un appareil que le serveur ne voit plus mais dont la connexion directe tient reste affiché.
    for (const [id, p] of this.peers) if (!online.has(id) && !this.links.has(id)) this.peers.delete(id);
    this.changed();
  }

  private autoConnect(): void {
    if (!this.auto) return;
    for (const p of this.peers.values()) {
      // Un seul des deux appelle (le plus petit identifiant), pour ne pas se croiser.
      if (p.online && this.trusted.has(p.id) && !this.links.has(p.id) && this.store.deviceId < p.id && Date.now() > (this.retryAt.get(p.id) ?? 0)) void this.connect(p.id);
    }
  }

  private setStatus(id: string, status: PeerStatus, message?: string, extra: Partial<PeerInfo> = {}): void {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.set(id, { ...p, status, message, progress: undefined, ...extra });
    this.changed();
  }

  private connection(id: string, session: string, offering: boolean): Connection {
    this.drop(id);
    const pc = new RTCPeerConnection({ iceServers: [] });
    const c: Connection = {
      session, pc, offering,
      timer: window.setTimeout(() => {
        if (this.links.get(id) === c && pc.connectionState !== 'connected') {
          this.drop(id);
          this.retryAt.set(id, Date.now() + 60_000);
          this.setStatus(id, 'error', FAIL);
        }
      }, OPEN_TIMEOUT)
    };
    pc.addEventListener('connectionstatechange', () => {
      if (this.links.get(id) !== c) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
        const failed = pc.connectionState === 'failed';
        this.drop(id);
        this.retryAt.set(id, Date.now() + 15_000);
        this.setStatus(id, failed ? 'error' : 'online', failed ? FAIL : undefined);
      }
    });
    this.links.set(id, c);
    return c;
  }

  private drop(id: string): void {
    const c = this.links.get(id);
    if (!c) return;
    this.links.delete(id);
    clearTimeout(c.timer);
    c.peer?.close();
    c.pc.close();
  }

  private attach(id: string, c: Connection, channel: RTCDataChannel): void {
    const info = this.peers.get(id);
    const me = { id: this.store.deviceId, name: this.name, userId: this.userId };
    c.peer = new PeerSession(channel, this.store, me, { id, name: info?.name ?? 'Appareil' }, {
      get: (peerId) => this.trusted.get(peerId),
      set: async (t) => {
        this.trusted.set(t.id, t);
        await this.store.setMeta('trusted', [...this.trusted.values()]);
        this.changed();
      }
    }, {
      onAsk: () => this.setStatus(id, 'asking'),
      onSyncing: (done, total) => this.setStatus(id, 'syncing', undefined, { progress: { done, total } }),
      onSynced: (r) => {
        const parts: string[] = [];
        if (r.conflicts) parts.push(`${r.conflicts} texte(s) modifiés des deux côtés : les deux versions sont gardées.`);
        if (r.revived) parts.push('Du contenu supprimé ici avait été modifié là-bas : il a été gardé.');
        this.setStatus(id, 'synced', parts.join(' ') || undefined, { lastSync: Date.now() });
      },
      onError: (message) => {
        this.retryAt.set(id, Date.now() + 30_000);
        this.setStatus(id, 'error', message);
      },
      onClose: () => {
        if (this.links.get(id) !== c) return;
        this.drop(id);
        if (this.peers.get(id)?.status !== 'error') this.setStatus(id, 'online');
      }
    });
    const greet = () => {
      clearTimeout(c.timer);
      this.setStatus(id, 'waiting');
      void c.peer?.greet();
    };
    if (channel.readyState === 'open') greet();
    else channel.addEventListener('open', greet, { once: true });
  }

  /** La description de session, une fois toutes les adresses locales trouvées (quelques millisecondes sans serveur STUN). */
  private gathered(pc: RTCPeerConnection): Promise<string> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve(pc.localDescription!.sdp);
      };
      const timer = window.setTimeout(done, 2500);
      if (pc.iceGatheringState === 'complete') done();
      else pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && done());
    });
  }

  private send(to: string, data: Signal): Promise<unknown> {
    return this.post('/send', { from: this.store.deviceId, to, data });
  }

  async connect(id: string): Promise<void> {
    const existing = this.links.get(id);
    if (existing) {
      if (existing.peer?.ready) void existing.peer.sync();
      return;
    }
    this.setStatus(id, 'connecting');
    const c = this.connection(id, newId(), true);
    try {
      this.attach(id, c, c.pc.createDataChannel('carnets', { ordered: true }));
      this.setStatus(id, 'connecting');
      await c.pc.setLocalDescription(await c.pc.createOffer());
      const sdp = await this.gathered(c.pc);
      if (this.links.get(id) === c) await this.send(id, { kind: 'offer', session: c.session, sdp });
    } catch (e) {
      this.drop(id);
      this.setStatus(id, 'error', (e as Error).message);
    }
  }

  private async onSignal(from: string, data: Signal): Promise<void> {
    const current = this.links.get(from);
    if (data.kind === 'offer') {
      // Les deux ont appelé en même temps : l'appel du plus petit identifiant l'emporte.
      if (current?.offering && !current.peer?.ready && this.store.deviceId < from) return;
      const c = this.connection(from, data.session, false);
      c.pc.addEventListener('datachannel', (e) => this.attach(from, c, e.channel));
      this.setStatus(from, 'connecting');
      await c.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
      await c.pc.setLocalDescription(await c.pc.createAnswer());
      const sdp = await this.gathered(c.pc);
      await this.send(from, { kind: 'answer', session: c.session, sdp });
    } else if (data.kind === 'answer') {
      if (current?.session === data.session && current.pc.signalingState === 'have-local-offer') await current.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
    } else if (data.kind === 'bye' && current?.session === data.session) {
      this.drop(from);
      this.setStatus(from, 'online');
    }
  }

  answer(id: string, accept: boolean): void {
    const c = this.links.get(id);
    if (!c?.peer) return;
    if (accept) {
      this.setStatus(id, 'waiting');
      void c.peer.approve();
    } else {
      this.retryAt.set(id, Date.now() + 3_600_000);
      void c.peer.reject().then(() => this.setStatus(id, 'online'));
    }
  }

  async forget(id: string): Promise<void> {
    this.trusted.delete(id);
    await this.store.setMeta('trusted', [...this.trusted.values()]);
    this.drop(id);
    if (this.peers.has(id)) this.setStatus(id, 'online');
    else this.changed();
  }

  syncAll(): void {
    for (const p of this.peers.values()) if (p.online && this.trusted.has(p.id)) void this.connect(p.id);
  }

  async rename(name: string): Promise<void> {
    this.name = name.trim().slice(0, 60) || defaultDeviceName();
    await this.store.setMeta('deviceName', this.name);
    this.changed();
    this.abort?.abort(); // le prochain appel annonce le nouveau nom
  }

  async setAuto(auto: boolean): Promise<void> {
    this.auto = auto;
    await this.store.setMeta('autoSync', auto);
    this.retryAt.clear();
    this.changed();
    if (auto) this.autoConnect();
  }
}
