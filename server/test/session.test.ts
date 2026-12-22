/** Durée de vie des sessions : le cookie doit suivre la prolongation faite en base, sinon le navigateur oublie la connexion. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';
process.env.SECURE_COOKIES = 'false';
process.env.SESSION_DAYS = '30';
process.env.TRUST_PROXY = 'true';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const { one, run } = await import('../src/db.ts');
const { purgeExpiredSessions } = await import('../src/auth/session.ts');
const app = buildApp();

const DAY = 86_400_000;
const PW = 'correct-horse-staple';
let n = 0;

interface Resp { status: number; setCookies: string[]; token: string | null }
async function call(method: string, path: string, opts: { json?: unknown; token?: string | null } = {}): Promise<Resp> {
  const headers: Record<string, string> = { host: 'localhost', origin: 'http://localhost', 'x-forwarded-for': `10.9.0.${++n}` };
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.cookie = `rv_session=${opts.token}`;
  const res = await app.request(path, { method, headers, body: opts.json === undefined ? undefined : JSON.stringify(opts.json) });
  await res.text();
  const setCookies = res.headers.getSetCookie().filter((c) => c.startsWith('rv_session='));
  const token = setCookies.length ? setCookies[setCookies.length - 1]!.split(';')[0]!.slice('rv_session='.length) : null;
  return { status: res.status, setCookies, token };
}
const cookieExpiry = (setCookie: string): number => Date.parse(/expires=([^;]+)/i.exec(setCookie)![1]!);
const sessionRow = () => one<{ expires_at: number }>('SELECT expires_at FROM sessions')!;

describe('sessions glissantes', () => {
  let token = '';

  it('la connexion donne un cookie valable 30 jours', async () => {
    const r = await call('POST', '/api/auth/register', { json: { username: 'alice', password: PW, inviteCode: 'sesame' } });
    assert.equal(r.status, 201);
    token = r.token!;
    assert.ok(Math.abs(cookieExpiry(r.setCookies[0]!) - (Date.now() + 30 * DAY)) < 5000);
  });

  it('une requête le jour même ne réécrit rien en base', async () => {
    const before = sessionRow().expires_at;
    assert.equal((await call('GET', '/api/auth/me', { token })).status, 200);
    assert.equal(sessionRow().expires_at, before);
  });

  it('un étudiant actif garde sa connexion : la session ET le cookie sont prolongés', async () => {
    // 20 jours plus tard : il ne reste que 10 jours à la session.
    run('UPDATE sessions SET expires_at = ?', Date.now() + 10 * DAY);
    const r = await call('GET', '/api/auth/me', { token });
    assert.equal(r.status, 200);
    assert.ok(Math.abs(sessionRow().expires_at - (Date.now() + 30 * DAY)) < 5000, 'la session repart pour 30 jours');
    assert.equal(r.setCookies.length, 1, 'le cookie est renvoyé avec la nouvelle échéance (avant : jamais, il expirait au 30e jour)');
    assert.ok(Math.abs(cookieExpiry(r.setCookies[0]!) - (Date.now() + 30 * DAY)) < 5000);
  });

  it('une session prolongée par l’ancien code (cookie resté à l’ancienne date) est remise d’aplomb', async () => {
    // Base prolongée jusqu'à +29,5 jours, cookie du navigateur sur le point d'expirer : le cookie suit la base à la première requête.
    run('UPDATE sessions SET expires_at = ?', Date.now() + 29.5 * DAY);
    const r = await call('GET', '/api/auth/me', { token });
    assert.equal(r.status, 200);
    assert.ok(Math.abs(cookieExpiry(r.setCookies[0]!) - (Date.now() + 29.5 * DAY)) < 5000);
  });

  it('une session existante reste valide (même jeton, même base)', async () => {
    run('UPDATE sessions SET expires_at = ?', Date.now() + 3 * DAY);
    assert.equal((await call('GET', '/api/auth/me', { token })).status, 200);
    assert.equal((await call('GET', '/api/study/subjects', { token })).status < 500, true);
  });

  it('la suppression du compte efface bien le cookie (le dernier Set-Cookie gagne)', async () => {
    const r = await call('POST', '/api/auth/me/delete', { token, json: { password: PW } });
    assert.equal(r.status, 200);
    assert.ok(/max-age=0|expires=thu, 01 jan 1970/i.test(r.setCookies[r.setCookies.length - 1]!), 'le cookie de fin de réponse est celui qui efface');
  });
});

describe('sessions expirées', () => {
  it('une session expirée est refusée puis nettoyée ; les autres restent', async () => {
    const a = await call('POST', '/api/auth/register', { json: { username: 'bob', password: PW, inviteCode: 'sesame' } });
    // Le code de bootstrap ne sert plus après le premier compte : on se connecte plutôt avec le compte créé.
    const t = a.status === 201 ? a.token! : (await call('POST', '/api/auth/login', { json: { username: 'bob', password: PW } })).token!;
    assert.ok(t);
    run('UPDATE sessions SET expires_at = ?', Date.now() - 1000);
    assert.equal((await call('GET', '/api/auth/me', { token: t })).status, 401);
    assert.equal(one('SELECT 1 FROM sessions'), undefined);
    purgeExpiredSessions();
  });
});
