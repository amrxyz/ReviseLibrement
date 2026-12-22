/** Codes d'invitation réglables : durée, nombre de personnes, renouvellement immédiat. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';
process.env.SECURE_COOKIES = 'false';
process.env.TRUST_PROXY = 'true';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const { one, run } = await import('../src/db.ts');
const app = buildApp();

let n = 0;
async function call(method: string, path: string, opts: { json?: unknown; cookie?: string | null } = {}) {
  const headers: Record<string, string> = { host: 'localhost', origin: 'http://localhost', 'x-forwarded-for': `10.5.0.${++n}` };
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.request(path, { method, headers, body: opts.json === undefined ? undefined : JSON.stringify(opts.json) });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('rv_session='));
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, cookie: set ? set.split(';')[0]! : null };
}

const PW = 'correct-horse-staple';
let admin = '';
let student = '';
const register = (username: string, code: string) => call('POST', '/api/auth/register', { json: { username, password: PW, inviteCode: code } });

describe('codes d’invitation réglables', () => {
  it('par défaut : une heure, une personne', async () => {
    admin = (await register('chef', 'sesame')).cookie!;
    const r = await call('GET', '/api/admin/invite', { cookie: admin });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.settings, { ttlMinutes: 60, maxUses: 1 });
    assert.equal(r.json.invite.maxUses, 1);
    assert.equal(r.json.invite.uses, 0);
    assert.ok(Math.abs(r.json.invite.expiresAt - r.json.invite.createdAt - 3_600_000) < 1000);
    assert.deepEqual(r.json.limits.maxUses, { min: 1, max: 100 });
  });

  it('renouvelle tout de suite avec une durée et un nombre de personnes choisis', async () => {
    const before = (await call('GET', '/api/admin/invite', { cookie: admin })).json.invite.code;
    const r = await call('POST', '/api/admin/invite/rotate', { cookie: admin, json: { ttlMinutes: 24 * 60, maxUses: 3 } });
    assert.equal(r.status, 200);
    assert.notEqual(r.json.invite.code, before);
    assert.equal(r.json.invite.maxUses, 3);
    assert.ok(Math.abs(r.json.invite.expiresAt - r.json.invite.createdAt - 24 * 3_600_000) < 1000);
    assert.deepEqual(r.json.settings, { ttlMinutes: 1440, maxUses: 3 }, 'les réglages sont gardés pour les codes suivants');
    const old = await register('ancien', before);
    assert.equal(old.status, 403, 'l’ancien code ne marche plus');
  });

  it('un même code accepte exactement le nombre de personnes prévu, puis le suivant prend le relais', async () => {
    const code = (await call('GET', '/api/admin/invite', { cookie: admin })).json.invite.code;
    const names = ['premier', 'deuxieme', 'troisieme'];
    for (const [i, name] of names.entries()) {
      const r = await register(name, code);
      assert.equal(r.status, 201, name);
      if (i === 0) student = r.cookie!;
      const state = (await call('GET', '/api/admin/invite', { cookie: admin })).json;
      if (i < 2) {
        assert.equal(state.invite.code, code, 'tant qu’il reste des places, c’est le même code');
        assert.equal(state.invite.uses, i + 1);
      } else {
        assert.notEqual(state.invite.code, code, 'dernière place prise : un nouveau code est créé');
        assert.equal(state.invite.uses, 0);
        assert.equal(state.invite.maxUses, 3, 'avec les mêmes réglages');
      }
    }
    const fourth = await register('quatrieme', code);
    assert.equal(fourth.status, 403, 'le code est épuisé');
    const recent = (await call('GET', '/api/admin/invite', { cookie: admin })).json.recent;
    assert.deepEqual(recent.slice(0, 3).map((x: { usedBy: string }) => x.usedBy).sort(), [...names].sort());
  });

  it('ne dépasse jamais le nombre de places, même avec des inscriptions simultanées', async () => {
    await call('POST', '/api/admin/invite/rotate', { cookie: admin, json: { ttlMinutes: 60, maxUses: 2 } });
    const code = (await call('GET', '/api/admin/invite', { cookie: admin })).json.invite.code;
    const results = await Promise.all(['course1', 'course2', 'course3', 'course4'].map((u) => register(u, code)));
    assert.equal(results.filter((r) => r.status === 201).length, 2);
    assert.equal(one<{ uses: number }>('SELECT uses FROM invite_codes WHERE code = ?', code.replace('-', ''))!.uses, 2);
  });

  it('enregistre les réglages sans toucher au code en cours', async () => {
    const before = (await call('GET', '/api/admin/invite', { cookie: admin })).json.invite;
    const r = await call('PUT', '/api/admin/invite/settings', { cookie: admin, json: { ttlMinutes: 15, maxUses: 10 } });
    assert.equal(r.status, 200);
    assert.equal(r.json.invite.code, before.code);
    assert.deepEqual(r.json.settings, { ttlMinutes: 15, maxUses: 10 });
    const next = (await call('POST', '/api/admin/invite/rotate', { cookie: admin })).json.invite;
    assert.equal(next.maxUses, 10, 'un renouvellement sans corps reprend les réglages en place');
    assert.ok(Math.abs(next.expiresAt - next.createdAt - 15 * 60_000) < 1000);
  });

  it('refuse les valeurs hors bornes et les accès non autorisés', async () => {
    for (const bad of [{ ttlMinutes: 1, maxUses: 1 }, { ttlMinutes: 60, maxUses: 0 }, { ttlMinutes: 60, maxUses: 101 }, { ttlMinutes: 99999999, maxUses: 1 }, { ttlMinutes: 'x', maxUses: 1 }]) {
      assert.equal((await call('PUT', '/api/admin/invite/settings', { cookie: admin, json: bad })).status, 422, JSON.stringify(bad));
      assert.equal((await call('POST', '/api/admin/invite/rotate', { cookie: admin, json: bad })).status, 422, JSON.stringify(bad));
    }
    assert.equal((await call('PUT', '/api/admin/invite/settings', { cookie: student, json: { ttlMinutes: 60, maxUses: 1 } })).status, 403, 'réservé aux administrateurs');
    assert.equal((await call('POST', '/api/admin/invite/rotate', { cookie: student, json: {} })).status, 403);
    assert.equal((await call('PUT', '/api/admin/invite/settings', { json: { ttlMinutes: 60, maxUses: 1 } })).status, 401);
  });

  it('un code expiré ne marche plus, même avec des places libres', async () => {
    await call('POST', '/api/admin/invite/rotate', { cookie: admin, json: { ttlMinutes: 60, maxUses: 5 } });
    const code = (await call('GET', '/api/admin/invite', { cookie: admin })).json.invite.code;
    run('UPDATE invite_codes SET expires_at = ? WHERE code = ?', Date.now() - 1000, code.replace('-', ''));
    assert.equal((await register('trop-tard', code)).status, 403);
    const fresh = (await call('GET', '/api/admin/invite', { cookie: admin })).json.invite;
    assert.notEqual(fresh.code, code, 'un nouveau code prend la place');
    assert.equal(fresh.maxUses, 5);
  });
});
