/** Carnets : le rangement local, la synchronisation entre deux appareils, le canal, la sauvegarde et la mise en relation. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';

import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';

import { readArchive, writeArchive } from '../../web/src/carnets/archive.ts';
import { hitElement, inLasso, splitStroke, transformElement } from '../../web/src/carnets/geometry.ts';
import { Clock } from '../../web/src/carnets/ids.ts';
import type { ChannelLike } from '../../web/src/carnets/link.ts';
import { writePdf } from '../../web/src/carnets/pdfWriter.ts';
import { PeerSession, type PeerEvents, type Trusted } from '../../web/src/carnets/peer.ts';
import { hmacSha256, hex, sha256 } from '../../web/src/carnets/sha256.ts';
import { recognize } from '../../web/src/carnets/shapes.ts';
import { CarnetStore, MemoryBackend } from '../../web/src/carnets/store.ts';
import { pull } from '../../web/src/carnets/sync.ts';
import type { Element, StrokeElement, TextElement } from '../../web/src/carnets/types.ts';
import { Signaling } from '../src/carnets/signal.ts';

/** Deux appareils dont l'horloge avance à chaque lecture : les horodatages sont tous distincts et dans l'ordre des actions. */
let time = 1_800_000_000_000;
const now = () => (time += 5);
const device = () => CarnetStore.open(new MemoryBackend(), now);

const stroke = (id: string, pageId: string, points = [0, 0, 0.5, 100, 0, 0.5]): StrokeElement => ({ id, pageId, stamp: '', type: 'stroke', tool: 'ball', color: 'ink', width: 4, points, z: now() });
const text = (id: string, pageId: string, value: string): TextElement => ({ id, pageId, stamp: '', type: 'text', x: 10, y: 10, w: 200, h: 30, text: value, size: 24, color: 'ink', z: now() });

const sync = async (a: CarnetStore, b: CarnetStore) => {
  await pull(a, b, b.deviceId);
  await pull(b, a, a.deviceId);
};
/** Tout ce qui se voit, sans les horodatages. */
async function content(s: CarnetStore) {
  const out: unknown[] = [];
  for (const n of (await s.notebooks()).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const pages = [];
    for (const p of await s.pages(n.id)) pages.push({ id: p.id, elements: (await s.elements(p.id)).map((e) => (e.type === 'text' ? e.text : e.id)).sort() });
    out.push({ name: n.name, trashed: !!n.trashedAt, pages });
  }
  return out;
}
async function seed(s: CarnetStore) {
  const nb = await s.createNotebook({ name: 'Physique' });
  const page = (await s.pages(nb.id))[0]!;
  await s.commit([{ kind: 'elements', rec: stroke('s1', page.id) }]);
  return { nb, page };
}

describe('carnets : empreintes et horloge', () => {
  it('sha256 et hmac donnent les mêmes résultats que node:crypto', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 200, 1000]) {
      const data = new Uint8Array(randomBytes(n));
      assert.equal(hex(sha256(data)), createHash('sha256').update(data).digest('hex'), `longueur ${n}`);
    }
    for (const key of ['', 'clé', 'k'.repeat(64), 'k'.repeat(130)]) {
      assert.equal(hmacSha256(key, 'message é'), createHmac('sha256', key).update('message é').digest('hex'));
    }
  });

  it('l’horloge avance toujours, même après un horodatage venu du futur', () => {
    const c = new Clock('aaaaaaaaaaaa', () => 1000);
    const a = c.next(), b = c.next();
    assert.ok(b > a);
    c.observe(new Clock('bbbbbbbbbbbb', () => 9_999_999).next());
    assert.ok(c.next() > '000005' && c.next() > b);
  });
});

describe('carnets : rangement', () => {
  it('annule et rétablit ; un trait effacé ne garde pas son contenu', async () => {
    const s = await device();
    const { page } = await seed(s);
    const added = await s.commit([{ kind: 'elements', rec: stroke('s2', page.id) }]);
    assert.equal((await s.elements(page.id)).length, 2);
    const undone = await s.replay(added, true);
    assert.equal((await s.elements(page.id)).length, 1);
    const [tomb] = (await s.records({ elements: ['s2'] })).elements as StrokeElement[];
    assert.equal(tomb!.deleted, true);
    assert.equal(tomb!.points, undefined);
    assert.equal(undone.length, 1);
    await s.replay(added, false);
    assert.equal((await s.elements(page.id)).length, 2);
  });

  it('les données survivent à une réouverture, avec le même identifiant d’appareil', async () => {
    const backend = new MemoryBackend();
    const a = await CarnetStore.open(backend, now);
    const { page } = await seed(a);
    const b = await CarnetStore.open(backend, now);
    assert.equal(b.deviceId, a.deviceId);
    assert.equal((await b.elements(page.id)).length, 1);
  });
});

describe('carnets : synchronisation', () => {
  it('envoie un carnet à l’autre appareil ; la seconde fois, plus rien ne passe', async () => {
    const [a, b] = [await device(), await device()];
    await seed(a);
    await sync(a, b);
    assert.deepEqual(await content(b), await content(a));
    assert.deepEqual(await pull(b, a, a.deviceId), { received: 0, files: 0, conflicts: 0, revived: 0 });
  });

  it('additionne ce qui est écrit des deux côtés sur la même page', async () => {
    const [a, b] = [await device(), await device()];
    const { page } = await seed(a);
    await sync(a, b);
    await a.commit([{ kind: 'elements', rec: stroke('a1', page.id) }]);
    await b.commit([{ kind: 'elements', rec: stroke('b1', page.id) }]);
    await sync(a, b);
    assert.deepEqual((await a.elements(page.id)).map((e) => e.id).sort(), ['a1', 'b1', 's1']);
    assert.deepEqual(await content(b), await content(a));
  });

  it('propage les effacements, la corbeille et la suppression définitive', async () => {
    const [a, b] = [await device(), await device()];
    const { nb, page } = await seed(a);
    await sync(a, b);
    const [s1] = await a.elements(page.id);
    await a.commit([{ kind: 'elements', rec: { ...s1!, deleted: true } }]);
    await sync(a, b);
    assert.equal((await b.elements(page.id)).length, 0);
    await b.updateNotebook(nb.id, { trashedAt: now() });
    await sync(a, b);
    assert.ok((await a.notebook(nb.id))!.trashedAt);
    await a.deleteForever(nb.id);
    await sync(a, b);
    assert.equal(await b.notebook(nb.id), undefined);
    await sync(a, b);
    assert.equal(await a.notebook(nb.id), undefined);
  });

  it('une page supprimée ici mais écrite ensuite là-bas revient des deux côtés', async () => {
    const [a, b] = [await device(), await device()];
    const { page } = await seed(a);
    await sync(a, b);
    await a.commit([{ kind: 'pages', rec: { ...page, deleted: true } }]);
    await b.commit([{ kind: 'elements', rec: stroke('apres', page.id) }]);
    await sync(a, b);
    await sync(a, b);
    for (const s of [a, b]) {
      const nb = (await s.notebooks())[0]!;
      assert.equal((await s.pages(nb.id)).length, 1);
      assert.ok((await s.elements(page.id)).some((e) => e.id === 'apres'));
    }
  });

  it('un même texte modifié des deux côtés : les deux versions sont gardées, et les appareils s’accordent', async () => {
    const [a, b] = [await device(), await device()];
    const { page } = await seed(a);
    await a.commit([{ kind: 'elements', rec: text('t', page.id, 'départ') }]);
    await sync(a, b);
    const edit = async (s: CarnetStore, value: string) => {
      const t = (await s.elements(page.id)).find((e) => e.id === 't') as TextElement;
      await s.commit([{ kind: 'elements', rec: { ...t, text: value } }]);
    };
    await edit(a, 'version A');
    await edit(b, 'version B');
    await sync(a, b);
    await sync(a, b);
    const texts = async (s: CarnetStore) => (await s.elements(page.id)).filter((e): e is TextElement => e.type === 'text').map((e) => e.text).sort();
    assert.deepEqual(await texts(a), ['version A', 'version B']);
    assert.deepEqual(await texts(b), ['version A', 'version B']);
  });

  it('transfère les fichiers joints avant les pages qui s’en servent', async () => {
    const [a, b] = [await device(), await device()];
    const { page } = await seed(a);
    const data = new Uint8Array(randomBytes(50_000)).buffer;
    const asset = await a.putAsset(data, 'image/png');
    await a.commit([{ kind: 'elements', rec: { id: 'img', pageId: page.id, stamp: '', type: 'image', asset, x: 0, y: 0, w: 10, h: 10, z: now() } }]);
    const r = await pull(b, a, a.deviceId);
    assert.equal(r.files, 1);
    assert.deepEqual(new Uint8Array((await b.asset(asset))!.data), new Uint8Array(data));
  });
});

/** Deux bouts d'un canal de données, en mémoire. */
function channels(): [ChannelLike, ChannelLike] {
  const make = () => {
    const listeners = new Map<string, Set<(e: { data?: unknown }) => void>>();
    return {
      listeners,
      emit(type: string, data?: unknown) {
        for (const fn of [...(listeners.get(type) ?? [])]) fn({ data });
      }
    };
  };
  const sides = [make(), make()];
  const state = { open: true };
  return [0, 1].map((i) => ({
    get readyState() {
      return state.open ? 'open' : 'closed';
    },
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    binaryType: 'arraybuffer',
    send: (data: ArrayBuffer) => {
      assert.ok(data.byteLength <= 16_001, 'un morceau trop gros fermerait le canal');
      const copy = data.slice(0);
      queueMicrotask(() => sides[1 - i]!.emit('message', copy));
    },
    close: () => {
      if (!state.open) return;
      state.open = false;
      for (const s of sides) queueMicrotask(() => s.emit('close'));
    },
    addEventListener: (type: string, fn: (e: { data?: unknown }) => void) => {
      const set = sides[i]!.listeners.get(type) ?? new Set();
      set.add(fn);
      sides[i]!.listeners.set(type, set);
    },
    removeEventListener: (type: string, fn: (e: { data?: unknown }) => void) => void sides[i]!.listeners.get(type)?.delete(fn)
  })) as [ChannelLike, ChannelLike];
}

const until = async (ok: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 400; i++) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail('délai dépassé');
};

async function meet(a: CarnetStore, b: CarnetStore, books: [Map<string, Trusted>, Map<string, Trusted>], userIds: [number, number] = [1, 1]) {
  const [ca, cb] = channels();
  const log = [{ asked: 0, synced: 0, errors: [] as string[] }, { asked: 0, synced: 0, errors: [] as string[] }];
  const events = (i: number): PeerEvents => ({
    onAsk: () => void log[i]!.asked++,
    onSyncing: () => undefined,
    onSynced: () => void log[i]!.synced++,
    onError: (m) => void log[i]!.errors.push(m),
    onClose: () => undefined
  });
  const session = (i: 0 | 1, channel: ChannelLike, mine: CarnetStore, theirs: CarnetStore) =>
    new PeerSession(channel, mine, { id: mine.deviceId, name: `appareil ${i}`, userId: userIds[i] }, { id: theirs.deviceId, name: `appareil ${1 - i}` }, { get: (id) => books[i].get(id), set: (t) => void books[i].set(t.id, t) }, events(i));
  const pa = session(0, ca, a, b), pb = session(1, cb, b, a);
  await Promise.all([pa.greet(), pb.greet()]);
  return { pa, pb, log };
}

describe('carnets : liaison entre deux appareils', () => {
  it('rien ne passe avant que les deux aient accepté, puis tout se synchronise', async () => {
    const [a, b] = [await device(), await device()];
    await seed(a);
    const books: [Map<string, Trusted>, Map<string, Trusted>] = [new Map(), new Map()];
    const { pa, pb, log } = await meet(a, b, books);
    assert.deepEqual([log[0]!.asked, log[1]!.asked], [1, 1]);
    await pa.approve();
    assert.equal((await b.notebooks()).length, 0);
    await pb.approve();
    await until(() => log[0]!.synced > 0 && log[1]!.synced > 0);
    assert.deepEqual(await content(b), await content(a));
    assert.equal(books[0].get(b.deviceId)!.secret, books[1].get(a.deviceId)!.secret);
    pa.close();

    // La fois suivante, ils se reconnaissent sans rien demander, et un gros fichier passe en morceaux.
    const page = (await b.pages((await b.notebooks())[0]!.id))[0]!;
    const asset = await b.putAsset(new Uint8Array(randomBytes(300_000)).buffer, 'image/png');
    await b.commit([{ kind: 'elements', rec: { id: 'img', pageId: page.id, stamp: '', type: 'image', asset, x: 0, y: 0, w: 10, h: 10, z: now() } }]);
    const again = await meet(a, b, books);
    await until(async () => (await a.asset(asset))?.size === 300_000 && (await a.elements(page.id)).length === 2);
    assert.deepEqual([again.log[0]!.asked, again.log[1]!.asked], [0, 0]);
    again.pa.close();
  });

  it('un secret qui ne correspond pas redemande l’accord', async () => {
    const [a, b] = [await device(), await device()];
    const books: [Map<string, Trusted>, Map<string, Trusted>] = [
      new Map([[b.deviceId, { id: b.deviceId, name: 'b', secret: 'x', since: 0 }]]),
      new Map([[a.deviceId, { id: a.deviceId, name: 'a', secret: 'y', since: 0 }]])
    ];
    const { pa, log } = await meet(a, b, books);
    assert.deepEqual([log[0]!.asked, log[1]!.asked], [1, 1]);
    pa.close();
  });

  it('refuse un appareil d’un autre compte', async () => {
    const [a, b] = [await device(), await device()];
    const { pa, log } = await meet(a, b, [new Map(), new Map()], [1, 2]);
    assert.match(log[0]!.errors.join(), /même compte/);
    assert.match(log[1]!.errors.join(), /même compte/);
    pa.close();
  });
});

describe('carnets : sauvegarde dans un fichier', () => {
  it('restaure dans un appareil vide, et n’écrase rien dans un appareil déjà rempli', async () => {
    const a = await device();
    const { page } = await seed(a);
    const asset = await a.putAsset(new Uint8Array([1, 2, 3]).buffer, 'image/png');
    await a.commit([{ kind: 'elements', rec: { id: 'img', pageId: page.id, stamp: '', type: 'image', asset, x: 0, y: 0, w: 10, h: 10, z: now() } }]);
    const file = await (await writeArchive(a)).arrayBuffer();

    const b = await device();
    assert.deepEqual(await readArchive(b, file), { added: 1, restored: 0, copied: 0 });
    assert.deepEqual(await content(b), await content(a));
    assert.equal((await b.asset(asset))!.size, 3);

    assert.deepEqual(await readArchive(a, file), { added: 0, restored: 0, copied: 1 });
    const books = await a.notebooks();
    assert.equal(books.length, 2);
    assert.ok(books.some((n) => n.name.startsWith('Physique (sauvegarde du ')));
    assert.equal((await a.elements(page.id)).length, 2);
  });

  it('refuse un fichier quelconque ou tronqué', async () => {
    const a = await device();
    await seed(a);
    const file = await (await writeArchive(a)).arrayBuffer();
    await assert.rejects(readArchive(a, new TextEncoder().encode('%PDF-1.4 rien à voir').buffer), /pas une sauvegarde/);
    await assert.rejects(readArchive(a, file.slice(0, file.byteLength - 20)), /tronqué/);
  });
});

describe('carnets : géométrie, formes et PDF', () => {
  it('la gomme partielle coupe un trait en deux', () => {
    const el = stroke('s', 'p', [0, 0, 0.5, 100, 0, 0.5]);
    assert.ok(hitElement(el, 50, 1, 5));
    assert.equal(hitElement(el, 50, 40, 5), false);
    const parts = splitStroke(el, 50, 0, 8)!;
    assert.equal(parts.length, 2);
    assert.ok(Math.max(...parts[0]!.filter((_, i) => i % 3 === 0)) < 50);
    assert.ok(Math.min(...parts[1]!.filter((_, i) => i % 3 === 0)) > 50);
    assert.equal(splitStroke(el, 50, 90, 8), null);
  });

  it('le lasso prend ce qu’il entoure, et le redimensionnement suit', () => {
    const el: Element = stroke('s', 'p', [10, 10, 0.5, 20, 20, 0.5]);
    assert.ok(inLasso(el, [0, 0, 50, 0, 50, 50, 0, 50]));
    assert.equal(inLasso(el, [100, 100, 150, 100, 150, 150]), false);
    const moved = transformElement(el, { ox: 10, oy: 10, sx: 2, sy: 2, dx: 5, dy: 0 }) as StrokeElement;
    assert.deepEqual(moved.points, [15, 10, 0.5, 35, 30, 0.5]);
  });

  it('reconnaît une ligne, un rectangle, un cercle et un triangle, et laisse un gribouillis tranquille', () => {
    /** Un tracé à main levée qui passe par ces sommets, avec un léger tremblement. */
    const draw = (corners: number[][], steps = 24) => {
      const out: number[] = [];
      for (let i = 1; i < corners.length; i++) {
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          out.push(corners[i - 1]![0]! + (corners[i]![0]! - corners[i - 1]![0]!) * t + Math.sin(out.length) * 1.5, corners[i - 1]![1]! + (corners[i]![1]! - corners[i - 1]![1]!) * t + Math.cos(out.length) * 1.5, 0.5);
        }
      }
      return out;
    };
    assert.equal(recognize(draw([[0, 0], [300, 8]]))?.shape, 'line');
    assert.equal(recognize(draw([[0, 0], [300, 0], [300, 180], [0, 180], [0, 4]]))?.shape, 'rect');
    assert.equal(recognize(draw(Array.from({ length: 49 }, (_, i) => [200 + 120 * Math.cos((i / 48) * 2 * Math.PI), 200 + 120 * Math.sin((i / 48) * 2 * Math.PI)]), 3))?.shape, 'ellipse');
    assert.equal(recognize(draw([[150, 0], [300, 250], [0, 250], [148, 4]]))?.shape, 'triangle');
    assert.equal(recognize(draw([[0, 0], [200, 30], [20, 60], [220, 90], [30, 130]])), null);
  });

  it('écrit un PDF dont la table des positions est juste', () => {
    const bytes = writePdf([{ jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), px: 10, py: 14, w: 595, h: 842 }, { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), px: 10, py: 14, w: 595, h: 842 }]);
    const s = Buffer.from(bytes).toString('latin1');
    assert.ok(s.startsWith('%PDF-1.'));
    assert.ok(s.trimEnd().endsWith('%%EOF'));
    assert.match(s, /\/Count 2\b/);
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    assert.ok(s.slice(xref).startsWith('xref'));
    const offsets = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    assert.ok(offsets.length >= 6);
    offsets.forEach((at, i) => assert.ok(s.slice(at).startsWith(`${i + 1} 0 obj`), `objet ${i + 1}`));
  });
});

describe('carnets : mise en relation', () => {
  const [A, B, C] = ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc'];

  it('présente les appareils du même compte seulement, et passe leurs messages', async () => {
    const s = new Signaling();
    await s.poll(1, { id: A, name: 'PC' }, [], 0);
    const b = await s.poll(1, { id: B, name: 'iPad' }, [], 0);
    assert.deepEqual(b.peers, [{ id: A, name: 'PC' }]);
    assert.deepEqual((await s.poll(2, { id: C, name: 'autre' }, [], 0)).peers, []);
    assert.equal(s.send(2, C, A, 'x'), false);
    assert.equal(s.send(1, B, A, 'offre'), true);
    assert.deepEqual((await s.poll(1, { id: A, name: 'PC' }, [B], 0)).messages, [{ from: B, data: 'offre' }]);
    s.leave(1, B);
    assert.deepEqual((await s.poll(1, { id: A, name: 'PC' }, [B], 0)).peers, []);
  });

  it('réveille l’appel en attente quand un appareil arrive, et un seul onglet attend par appareil', async () => {
    const s = new Signaling();
    const waiting = s.poll(1, { id: A, name: 'PC' }, [], 5000, undefined, 'onglet1');
    await s.poll(1, { id: B, name: 'iPad' }, [A], 0);
    assert.deepEqual((await waiting).peers, [{ id: B, name: 'iPad' }]);
    const first = s.poll(1, { id: A, name: 'PC' }, [B], 5000, undefined, 'onglet1');
    const second = s.poll(1, { id: A, name: 'PC' }, [B], 20, undefined, 'onglet2');
    assert.equal((await first).replaced, true);
    assert.equal((await second).replaced, undefined);
  });
});

describe('carnets : routes', () => {
  it('exige une session, sépare les comptes et ne laisse passer que la mise en relation', async () => {
    const { buildApp } = await import('../src/app.ts');
    const app = buildApp();
    let ip = 0;
    const post = async (path: string, json: unknown, cookie = '') => {
      const res = await app.request(path, { method: 'POST', headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', cookie, 'x-forwarded-for': `10.9.0.${++ip}` }, body: JSON.stringify(json) });
      const set = res.headers.getSetCookie().find((c) => c.startsWith('rv_session='));
      return { status: res.status, json: (await res.json()) as any, cookie: set?.split(';')[0] ?? '' };
    };
    const device = { id: 'aaaaaaaaaaaa', name: 'PC' };
    assert.equal((await post('/api/carnets/signal/poll', { device })).status, 401);
    const alice = await post('/api/auth/register', { username: 'alice', password: 'correct-horse-staple', inviteCode: 'sesame' });
    assert.equal(alice.status, 201);
    const invite = await app.request('/api/admin/invite', { headers: { host: 'localhost', cookie: alice.cookie } });
    const bob = await post('/api/auth/register', { username: 'bobby', password: 'correct-horse-staple', inviteCode: ((await invite.json()) as any).invite.code });
    assert.equal(bob.status, 201);

    const session = 'f'.repeat(32);
    const gone = await post('/api/carnets/signal/send', { from: device.id, to: 'bbbbbbbbbbbb', data: { kind: 'bye', session } }, alice.cookie);
    assert.equal(gone.status, 404);
    const extra = await post('/api/carnets/signal/send', { from: device.id, to: 'bbbbbbbbbbbb', data: { kind: 'offer', session, note: 'contenu' } }, alice.cookie);
    assert.equal(extra.status, 422);
    const sdp = await post('/api/carnets/signal/send', { from: device.id, to: 'bbbbbbbbbbbb', data: { kind: 'offer', session, sdp: 'mes notes' } }, alice.cookie);
    assert.equal(sdp.status, 422);
    assert.equal((await post('/api/carnets/signal/leave', { device: device.id }, bob.cookie)).status, 200);
  });
});
