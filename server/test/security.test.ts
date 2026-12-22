/** Garde-fous de mise en ligne : sonde, en-têtes de sécurité, taille des corps, limites de débit. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';
process.env.SECURE_COOKIES = 'false';

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const { MAX_BODY_BYTES } = await import('../src/http.ts');
const app = buildApp();

interface Resp { status: number; json: any; cookie: string | null; headers: Headers; text: string }

async function call(method: string, path: string, opts: { json?: unknown; cookie?: string | null; headers?: Record<string, string> } = {}): Promise<Resp> {
  const headers: Record<string, string> = { host: 'localhost', origin: 'http://localhost', ...opts.headers };
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.request(path, { method, headers, body: opts.json === undefined ? undefined : JSON.stringify(opts.json) });
  const text = await res.text();
  const set = res.headers.getSetCookie().find((c) => c.startsWith('rv_session='));
  return { status: res.status, json: text ? JSON.parse(text) : null, cookie: set ? set.split(';')[0]! : null, headers: res.headers, text };
}

const PW = 'correct-horse-staple';
let cookie = '';

describe('mise en ligne', () => {
  before(async () => {
    cookie = (await call('POST', '/api/auth/register', { json: { username: 'garde', password: PW, displayName: 'Garde', inviteCode: 'sesame' } })).cookie!;
    assert.ok(cookie, 'le compte de test doit pouvoir se créer');
  });

  it('expose une sonde de disponibilité sans authentification', async () => {
    const r = await call('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true });
  });

  it('répond en JSON sur une route d’API inconnue (aucun repli sur index.html)', async () => {
    // Sans session : 401, comme une route protégée — deviner l’existence d’une route ne donne rien.
    const anon = await call('GET', '/api/pas-une-route');
    assert.equal(anon.status, 401);
    assert.match(anon.headers.get('content-type') ?? '', /application\/json/);
    assert.equal(anon.text.includes('<div id="root">'), false, 'jamais la page du site pour une route d’API');
    // Avec session : la route n’existe pas, et c’est dit en JSON.
    const r = await call('GET', '/api/pas-une-route', { cookie });
    assert.equal(r.status, 404);
    assert.match(r.headers.get('content-type') ?? '', /application\/json/);
    assert.equal(r.json.error, 'not_found');
  });

  it('pose les en-têtes de sécurité, sans forcer HTTPS (le site doit marcher en réseau local)', async () => {
    const { headers } = await call('GET', '/api/health');
    const csp = headers.get('content-security-policy') ?? '';
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /https:\/\/i\.ytimg\.com/, 'les miniatures YouTube doivent être autorisées');
    assert.match(csp, /https:\/\/www\.youtube-nocookie\.com/, 'le lecteur intégré doit être autorisé');
    assert.ok(!csp.includes('upgrade-insecure-requests'), 'aucune montée en HTTPS forcée : sinon le site casse en HTTP');
    assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('referrer-policy'), 'same-origin');
    assert.match(headers.get('strict-transport-security') ?? '', /max-age=\d+/);
    assert.match(headers.get('permissions-policy') ?? '', /camera=\(\)/);
  });

  it('n’accepte pas de corps JSON démesuré', async () => {
    const gros = 'x'.repeat(MAX_BODY_BYTES + 1024);
    const r = await call('POST', '/api/reports', { cookie, json: { itemType: 'section', itemId: 'demo.chap1#s1', message: gros } });
    assert.equal(r.status, 413);
    assert.equal(r.json.error, 'payload_too_large');
  });

  it('exige un corps JSON pour les requêtes qui modifient l’état', async () => {
    const r = await call('POST', '/api/reports', { cookie, headers: { 'content-type': 'text/plain' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'bad_content_type');
  });

  it('limite la recherche plein texte par utilisateur', async () => {
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await call('GET', '/api/search?q=hessienne', { cookie })).status;
    assert.equal(last, 429, 'la 61e recherche de la minute doit être refusée');
    const r = await call('GET', '/api/search?q=hessienne', { cookie });
    assert.equal(r.json.error, 'rate_limited');
  });

  it('ne sert que des PDF depuis le dossier des supports', async () => {
    assert.equal((await call('GET', '/api/sources/demo/chap1.yaml', { cookie })).status, 404);
    assert.equal((await call('GET', '/api/sources/demo/..%2F..%2Fsecret.pdf', { cookie })).status, 404);
  });
});
