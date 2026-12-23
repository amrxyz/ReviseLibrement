/**
 * Ce qui se passe sur un canal ouvert entre deux appareils : se reconnaître, se faire accepter, puis se synchroniser.
 *
 * - Les deux appareils sont du même compte (le serveur ne les présente que dans ce cas, et chacun le revérifie).
 * - La première fois, chacun demande à la personne d'accepter l'autre. Un secret est alors partagé par le canal lui-même (le
 *   serveur ne le voit jamais) ; les fois suivantes, chacun prouve qu'il le connaît, sans le renvoyer.
 * - Rien n'est lu ni écrit tant que les deux côtés n'ont pas accepté.
 */
import { newId } from './ids.ts';
import { Link, type ChannelLike, type Reply } from './link.ts';
import { hmacSha256 } from './sha256.ts';
import type { CarnetStore } from './store.ts';
import { pull, type PullResult, type Remote } from './sync.ts';
import type { Asset } from './types.ts';

export interface Trusted { id: string; name: string; secret: string; since: number }

export interface TrustBook {
  get(id: string): Trusted | undefined;
  set(t: Trusted): Promise<void> | void;
}

export interface PeerEvents {
  /** Appareil inconnu : la personne doit accepter. */
  onAsk(): void;
  onSyncing(done: number, total: number): void;
  onSynced(r: PullResult): void;
  onError(message: string): void;
  onClose(): void;
}

export class PeerSession {
  private link: Link;
  private nonce = newId();
  private mineOk = false;
  private theirsOk = false;
  private paired = false;
  private running = false;
  private again = false;
  private closed = false;
  private channel: ChannelLike;
  private store: CarnetStore;
  private me: { id: string; name: string; userId: number };
  private peerId: string;
  private peerName: string;
  private trust: TrustBook;
  private events: PeerEvents;

  constructor(channel: ChannelLike, store: CarnetStore, me: { id: string; name: string; userId: number }, peer: { id: string; name: string }, trust: TrustBook, events: PeerEvents) {
    this.channel = channel;
    this.store = store;
    this.me = me;
    this.peerId = peer.id;
    this.peerName = peer.name;
    this.trust = trust;
    this.events = events;
    this.link = new Link(channel, (m, a) => this.serve(m, a));
    channel.addEventListener('close', () => this.close());
  }

  get ready(): boolean {
    return this.mineOk && this.theirsOk;
  }

  /** À appeler une fois le canal ouvert. */
  async greet(): Promise<void> {
    try {
      const r = (await this.link.call('hello', { id: this.me.id, userId: this.me.userId, nonce: this.nonce })).result as { proof: string | null };
      const known = this.trust.get(this.peerId);
      if (known && r.proof === hmacSha256(known.secret, `${this.nonce}|${this.peerId}`)) await this.approve();
      else if (!this.mineOk) this.events.onAsk();
    } catch (e) {
      this.events.onError((e as Error).message);
    }
  }

  async approve(): Promise<void> {
    if (this.mineOk || this.closed) return;
    this.mineOk = true;
    try {
      await this.link.call('approved');
      await this.start();
    } catch (e) {
      this.events.onError((e as Error).message);
    }
  }

  async reject(): Promise<void> {
    await this.link.call('rejected').catch(() => undefined);
    this.close();
  }

  private async start(): Promise<void> {
    if (!this.ready || this.closed) return;
    // Un nouveau secret à chaque rencontre réussie, choisi par un seul des deux.
    if (!this.paired && this.me.id < this.peerId) {
      this.paired = true;
      const secret = newId() + newId();
      await this.link.call('pair', { secret });
      await this.trust.set({ id: this.peerId, name: this.peerName, secret, since: Date.now() });
    }
    await this.sync();
  }

  /** Tire ce qui manque ; une demande pendant qu'on tire relance un tour à la fin. */
  async sync(): Promise<void> {
    if (!this.ready || this.closed) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        this.events.onSyncing(0, 0);
        const r = await pull(this.store, this.remote(), this.peerId, (d, t) => this.events.onSyncing(d, t));
        // Une copie de conflit ou une page ramenée : l'autre doit venir la chercher.
        if (r.conflicts || r.revived) await this.link.call('changed');
        this.events.onSynced(r);
      } while (this.again && !this.closed);
    } catch (e) {
      if (!this.closed) this.events.onError((e as Error).message);
    } finally {
      this.running = false;
    }
  }

  /** « J'ai du nouveau » : l'autre viendra le chercher. */
  poke(): void {
    if (this.ready && !this.closed) void this.link.call('changed').catch(() => undefined);
  }

  private remote(): Remote {
    const call = async <T,>(method: string, args?: unknown) => (await this.link.call(method, args)).result as T;
    return {
      digest: () => call('digest'),
      headsOf: (pageIds) => call('heads', { pageIds }),
      records: (want) => call('records', want),
      asset: async (id) => {
        const r = await this.link.call('asset', { id });
        const meta = r.result as Omit<Asset, 'data'> | null;
        return meta ? { ...meta, data: r.binary ?? new ArrayBuffer(0) } : null;
      }
    };
  }

  private async serve(method: string, args: unknown): Promise<Reply | void> {
    const a = (args ?? {}) as Record<string, unknown>;
    if (method === 'hello') {
      if (a.userId !== this.me.userId || a.id !== this.peerId) throw new Error("Cet appareil n'est pas connecté au même compte.");
      const known = this.trust.get(this.peerId);
      return { result: { proof: known ? hmacSha256(known.secret, `${String(a.nonce)}|${this.me.id}`) : null } };
    }
    if (method === 'approved') {
      this.theirsOk = true;
      // Sans attendre : la réponse à « approved » doit partir avant nos propres demandes.
      setTimeout(() => void this.start().catch((e: Error) => this.events.onError(e.message)), 0);
      return;
    }
    if (method === 'rejected') {
      this.events.onError("L'autre appareil a refusé.");
      setTimeout(() => this.close(), 0);
      return;
    }
    if (!this.ready) throw new Error('Appareil non accepté.');
    switch (method) {
      case 'pair':
        this.paired = true;
        await this.trust.set({ id: this.peerId, name: this.peerName, secret: String(a.secret), since: Date.now() });
        return;
      case 'digest':
        return { result: await this.store.digest() };
      case 'heads':
        return { result: await this.store.headsOf(a.pageIds as string[]) };
      case 'records':
        return { result: await this.store.records(a) };
      case 'asset': {
        const asset = await this.store.asset(String(a.id));
        if (!asset) return { result: null };
        const { data, ...meta } = asset;
        return { result: meta, binary: data };
      }
      case 'changed':
        setTimeout(() => void this.sync(), 0);
        return;
      default:
        throw new Error('Demande inconnue.');
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.link.fail();
    try {
      this.channel.close();
    } catch {
      /* déjà fermé */
    }
    this.events.onClose();
  }
}
