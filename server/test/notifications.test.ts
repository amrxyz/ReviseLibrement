/** Notifications : abonnements Web Push (chiffrement vérifié côté « téléphone »), rappels, dépassements au classement, DS. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';
process.env.SECURE_COOKIES = 'false';
process.env.TRUST_PROXY = 'true';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const { all, one, run } = await import('../src/db.ts');
const { setPushTransport } = await import('../src/push/send.ts');
const { runNotificationTick, parisClock, daysBetween } = await import('../src/push/tick.ts');
const { vapidKeys } = await import('../src/push/vapid.ts');
const app = buildApp();

/* ───────── Un faux téléphone : génère ses clés, reçoit le message chiffré et le déchiffre (RFC 8291) ───────── */
const b64url = (b: Uint8Array): string => Buffer.from(b).toString('base64url');
async function fakePhone() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const hkdf = async (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) => {
    const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
  };
  async function decrypt(body: Uint8Array): Promise<{ title: string; body: string; url: string }> {
    const salt = body.slice(0, 16);
    const idlen = body[20]!;
    const asPub = body.slice(21, 21 + idlen);
    const cipher = body.slice(21 + idlen);
    const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, pair.privateKey, 256));
    const enc = new TextEncoder();
    const keyInfo = new Uint8Array([...enc.encode('WebPush: info\0'), ...pub, ...asPub]);
    const ikm = await hkdf(auth, secret, keyInfo, 32);
    const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
    let end = plain.length;
    while (end > 0 && plain[end - 1] === 0) end--; // bourrage
    assert.equal(plain[end - 1], 2, 'délimiteur de fin de message');
    return JSON.parse(new TextDecoder().decode(plain.slice(0, end - 1)));
  }
  return { p256dh: b64url(pub), auth: b64url(auth), decrypt };
}

interface Sent { endpoint: string; headers: Record<string, string>; message: { title: string; body: string; url: string } }
const sent: Sent[] = [];
const phones = new Map<string, Awaited<ReturnType<typeof fakePhone>>>();
setPushTransport(async (endpoint, init) => {
  const phone = phones.get(endpoint)!;
  sent.push({ endpoint, headers: init.headers as Record<string, string>, message: await phone.decrypt(init.body as Uint8Array) });
  return { status: 201 };
});

let n = 0;
async function call(method: string, path: string, opts: { json?: unknown; cookie?: string | null } = {}) {
  const headers: Record<string, string> = { host: 'localhost', origin: 'http://localhost', 'x-forwarded-for': `10.8.0.${++n}` };
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.request(path, { method, headers, body: opts.json === undefined ? undefined : JSON.stringify(opts.json) });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('rv_session='));
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, cookie: set ? set.split(';')[0]! : null };
}

const PW = 'correct-horse-staple';
let alice = '';
let aliceId = 0;
let bobId = 0;
const ENDPOINT_A = 'https://web.push.apple.com/alice-phone';

/** Un instant précis : 22 octobre 2026, 18 h à Paris (UTC+2). */
const at = (day: number, hourParis: number, minute = 0): number => Date.UTC(2026, 9, day, hourParis - 2, minute);

function work(userId: number, createdAt: number, count = 1): void {
  for (let i = 0; i < count; i++) {
    run("INSERT INTO question_attempts (user_id, question_id, subject_id, chapter_id, correct, score, response, context, mock_id, created_at) VALUES (?, 'demo.chap1.q1', 'demo', 'demo.chap1', 1, 1, 'null', 'practice', NULL, ?)", userId, createdAt + i);
  }
}

describe('horloge de Paris', () => {
  it('donne la date, l’heure et le minuit de Paris, été comme hiver', () => {
    const summer = parisClock(at(22, 18));
    assert.deepEqual([summer.date, summer.hour], ['2026-10-22', 18]);
    assert.equal(summer.midnight, Date.UTC(2026, 9, 21, 22, 0));
    const winter = parisClock(Date.UTC(2026, 11, 14, 17, 30)); // UTC+1
    assert.deepEqual([winter.date, winter.hour], ['2026-12-14', 18]);
    assert.equal(winter.midnight, Date.UTC(2026, 11, 13, 23, 0));
    assert.equal(daysBetween('2026-10-22', '2026-10-25'), 3);
  });
});

describe('abonnements', () => {
  it('prépare deux comptes et fournit la clé publique du serveur', async () => {
    alice = (await call('POST', '/api/auth/register', { json: { username: 'alice', password: PW, inviteCode: 'sesame' } })).cookie!;
    const code = (await call('GET', '/api/admin/invite', { cookie: alice })).json.invite.code;
    const bob = await call('POST', '/api/auth/register', { json: { username: 'bobby', password: PW, inviteCode: code } });
    aliceId = one<{ id: number }>("SELECT id FROM users WHERE username = 'alice'")!.id;
    bobId = one<{ id: number }>("SELECT id FROM users WHERE username = 'bobby'")!.id;
    assert.ok(bob.cookie);
    const key = await call('GET', '/api/push/key', { cookie: alice });
    assert.equal(key.status, 200);
    assert.equal(Buffer.from(key.json.publicKey, 'base64url').length, 65, 'point P-256 non compressé');
    assert.equal((await vapidKeys()).publicKey, key.json.publicKey);
    assert.equal((await call('GET', '/api/push/key')).status, 401);
  });

  it('refuse une adresse qui n’est pas un service de notification (pas de requêtes serveur vers n’importe où)', async () => {
    const phone = await fakePhone();
    for (const endpoint of ['https://example.com/hook', 'http://web.push.apple.com/x', 'https://127.0.0.1/x', 'https://web.push.apple.com.evil.example/x']) {
      const r = await call('POST', '/api/push/subscribe', { cookie: alice, json: { endpoint, keys: { p256dh: phone.p256dh, auth: phone.auth } } });
      assert.equal(r.status, 422, endpoint);
    }
  });

  it('enregistre un appareil, sans doublon, et envoie une notification test lisible', async () => {
    const phone = await fakePhone();
    phones.set(ENDPOINT_A, phone);
    assert.equal((await call('POST', '/api/notifications/test', { cookie: alice })).status, 409, 'aucun appareil abonné');
    for (let i = 0; i < 2; i++) {
      assert.equal((await call('POST', '/api/push/subscribe', { cookie: alice, json: { endpoint: ENDPOINT_A, keys: { p256dh: phone.p256dh, auth: phone.auth }, userAgent: 'iPhone' } })).status, 201);
    }
    assert.equal(one<{ n: number }>('SELECT COUNT(*) n FROM push_subscriptions')!.n, 1);
    const t = await call('POST', '/api/notifications/test', { cookie: alice });
    assert.equal(t.status, 200);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.headers.authorization!, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/, 'en-tête VAPID (RFC 8292)');
    assert.equal(sent[0]!.headers['content-encoding'], 'aes128gcm');
    assert.match(sent[0]!.message.title, /notifications fonctionnent/);
    const feed = await call('GET', '/api/notifications', { cookie: alice });
    assert.equal(feed.json.items.length, 1);
    assert.equal(feed.json.unread, 1);
    assert.equal(feed.json.devices.length, 1);
  });

  it('change ses préférences et marque le fil comme lu', async () => {
    const bad = await call('PUT', '/api/notifications/prefs', { cookie: alice, json: { reminder: true, reminderHour: 3, rank: true, exam: true, streak: true } });
    assert.equal(bad.status, 422, 'pas de rappel en pleine nuit');
    const ok = await call('PUT', '/api/notifications/prefs', { cookie: alice, json: { reminder: true, reminderHour: 18, rank: true, exam: true, streak: true } });
    assert.equal(ok.json.prefs.reminderHour, 18);
    await call('POST', '/api/notifications/read', { cookie: alice });
    assert.equal((await call('GET', '/api/notifications', { cookie: alice })).json.unread, 0);
  });

  it('un abonnement mort (410) est retiré tout seul', async () => {
    run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, 'https://fcm.googleapis.com/mort', ?, ?, 0)", aliceId, (await fakePhone()).p256dh, 'AAAAAAAAAAAAAAAAAAAAAA');
    phones.set('https://fcm.googleapis.com/mort', await fakePhone());
    setPushTransport(async (endpoint) => ({ status: endpoint.includes('mort') ? 410 : 201 }));
    await call('POST', '/api/notifications/test', { cookie: alice });
    assert.equal(one('SELECT 1 FROM push_subscriptions WHERE endpoint LIKE ?', '%mort%'), undefined);
    assert.ok(one('SELECT 1 FROM push_subscriptions WHERE endpoint = ?', ENDPOINT_A));
    setPushTransport(async (endpoint, init) => {
      sent.push({ endpoint, headers: init.headers as Record<string, string>, message: await phones.get(endpoint)!.decrypt(init.body as Uint8Array) });
      return { status: 201 };
    });
  });
});

describe('rappels de révision', () => {
  it('rappelle à l’heure choisie ceux qui n’ont pas encore travaillé, une seule fois par jour', async () => {
    sent.length = 0;
    const r1 = await runNotificationTick(at(22, 18, 5));
    const mine = sent.filter((s) => s.endpoint === ENDPOINT_A);
    assert.equal(mine.length, 1);
    assert.equal(mine[0]!.message.url, '/');
    assert.match(mine[0]!.message.title, /réviser|révision|série|DS/i);
    assert.ok(r1.sent >= 2, 'Bob (sans appareil) reçoit aussi la notification dans le fil');
    const again = await runNotificationTick(at(22, 18, 20));
    assert.equal(again.sent, 0, 'même clé du jour : aucun doublon');
  });

  it('ne dérange pas la nuit, ni ceux qui ont déjà révisé aujourd’hui', async () => {
    assert.equal((await runNotificationTick(at(23, 3))).sent, 0, 'rien à 3 h du matin');
    work(aliceId, at(23, 10));
    const before = one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND kind = 'reminder'", aliceId)!.n;
    await runNotificationTick(at(23, 18));
    assert.equal(one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND kind = 'reminder'", aliceId)!.n, before, 'Alice a déjà révisé : pas de rappel');
    assert.equal(one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND kind = 'reminder'", bobId)!.n, 2, 'Bob n’a rien fait : il est rappelé');
  });

  it('prévient « dernière chance » quand une série est en jeu, puis fête les paliers', async () => {
    work(bobId, at(22, 11)); work(bobId, at(23, 11)); // série de 2 jours (hier et avant-hier), rien aujourd’hui (24)
    await runNotificationTick(at(24, 21, 10));
    const last = all<{ title: string }>("SELECT title FROM notifications WHERE user_id = ? AND kind = 'lastcall'", bobId);
    assert.equal(last.length, 1);
    assert.match(last[0]!.title, /Dernière chance/);
    work(bobId, at(24, 22, 0)); // il sauve sa série : 3 jours
    await runNotificationTick(at(24, 21, 20));
    assert.equal(one('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe = ?', bobId, 'streak:3') !== undefined, true, 'palier de 3 jours fêté');
  });

  it('respecte les préférences : rappel désactivé = silence', async () => {
    await call('PUT', '/api/notifications/prefs', { cookie: alice, json: { reminder: false, reminderHour: 18, rank: true, exam: true, streak: true } });
    const before = one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND kind = 'reminder'", aliceId)!.n;
    await runNotificationTick(at(25, 18));
    assert.equal(one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND kind = 'reminder'", aliceId)!.n, before);
    await call('PUT', '/api/notifications/prefs', { cookie: alice, json: { reminder: true, reminderHour: 18, rank: true, exam: true, streak: true } });
  });
});

describe('classement et DS', () => {
  it('prévient quand quelqu’un te dépasse, en le nommant', async () => {
    run('DELETE FROM kv WHERE k = ?', 'rank_snapshot');
    const day = 26;
    work(aliceId, at(day, 9), 30);
    await runNotificationTick(at(day, 10, 0)); // relevé de départ : Alice devant
    work(bobId, at(day, 10, 30), 80); // Bob passe devant
    sent.length = 0;
    await runNotificationTick(at(day, 11, 0));
    const hit = all<{ title: string; body: string; url: string }>("SELECT title, body, url FROM notifications WHERE user_id = ? AND dedupe = ?", aliceId, `rank:2026-10-${day}:${bobId}`);
    assert.equal(hit.length, 1);
    assert.match(hit[0]!.title, /bobby vient de te dépasser/);
    assert.match(hit[0]!.body, /2e du classement/);
    assert.equal(hit[0]!.url, '/classement');
    assert.ok(sent.some((s) => s.endpoint === ENDPOINT_A && /bobby/.test(s.message.title)), 'et poussé sur le téléphone d’Alice');
    const again = await runNotificationTick(at(day, 11, 15));
    assert.equal(again.sent, 0, 'pas de répétition tant que rien ne change');
  });

  it('prévient à J-3 d’un DS, avec la maîtrise du moment', async () => {
    run("INSERT INTO exams (subject_id, exam_date, updated_at) VALUES ('demo', '2026-10-30', 0) ON CONFLICT (subject_id) DO UPDATE SET exam_date = excluded.exam_date", );
    await runNotificationTick(at(27, 9));
    const n = one<{ title: string; body: string }>("SELECT title, body FROM notifications WHERE user_id = ? AND kind = 'exam' AND dedupe = 'exam:demo:3'", aliceId);
    assert.ok(n, 'notification J-3');
    assert.match(n!.title, /Dans 3 jours|dans 3 jours/);
    assert.equal(one('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe = ?', aliceId, 'exam:demo:7'), undefined);
  });
});
