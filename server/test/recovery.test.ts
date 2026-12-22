/** Comptes à pseudo : inscription sans e-mail, code de récupération, mot de passe oublié, changement de mot de passe. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';
process.env.SECURE_COOKIES = 'false';
process.env.TRUST_PROXY = 'true';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateRecoveryCode, normalizeRecoveryCode, hashRecoveryCode, recoveryCodeMatches } from '../src/auth/recovery.ts';

const { buildApp } = await import('../src/app.ts');
const { one } = await import('../src/db.ts');
const app = buildApp();

interface Resp { status: number; json: any; cookie: string | null }
let n = 0;
async function call(method: string, path: string, opts: { json?: unknown; cookie?: string | null; ip?: string } = {}): Promise<Resp> {
  const headers: Record<string, string> = { host: 'localhost', origin: 'http://localhost', 'x-forwarded-for': opts.ip ?? `10.7.0.${++n}` };
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.request(path, { method, headers, body: opts.json === undefined ? undefined : JSON.stringify(opts.json) });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('rv_session='));
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, cookie: set ? set.split(';')[0]! : null };
}

const PW = 'correct-horse-staple';
const NEW_PW = 'une-autre-phrase-de-passe';

describe('code de récupération', () => {
  it('a le bon format et ne dépend pas de la casse ni des tirets', () => {
    const code = generateRecoveryCode();
    assert.match(code, /^([A-HJ-NP-Z2-9]{4}-){4}[A-HJ-NP-Z2-9]{4}$/);
    assert.notEqual(code, generateRecoveryCode(), 'deux codes ne sont jamais identiques');
    assert.equal(normalizeRecoveryCode(code.toLowerCase().replaceAll('-', ' ')), normalizeRecoveryCode(code));
    assert.ok(recoveryCodeMatches(code.toLowerCase(), hashRecoveryCode(code)));
    assert.equal(recoveryCodeMatches('ABCD', hashRecoveryCode(code)), false);
    assert.equal(recoveryCodeMatches(code, null), false);
  });
});

describe('comptes à pseudo', () => {
  let admin = '';
  let code = '';

  it('inscrit avec un pseudo seul, sans e-mail, et remet le code de récupération une fois', async () => {
    const r = await call('POST', '/api/auth/register', { json: { username: 'Capucine_42', password: PW, inviteCode: 'sesame' } });
    assert.equal(r.status, 201);
    assert.equal(r.json.user.username, 'capucine_42');
    assert.equal(r.json.user.displayName, 'Capucine_42', 'le pseudo garde sa casse à l’affichage');
    assert.match(r.json.recoveryCode, /^([A-Z0-9]{4}-){4}[A-Z0-9]{4}$/);
    admin = r.cookie!;
    code = r.json.recoveryCode;
    const stored = one<{ recovery_hash: string }>("SELECT recovery_hash FROM users WHERE username = 'capucine_42'")!;
    assert.notEqual(stored.recovery_hash, code, 'seule l’empreinte du code est conservée');
    assert.equal((await call('GET', '/api/auth/me', { cookie: admin })).json.user.hasRecoveryCode, true);
  });

  it('un nouveau compte est en thème clair par défaut', async () => {
    const me = await call('GET', '/api/auth/me', { cookie: admin });
    assert.equal(me.json.settings.theme, 'light');
  });

  it('refuse un pseudo mal formé ou déjà pris', async () => {
    const code = (await call('GET', '/api/admin/invite', { cookie: admin })).json.invite.code;
    for (const username of ['ab', 'a'.repeat(25), 'mon pseudo', 'moi@exemple.fr', '-debut']) {
      const r = await call('POST', '/api/auth/register', { json: { username, password: PW, inviteCode: code } });
      assert.equal(r.status, 422, username);
    }
    const dup = await call('POST', '/api/auth/register', { json: { username: 'CAPUCINE_42', password: PW, inviteCode: code } });
    assert.equal(dup.status, 409, 'le pseudo est unique sans tenir compte de la casse');
    assert.equal(dup.json.error, 'username_taken');
  });

  it('refuse un mot de passe qui contient le pseudo', async () => {
    const code = (await call('GET', '/api/admin/invite', { cookie: admin })).json.invite.code;
    const r = await call('POST', '/api/auth/register', { json: { username: 'marguerite', password: 'ma-marguerite-2026', inviteCode: code } });
    assert.equal(r.status, 422);
  });

  it('se connecte avec le pseudo, quelle que soit la casse', async () => {
    assert.equal((await call('POST', '/api/auth/login', { json: { username: 'CAPUCINE_42', password: PW } })).status, 200);
    assert.equal((await call('POST', '/api/auth/login', { json: { username: 'capucine_42', password: 'faux-mot-de-passe' } })).status, 401);
  });

  it('change le mot de passe dans les paramètres : l’ancien ne marche plus', async () => {
    const wrong = await call('POST', '/api/auth/me/password', { cookie: admin, json: { current: 'pas-le-bon-mot-de-passe', next: NEW_PW } });
    assert.equal(wrong.status, 401);
    const weak = await call('POST', '/api/auth/me/password', { cookie: admin, json: { current: PW, next: 'court' } });
    assert.equal(weak.status, 422);
    const ok = await call('POST', '/api/auth/me/password', { cookie: admin, json: { current: PW, next: NEW_PW } });
    assert.equal(ok.status, 200);
    assert.equal((await call('POST', '/api/auth/login', { json: { username: 'capucine_42', password: PW } })).status, 401);
    assert.equal((await call('POST', '/api/auth/login', { json: { username: 'capucine_42', password: NEW_PW } })).status, 200);
  });

  it('mot de passe oublié : pseudo + code → nouveau mot de passe, nouveau code, anciennes sessions coupées', async () => {
    const bad = await call('POST', '/api/auth/recover', { json: { username: 'capucine_42', recoveryCode: 'AAAA-BBBB-CCCC-DDDD-EEEE', password: 'encore-un-mot-de-passe' } });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.error, 'bad_recovery');
    const unknown = await call('POST', '/api/auth/recover', { json: { username: 'personne', recoveryCode: code, password: 'encore-un-mot-de-passe' } });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.json.message, bad.json.message, 'même message : on ne révèle pas si le pseudo existe');

    const weak = await call('POST', '/api/auth/recover', { json: { username: 'capucine_42', recoveryCode: code, password: 'court' } });
    assert.equal(weak.status, 422);

    const r = await call('POST', '/api/auth/recover', { json: { username: 'Capucine_42', recoveryCode: code.toLowerCase().replaceAll('-', ' '), password: 'encore-un-mot-de-passe' } });
    assert.equal(r.status, 200);
    assert.ok(r.cookie, 'le compte est rouvert directement');
    assert.notEqual(r.json.recoveryCode, code, 'un nouveau code remplace l’ancien');
    assert.equal((await call('GET', '/api/auth/me', { cookie: admin })).status, 401, 'l’ancienne session est coupée');
    assert.equal((await call('POST', '/api/auth/login', { json: { username: 'capucine_42', password: 'encore-un-mot-de-passe' } })).status, 200);
    assert.equal((await call('POST', '/api/auth/login', { json: { username: 'capucine_42', password: NEW_PW } })).status, 401);

    const reuse = await call('POST', '/api/auth/recover', { json: { username: 'capucine_42', recoveryCode: code, password: 'un-troisieme-mot-de-passe' } });
    assert.equal(reuse.status, 401, 'un code déjà utilisé ne sert plus');
    admin = r.cookie!;
    code = r.json.recoveryCode;
  });

  it('régénère le code dans les paramètres (mot de passe demandé) et invalide l’ancien', async () => {
    assert.equal((await call('POST', '/api/auth/me/recovery-code', { cookie: admin, json: { password: 'faux-mot-de-passe' } })).status, 401);
    const r = await call('POST', '/api/auth/me/recovery-code', { cookie: admin, json: { password: 'encore-un-mot-de-passe' } });
    assert.equal(r.status, 200);
    assert.notEqual(r.json.recoveryCode, code);
    const old = await call('POST', '/api/auth/recover', { json: { username: 'capucine_42', recoveryCode: code, password: 'quatrieme-mot-de-passe' } });
    assert.equal(old.status, 401);
    const fresh = await call('POST', '/api/auth/recover', { json: { username: 'capucine_42', recoveryCode: r.json.recoveryCode, password: 'quatrieme-mot-de-passe' } });
    assert.equal(fresh.status, 200);
  });

  it('bloque les essais répétés de codes', async () => {
    const ip = '10.9.9.9';
    let last = 0;
    for (let i = 0; i < 7; i++) {
      last = (await call('POST', '/api/auth/recover', { ip, json: { username: 'capucine_42', recoveryCode: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ', password: 'cinquieme-mot-de-passe' } })).status;
    }
    assert.equal(last, 429);
  });

  it('un ancien compte (identifiant e-mail, sans code) peut s’en faire créer un', async () => {
    const { run } = await import('../src/db.ts');
    const { hashPassword } = await import('../src/auth/password.ts');
    run('INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?,?,?,?)', 'vieux@exemple.fr', 'Vieux', await hashPassword(PW), Date.now());
    const login = await call('POST', '/api/auth/login', { json: { username: 'Vieux@Exemple.fr', password: PW } });
    assert.equal(login.status, 200, 'l’ancien identifiant e-mail marche toujours');
    const me = await call('GET', '/api/auth/me', { cookie: login.cookie });
    assert.equal(me.json.user.hasRecoveryCode, false);
    const gen = await call('POST', '/api/auth/me/recovery-code', { cookie: login.cookie, json: { password: PW } });
    assert.equal(gen.status, 200);
    assert.equal((await call('GET', '/api/auth/me', { cookie: login.cookie })).json.user.hasRecoveryCode, true);
  });
});
