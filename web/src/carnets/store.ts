/**
 * Le rangement des carnets, par-dessus un « moteur » interchangeable : IndexedDB dans le navigateur (idb.ts), la mémoire dans les
 * essais. Toutes les écritures passent ici : c'est ce qui pose les horodatages, tient la corbeille, et applique ce qui arrive d'un
 * autre appareil. Rien ne sort de l'appareil d'ici : la synchronisation (sync.ts) le demande, appareil à appareil.
 */
import { Clock, newId } from './ids.ts';
import type { Asset, Element, Notebook, Page, PaperColor, PaperKind } from './types.ts';
import { PAGE_H, PAGE_W } from './types.ts';

export type StoreName = 'notebooks' | 'pages' | 'elements' | 'assets' | 'meta';
export interface Op { store: StoreName; put?: object; del?: string }

export interface Backend {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  getAll<T>(store: StoreName): Promise<T[]>;
  byIndex<T>(store: 'pages' | 'elements', value: string): Promise<T[]>;
  /** Tout ou rien. */
  write(ops: Op[]): Promise<void>;
  close?(): void;
}

const KEY: Record<StoreName, string> = { notebooks: 'id', pages: 'id', elements: 'id', assets: 'id', meta: 'k' };

export class MemoryBackend implements Backend {
  private data: Record<StoreName, Map<string, object>> = { notebooks: new Map(), pages: new Map(), elements: new Map(), assets: new Map(), meta: new Map() };
  async get<T>(store: StoreName, key: string): Promise<T | undefined> {
    const v = this.data[store].get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async getAll<T>(store: StoreName): Promise<T[]> {
    return [...this.data[store].values()].map((v) => structuredClone(v) as T);
  }
  async byIndex<T>(store: 'pages' | 'elements', value: string): Promise<T[]> {
    const field = store === 'pages' ? 'notebookId' : 'pageId';
    return (await this.getAll<Record<string, unknown>>(store)).filter((r) => r[field] === value) as T[];
  }
  async write(ops: Op[]): Promise<void> {
    for (const op of ops) {
      if (op.put) this.data[op.store].set((op.put as Record<string, string>)[KEY[op.store]]!, structuredClone(op.put));
      else if (op.del !== undefined) this.data[op.store].delete(op.del);
    }
  }
}

export type Change =
  | { kind: 'notebooks'; rec: Notebook }
  | { kind: 'pages'; rec: Page }
  | { kind: 'elements'; rec: Element };

/** Ce qu'il faut pour annuler une écriture : l'état d'avant (null : l'objet n'existait pas) et celui d'après. */
export interface Applied { kind: Change['kind']; before: Change['rec'] | null; after: Change['rec'] }

export interface StoreEvent {
  notebooks: Set<string>;
  pages: Set<string>;
  /** « remote » : reçu d'un autre appareil. */
  source: 'local' | 'remote' | 'tab';
}

export interface Digest {
  notebooks: [string, string][];
  pages: [string, string][];
  /** Une empreinte des traits de chaque page : on ne détaille que les pages qui diffèrent. */
  heads: Record<string, string>;
}
export interface Records { notebooks: Notebook[]; pages: Page[]; elements: Element[] }
export interface ApplyResult { changed: number; conflicts: number; revived: number }

interface Head { stamp: string; dead: boolean }

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export const byOrder = (a: Page, b: Page): number => a.order - b.order || (a.id < b.id ? -1 : 1);
export const byZ = (a: Element, b: Element): number => a.z - b.z || (a.id < b.id ? -1 : 1);

export class CarnetStore {
  readonly backend: Backend;
  deviceId = '';
  private clock!: Clock;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(e: StoreEvent) => void>();
  /** Par page : horodatage de chaque trait (chargé une fois, puis tenu à jour). */
  private heads: Map<string, Map<string, Head>> | null = null;
  private touchedAt: Record<string, number> = {};
  private now: () => number;

  private constructor(backend: Backend, now: () => number) {
    this.backend = backend;
    this.now = now;
  }

  static async open(backend: Backend, now: () => number = Date.now): Promise<CarnetStore> {
    const s = new CarnetStore(backend, now);
    let device = await s.meta<string>('device');
    if (!device) {
      device = newId().slice(0, 12);
      await s.setMeta('device', device);
    }
    s.deviceId = device;
    s.clock = new Clock(device, now);
    const clock = await s.meta<string>('clock');
    if (clock) s.clock.observe(clock);
    s.touchedAt = (await s.meta<Record<string, number>>('touched')) ?? {};
    return s;
  }

  async meta<T>(k: string): Promise<T | undefined> {
    return (await this.backend.get<{ k: string; v: T }>('meta', k))?.v;
  }
  async setMeta(k: string, v: unknown): Promise<void> {
    await this.backend.write([{ store: 'meta', put: { k, v } }]);
  }

  subscribe(fn: (e: StoreEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(e: StoreEvent): void {
    for (const fn of this.listeners) fn(e);
  }
  /** Un autre onglet a écrit : ce qu'on a en mémoire n'est plus sûr. */
  invalidate(pages: string[], notebooks: string[]): void {
    this.heads = null;
    void this.meta<string>('clock').then((c) => c && this.clock.observe(c));
    void this.meta<Record<string, number>>('touched').then((t) => {
      this.touchedAt = t ?? {};
      this.emit({ pages: new Set(pages), notebooks: new Set(notebooks), source: 'tab' });
    });
  }

  /** Les écritures passent l'une après l'autre : une lecture-comparaison-écriture ne peut pas en écraser une autre. */
  private lock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async loadHeads(): Promise<Map<string, Map<string, Head>>> {
    if (this.heads) return this.heads;
    const heads = new Map<string, Map<string, Head>>();
    for (const e of await this.backend.getAll<Element>('elements')) {
      let m = heads.get(e.pageId);
      if (!m) heads.set(e.pageId, (m = new Map()));
      m.set(e.id, { stamp: e.stamp, dead: !!e.deleted });
    }
    this.heads = heads;
    return heads;
  }

  /* ───────── lectures ───────── */

  /** Carnets et dossiers, corbeille comprise ; les suppressions définitives n'y sont plus. */
  async notebooks(): Promise<Notebook[]> {
    return (await this.backend.getAll<Notebook>('notebooks')).filter((n) => !n.deleted);
  }
  async notebook(id: string): Promise<Notebook | undefined> {
    const n = await this.backend.get<Notebook>('notebooks', id);
    return n && !n.deleted ? n : undefined;
  }
  async pages(notebookId: string): Promise<Page[]> {
    return (await this.backend.byIndex<Page>('pages', notebookId)).filter((p) => !p.deleted).sort(byOrder);
  }
  async allPages(): Promise<Page[]> {
    return (await this.backend.getAll<Page>('pages')).filter((p) => !p.deleted);
  }
  async elements(pageId: string): Promise<Element[]> {
    return (await this.backend.byIndex<Element>('elements', pageId)).filter((e) => !e.deleted).sort(byZ);
  }
  /** Dernière modification du contenu de chaque carnet, sur cet appareil (pour trier la bibliothèque). */
  touched(): Record<string, number> {
    return this.touchedAt;
  }

  /* ───────── écritures ───────── */

  /** Écrit des objets avec un nouvel horodatage. Renvoie de quoi annuler. */
  commit(changes: Change[]): Promise<Applied[]> {
    return this.lock(async () => {
      const ops: Op[] = [];
      const applied: Applied[] = [];
      const pages = new Set<string>();
      const notebooks = new Set<string>();
      for (const c of changes) {
        const before = (await this.backend.get<Change['rec']>(c.kind, c.rec.id)) ?? null;
        const rec = { ...c.rec, stamp: this.clock.next() } as Change['rec'];
        if (c.kind === 'elements' && rec.deleted) {
          const e = rec as Element;
          // Pierre tombale : on ne garde pas le contenu effacé.
          const bare = { id: e.id, pageId: e.pageId, stamp: e.stamp, deleted: true, type: e.type, z: e.z } as unknown as Element;
          ops.push({ store: 'elements', put: bare });
        } else ops.push({ store: c.kind, put: rec });
        applied.push({ kind: c.kind, before, after: rec });
        await this.note(c.kind, rec, pages, notebooks);
      }
      await this.persist(ops, notebooks);
      this.emit({ pages, notebooks, source: 'local' });
      return applied;
    });
  }

  /** Défait (`undo`) ou refait une écriture. */
  replay(applied: Applied[], undo: boolean): Promise<Applied[]> {
    return this.commit(
      applied.map((a) => {
        const rec = undo ? a.before ?? { ...a.after, deleted: true } : a.after;
        return { kind: a.kind, rec } as Change;
      })
    );
  }

  private async note(kind: Change['kind'], rec: Change['rec'], pages: Set<string>, notebooks: Set<string>): Promise<void> {
    if (kind === 'notebooks') notebooks.add(rec.id);
    else if (kind === 'pages') {
      pages.add(rec.id);
      notebooks.add((rec as Page).notebookId);
    } else {
      const pageId = (rec as Element).pageId;
      pages.add(pageId);
      const page = await this.backend.get<Page>('pages', pageId);
      if (page) notebooks.add(page.notebookId);
    }
  }

  private async persist(ops: Op[], notebooks: Set<string>): Promise<void> {
    for (const id of notebooks) this.touchedAt[id] = this.now();
    ops.push({ store: 'meta', put: { k: 'clock', v: this.clock.peek() } }, { store: 'meta', put: { k: 'touched', v: this.touchedAt } });
    await this.backend.write(ops);
    if (this.heads) {
      for (const op of ops) {
        if (op.store !== 'elements' || !op.put) continue;
        const e = op.put as Element;
        let m = this.heads.get(e.pageId);
        if (!m) this.heads.set(e.pageId, (m = new Map()));
        m.set(e.id, { stamp: e.stamp, dead: !!e.deleted });
      }
    }
  }

  async putAsset(data: ArrayBuffer, mime: string, id = newId()): Promise<string> {
    await this.backend.write([{ store: 'assets', put: { id, mime, size: data.byteLength, data, createdAt: this.now() } satisfies Asset }]);
    return id;
  }
  async asset(id: string): Promise<Asset | null> {
    return (await this.backend.get<Asset>('assets', id)) ?? null;
  }

  /* ───────── carnets et pages ───────── */

  async createNotebook(input: { name: string; type?: 'notebook' | 'folder'; parentId?: string | null; color?: string; cover?: string; paper?: PaperKind; paperColor?: PaperColor; landscape?: boolean; pages?: boolean }): Promise<Notebook> {
    const t = this.now();
    const nb: Notebook = {
      id: newId(), stamp: '', type: input.type ?? 'notebook', parentId: input.parentId ?? null, name: input.name.trim() || 'Sans titre',
      color: input.color ?? '#4f46e5', ...(input.cover ? { cover: input.cover } : {}), paper: input.paper ?? 'ruled', paperColor: input.paperColor ?? 'white', landscape: !!input.landscape, createdAt: t, trashedAt: null
    };
    const changes: Change[] = [{ kind: 'notebooks', rec: nb }];
    if (nb.type === 'notebook' && input.pages !== false) changes.push({ kind: 'pages', rec: this.blankPage(nb, 1) });
    await this.commit(changes);
    return (await this.notebook(nb.id))!;
  }

  blankPage(nb: Notebook, order: number): Page {
    return {
      id: newId(), stamp: '', notebookId: nb.id, order, paper: nb.paper, paperColor: nb.paperColor,
      w: nb.landscape ? PAGE_H : PAGE_W, h: nb.landscape ? PAGE_W : PAGE_H, createdAt: this.now()
    };
  }

  async updateNotebook(id: string, patch: Partial<Omit<Notebook, 'id' | 'stamp'>>): Promise<void> {
    const nb = await this.backend.get<Notebook>('notebooks', id);
    if (nb) await this.commit([{ kind: 'notebooks', rec: { ...nb, ...patch } }]);
  }

  /** Copie un carnet (pages, traits) ; les fichiers joints sont partagés, ils ne changent jamais. */
  async duplicateNotebook(id: string, name: string): Promise<string | null> {
    const nb = await this.notebook(id);
    if (!nb) return null;
    const copy: Notebook = { ...nb, id: newId(), name, createdAt: this.now(), trashedAt: null, favorite: false };
    const changes: Change[] = [{ kind: 'notebooks', rec: copy }];
    for (const p of await this.pages(id)) {
      const page: Page = { ...p, id: newId(), notebookId: copy.id };
      changes.push({ kind: 'pages', rec: page });
      for (const e of await this.elements(p.id)) changes.push({ kind: 'elements', rec: { ...e, id: newId(), pageId: page.id } });
    }
    await this.commit(changes);
    return copy.id;
  }

  /** Suppression définitive (depuis la corbeille) : pierre tombale, et la place est libérée. */
  async deleteForever(id: string): Promise<void> {
    const all = await this.backend.getAll<Notebook>('notebooks');
    const nb = all.find((n) => n.id === id);
    if (!nb) return;
    // Un dossier emporte ce qu'il contient.
    for (const child of all.filter((n) => n.parentId === id && !n.deleted)) await this.deleteForever(child.id);
    await this.commit([{ kind: 'notebooks', rec: { ...nb, deleted: true } }]);
    await this.gc();
  }

  /* ───────── synchronisation : répondre à l'autre appareil ───────── */

  async digest(): Promise<Digest> {
    const heads = await this.loadHeads();
    const out: Digest = { notebooks: [], pages: [], heads: {} };
    for (const n of await this.backend.getAll<Notebook>('notebooks')) out.notebooks.push([n.id, n.stamp]);
    for (const p of await this.backend.getAll<Page>('pages')) out.pages.push([p.id, p.stamp]);
    for (const [pageId, m] of heads) {
      let sum = 0;
      for (const [id, h] of m) sum = (sum + fnv(id + h.stamp)) >>> 0;
      if (m.size) out.heads[pageId] = `${m.size}:${sum}`;
    }
    return out;
  }

  async headsOf(pageIds: string[]): Promise<Record<string, [string, string][]>> {
    const heads = await this.loadHeads();
    const out: Record<string, [string, string][]> = {};
    for (const id of pageIds) out[id] = [...(heads.get(id) ?? [])].map(([k, h]) => [k, h.stamp]);
    return out;
  }

  async records(want: { notebooks?: string[]; pages?: string[]; elements?: string[] }): Promise<Records> {
    const get = async <T,>(store: StoreName, ids: string[] = []) => (await Promise.all(ids.map((id) => this.backend.get<T>(store, id)))).filter((x): x is Awaited<T> => !!x) as T[];
    return { notebooks: await get<Notebook>('notebooks', want.notebooks), pages: await get<Page>('pages', want.pages), elements: await get<Element>('elements', want.elements) };
  }

  /* ───────── synchronisation : appliquer ce qui arrive ───────── */

  /**
   * N'écrit que ce qui est plus récent. `watermark` : horodatage de la dernière synchronisation avec cet appareil ; si une zone
   * de texte ou un tableau a changé des deux côtés depuis, la version perdante est gardée à côté plutôt que perdue.
   */
  apply(incoming: Records, watermark = ''): Promise<ApplyResult> {
    return this.lock(async () => {
      const ops: Op[] = [];
      const pages = new Set<string>();
      const notebooks = new Set<string>();
      const result: ApplyResult = { changed: 0, conflicts: 0, revived: 0 };
      const kinds: [Change['kind'], Change['rec'][]][] = [['notebooks', incoming.notebooks], ['pages', incoming.pages], ['elements', incoming.elements]];
      for (const [kind, list] of kinds) {
        for (const rec of list) {
          const mine = await this.backend.get<Change['rec']>(kind, rec.id);
          this.clock.observe(rec.stamp);
          if (mine && mine.stamp >= rec.stamp) continue;
          if (kind === 'elements' && mine && !mine.deleted && !rec.deleted) {
            const a = mine as Element, b = rec as Element;
            const differ = (a.type === 'text' && b.type === 'text' && a.text !== b.text) || (a.type === 'table' && b.type === 'table' && JSON.stringify(a.cells ?? []) !== JSON.stringify(b.cells ?? []));
            if (differ && (a.type === 'text' || a.type === 'table') && a.stamp > watermark) {
              // Identifiant et horodatage déduits de la version perdante : appliquer deux fois donne la même copie.
              const keep = { ...a, id: `${a.id}~${a.stamp.split('.').slice(0, 2).join('')}`, x: a.x + 24, y: a.y + 24, z: a.z + 1 };
              ops.push({ store: 'elements', put: keep });
              result.conflicts++;
            }
          }
          ops.push({ store: kind, put: rec });
          result.changed++;
          await this.note(kind, rec, pages, notebooks);
        }
      }
      if (!ops.length) return result;
      await this.persist(ops, notebooks);
      result.revived = await this.revive(pages, notebooks);
      this.emit({ pages, notebooks, source: 'remote' });
      return result;
    });
  }

  /** Une page (ou un carnet) supprimée ici mais modifiée ensuite sur l'autre appareil revient : on ne perd jamais d'écriture. */
  private async revive(pages: Set<string>, notebooks: Set<string>): Promise<number> {
    const heads = await this.loadHeads();
    const allPages = await this.backend.getAll<Page>('pages');
    const newerThan = (pageId: string, stamp: string) => [...(heads.get(pageId)?.values() ?? [])].some((h) => !h.dead && h.stamp > stamp);
    const ops: Op[] = [];
    for (const p of allPages) {
      if (!p.deleted || !newerThan(p.id, p.stamp)) continue;
      p.deleted = false;
      p.stamp = this.clock.next();
      ops.push({ store: 'pages', put: p });
      pages.add(p.id);
      notebooks.add(p.notebookId);
    }
    for (const n of await this.backend.getAll<Notebook>('notebooks')) {
      if (!n.deleted) continue;
      const alive = allPages.some((p) => p.notebookId === n.id && !p.deleted && (p.stamp > n.stamp || newerThan(p.id, n.stamp)));
      if (!alive) continue;
      ops.push({ store: 'notebooks', put: { ...n, deleted: false, trashedAt: null, stamp: this.clock.next() } });
      notebooks.add(n.id);
    }
    if (ops.length) await this.persist([...ops], notebooks);
    return ops.length;
  }

  /** L'horodatage au-delà duquel un élément d'une page supprimée compte encore : sinon on ne le redemande pas. */
  async tombstones(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const gone = new Map((await this.backend.getAll<Notebook>('notebooks')).filter((n) => n.deleted).map((n) => [n.id, n.stamp]));
    for (const p of await this.backend.getAll<Page>('pages')) {
      const a = p.deleted ? p.stamp : '';
      const b = gone.get(p.notebookId) ?? '';
      if (a || b) out.set(p.id, a > b ? a : b);
    }
    return out;
  }

  markSynced(peer: string): Promise<void> {
    return this.lock(() => this.setMeta(`sync:${peer}`, this.clock.peek()));
  }
  async lastSync(peer: string): Promise<string> {
    return (await this.meta<string>(`sync:${peer}`)) ?? '';
  }

  /**
   * Libère la place : contenu des carnets supprimés pour de bon, pages supprimées depuis plus d'un mois, fichiers joints que plus
   * rien n'utilise. Les pierres tombales restent (quelques octets), pour que l'autre appareil apprenne la suppression.
   */
  gc(graceMs = 30 * 86_400_000): Promise<number> {
    return this.lock(async () => {
      const notebooks = await this.backend.getAll<Notebook>('notebooks');
      const pages = await this.backend.getAll<Page>('pages');
      const elements = await this.backend.getAll<Element>('elements');
      const assets = await this.backend.getAll<Asset>('assets');
      const goneNb = new Map(notebooks.filter((n) => n.deleted).map((n) => [n.id, n.stamp]));
      const old = (stamp: string) => this.now() - parseInt(stamp.split('.')[0]!, 36) > graceMs;
      const limit = new Map<string, string>();
      for (const p of pages) {
        const stamp = goneNb.get(p.notebookId) ?? (p.deleted && old(p.stamp) ? p.stamp : undefined);
        if (stamp) limit.set(p.id, stamp);
      }
      const ops: Op[] = [];
      const used = new Set<string>();
      for (const e of elements) {
        const stamp = limit.get(e.pageId);
        if (stamp && e.stamp <= stamp) ops.push({ store: 'elements', del: e.id });
        else if (e.type === 'image' && !e.deleted) used.add(e.asset);
      }
      for (const p of pages) if (p.pdf && !limit.has(p.id)) used.add(p.pdf.asset);
      // Une heure de marge : un import en cours écrit le fichier avant les pages qui s'en servent.
      for (const a of assets) if (!used.has(a.id) && this.now() - a.createdAt > 3_600_000) ops.push({ store: 'assets', del: a.id });
      if (ops.length) {
        await this.backend.write(ops);
        this.heads = null;
      }
      return ops.length;
    });
  }
}
