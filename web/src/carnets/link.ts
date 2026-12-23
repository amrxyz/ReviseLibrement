/**
 * Demandes et réponses à travers un canal de données WebRTC. Un message = un en-tête JSON et, au besoin, des octets (un PDF,
 * une image), découpés en morceaux de 16 Ko : au-delà, certains navigateurs ferment le canal.
 */
const CHUNK = 16_000;
const HIGH = 1_000_000;
const MAX_MESSAGE = 400_000_000;

export interface Reply { result?: unknown; binary?: ArrayBuffer }
export type Handler = (method: string, args: unknown) => Promise<Reply | void>;

type Header =
  | { t: 'req'; id: number; method: string; args?: unknown }
  | { t: 'res'; id: number; result?: unknown; error?: string };

export interface ChannelLike {
  send(data: ArrayBuffer): void;
  close(): void;
  readyState: string;
  bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  binaryType: string;
  addEventListener(type: string, fn: (e: { data?: unknown }) => void, opts?: { once?: boolean }): void;
  removeEventListener(type: string, fn: (e: { data?: unknown }) => void): void;
}

export class Link {
  private channel: ChannelLike;
  private handler: Handler;
  private nextId = 1;
  private waiting = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  private parts: Uint8Array[] = [];
  private size = 0;
  private outbox: Promise<void> = Promise.resolve();
  private dead = false;

  constructor(channel: ChannelLike, handler: Handler) {
    this.channel = channel;
    this.handler = handler;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = HIGH / 4;
    channel.addEventListener('message', (e) => this.receive(e.data as ArrayBuffer));
    channel.addEventListener('close', () => this.fail());
  }

  fail(reason = 'La connexion avec l’autre appareil a été coupée.'): void {
    this.dead = true;
    for (const w of this.waiting.values()) w.reject(new Error(reason));
    this.waiting.clear();
  }

  call(method: string, args?: unknown): Promise<Reply> {
    if (this.dead) return Promise.reject(new Error('Connexion fermée.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.send({ t: 'req', id, method, args }).catch(reject);
    });
  }

  private send(header: Header, binary?: ArrayBuffer): Promise<void> {
    // Un message à la fois : les morceaux de deux messages ne doivent pas se mêler.
    const job = this.outbox.then(() => this.write(header, binary));
    this.outbox = job.catch(() => undefined);
    return job;
  }

  private async write(header: Header, binary?: ArrayBuffer): Promise<void> {
    const json = new TextEncoder().encode(JSON.stringify(header));
    const all = new Uint8Array(4 + json.length + (binary?.byteLength ?? 0));
    new DataView(all.buffer).setUint32(0, json.length);
    all.set(json, 4);
    if (binary) all.set(new Uint8Array(binary), 4 + json.length);
    for (let at = 0; at < all.length; at += CHUNK) {
      if (this.channel.bufferedAmount > HIGH) await this.drain();
      if (this.dead || this.channel.readyState !== 'open') throw new Error('Connexion fermée.');
      const end = Math.min(all.length, at + CHUNK);
      const frame = new Uint8Array(1 + end - at);
      frame[0] = end === all.length ? 1 : 0;
      frame.set(all.subarray(at, end), 1);
      this.channel.send(frame.buffer);
    }
  }

  private drain(): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        this.channel.removeEventListener('bufferedamountlow', done);
        this.channel.removeEventListener('close', done);
        resolve();
      };
      this.channel.addEventListener('bufferedamountlow', done);
      this.channel.addEventListener('close', done);
    });
  }

  private receive(data: ArrayBuffer): void {
    const frame = new Uint8Array(data);
    this.parts.push(frame.subarray(1));
    this.size += frame.length - 1;
    if (this.size > MAX_MESSAGE) {
      this.channel.close();
      return;
    }
    if (!frame[0]) return;
    const all = new Uint8Array(this.size);
    let at = 0;
    for (const p of this.parts) {
      all.set(p, at);
      at += p.length;
    }
    this.parts = [];
    this.size = 0;
    let header: Header;
    let binary: ArrayBuffer | undefined;
    try {
      const len = new DataView(all.buffer).getUint32(0);
      header = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + len))) as Header;
      if (all.length > 4 + len) binary = all.slice(4 + len).buffer;
    } catch {
      this.channel.close();
      return;
    }
    if (header.t === 'res') {
      const w = this.waiting.get(header.id);
      this.waiting.delete(header.id);
      if (header.error) w?.reject(new Error(header.error));
      else w?.resolve({ result: header.result, binary });
      return;
    }
    const { id, method, args } = header;
    void this.handler(method, args)
      .then((r) => this.send({ t: 'res', id, result: r?.result }, r?.binary))
      .catch((e: unknown) => this.send({ t: 'res', id, error: e instanceof Error ? e.message : 'Erreur.' }))
      .catch(() => undefined);
  }
}
