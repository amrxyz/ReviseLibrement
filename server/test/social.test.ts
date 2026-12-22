process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.SESSION_DAYS = '30';
/* Accès réservé : l'inscription libre est fermée, l'administrateur ouvre les comptes. */
process.env.SIGNUP = 'closed';
delete process.env.INVITE_CODE;

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const app = buildApp();

interface Resp { status: number; json: any; cookie: string | null }

async function call(method: string, path: string, opts: { json?: unknown; cookie?: string | null } = {}): Promise<Resp> {
  const headers: Record<string, string> = { host: 'localhost', origin: 'http://localhost' };
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.request(path, { method, headers, body: opts.json === undefined ? undefined : JSON.stringify(opts.json) });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('rv_session='));
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, cookie: set ? set.split(';')[0]! : null };
}

const PW = 'correct-horse-staple';
let root = '';
let alice = '';
let aliceId = 0;
let bobId = 0;
let aliceTemp = '';

describe('accès réservé', () => {
  it('laisse le tout premier compte s’administrer, puis ferme l’inscription', async () => {
    const a = await call('POST', '/api/auth/register', { json: { username: 'root', password: PW, displayName: 'Root' } });
    assert.equal(a.status, 201);
    assert.equal(a.json.user.role, 'admin');
    root = a.cookie!;

    const b = await call('POST', '/api/auth/register', { json: { username: 'libre', password: PW, displayName: 'Libre' } });
    assert.equal(b.status, 403);
    assert.equal(b.json.error, 'signup_closed');
  });

  it('annonce le mode d’inscription à la page de connexion', async () => {
    const cfg = await call('GET', '/api/auth/config');
    assert.equal(cfg.json.signupMode, 'closed');
    assert.equal(cfg.json.inviteRequired, false);
    assert.equal(cfg.json.bootstrap, false, 'il existe déjà un compte : plus de premier compte à créer');
  });

  it('crée un compte et remet un mot de passe provisoire utilisable', async () => {
    const c = await call('POST', '/api/admin/users', { cookie: root, json: { username: 'Alice', displayName: 'Alice', role: 'student' } });
    assert.equal(c.status, 201);
    assert.equal(c.json.user.username, 'alice');
    assert.equal(c.json.user.role, 'student');
    assert.equal(c.json.generated, true);
    aliceId = c.json.user.id;
    aliceTemp = c.json.password;
    assert.ok(typeof aliceTemp === 'string' && aliceTemp.length >= 12, 'mot de passe provisoire assez long');

    const login = await call('POST', '/api/auth/login', { json: { username: 'alice', password: aliceTemp } });
    assert.equal(login.status, 200, 'Alice peut entrer avec le mot de passe fourni par l’administrateur');
    alice = login.cookie!;

    const bob = await call('POST', '/api/admin/users', { cookie: root, json: { username: 'bob', displayName: 'Bob' } });
    assert.equal(bob.status, 201);
    assert.equal(bob.json.user.role, 'student', 'rôle étudiant par défaut');
    bobId = bob.json.user.id;

    const dup = await call('POST', '/api/admin/users', { cookie: root, json: { username: 'bob', displayName: 'Bob 2' } });
    assert.equal(dup.status, 409);

    const list = await call('GET', '/api/admin/users', { cookie: root });
    assert.equal(list.json.users.length, 3);
    assert.equal(list.json.users.find((u: any) => u.username === 'root').isMe, true);
  });

  it('refuse à un étudiant la gestion des comptes', async () => {
    assert.equal((await call('GET', '/api/admin/users', { cookie: alice })).status, 403);
    assert.equal((await call('POST', '/api/admin/users', { cookie: alice, json: { username: 'xxx', displayName: 'X' } })).status, 403);
  });

  it('réinitialise un mot de passe et déconnecte les appareils du compte', async () => {
    const again = await call('POST', '/api/auth/login', { json: { username: 'bob', password: (await call('POST', `/api/admin/users/${bobId}/password`, { cookie: root })).json.password } });
    assert.equal(again.status, 200);
    const second = again.cookie!;
    const reset = await call('POST', `/api/admin/users/${bobId}/password`, { cookie: root });
    assert.equal(reset.status, 200);
    assert.equal((await call('GET', '/api/auth/me', { cookie: second })).status, 401, 'l’appareil de Bob est déconnecté');
    assert.equal((await call('POST', '/api/auth/login', { json: { username: 'bob', password: reset.json.password } })).status, 200);
  });

  it('protège le dernier administrateur et son propre compte', async () => {
    assert.equal((await call('PATCH', `/api/admin/users/${1}`, { cookie: root, json: { role: 'student' } })).status, 422);
    assert.equal((await call('POST', `/api/admin/users/${1}/delete`, { cookie: root })).status, 422);
    const rename = await call('PATCH', `/api/admin/users/${aliceId}`, { cookie: root, json: { displayName: 'Alice B.' } });
    assert.equal(rename.status, 200);
    assert.equal(rename.json.user.displayName, 'Alice B.');
  });

  it('supprime un compte et sa progression', async () => {
    assert.equal((await call('POST', `/api/admin/users/${bobId}/delete`, { cookie: root })).status, 200);
    const list = await call('GET', '/api/admin/users', { cookie: root });
    assert.equal(list.json.users.length, 2);
    assert.equal((await call('POST', '/api/auth/login', { json: { username: 'bob', password: 'peu-importe-mais-long' } })).status, 401);
  });
});

describe('classement', () => {
  before(() => assert.ok(root && alice));

  it('exige une connexion', async () => {
    assert.equal((await call('GET', '/api/leaderboard')).status, 401);
  });

  it('classe les participants selon le travail abattu, puis expose ton rang', async () => {
    // Des heures de révision cochées « faites » dans le planning (hier : le créneau est passé).
    const d = new Date(Date.now() - 86_400_000);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const slot = async (cookie: string, startMin: number, minutes: number) => {
      const r = await call('POST', '/api/planning/slots', { cookie, json: { subjectId: 'demo', day, startMin, minutes } });
      assert.equal(r.status, 201);
      assert.equal((await call('PATCH', `/api/planning/slots/${r.json.slot.id}`, { cookie, json: { done: true } })).status, 200);
    };
    await slot(alice, 600, 60);
    await slot(alice, 840, 60);
    await slot(root, 600, 60);

    const r = await call('GET', '/api/leaderboard?window=week', { cookie: alice });
    assert.equal(r.status, 200);
    assert.equal(r.json.participants, 2);
    assert.equal(r.json.optedOut, false);
    assert.equal(r.json.weights.sessionHour, 10, 'le barème voyage avec la réponse : l’écran ne peut pas diverger');
    assert.equal(r.json.rows[0].name, 'Alice B.');
    assert.equal(r.json.rows[0].rank, 1);
    assert.equal(r.json.rows[0].points.volume, 20, '2 heures faites × 10 points');
    assert.equal(r.json.rows[0].sessionMinutes, 120);
    assert.equal(r.json.me.rank, 1);
    assert.equal(r.json.me.isMe, true);
    assert.equal(r.json.rows[1].sessionMinutes, 60);

    const week = await call('GET', '/api/leaderboard?window=week', { cookie: root });
    assert.equal(week.json.rows[0].name, 'Alice B.');
    assert.equal(week.json.me.name, 'root');
    assert.equal(week.json.me.rank, 2);

    const all = await call('GET', '/api/leaderboard?window=all', { cookie: root });
    assert.equal(all.json.days, null);
    assert.equal(all.json.rows.length, 2);
  });

  it('se retire du classement, et n’y voit plus personne', async () => {
    assert.equal((await call('PUT', '/api/auth/me/leaderboard', { cookie: alice, json: { optOut: true } })).status, 200);
    const mine = await call('GET', '/api/leaderboard', { cookie: alice });
    assert.equal(mine.json.optedOut, true);
    assert.deepEqual(mine.json.rows, []);
    assert.equal(mine.json.me, null);

    const other = await call('GET', '/api/leaderboard', { cookie: root });
    assert.equal(other.json.participants, 1);
    assert.ok(!other.json.rows.some((x: any) => x.name === 'Alice B.'), 'Alice n’apparaît plus chez les autres');

    assert.equal((await call('PUT', '/api/auth/me/leaderboard', { cookie: alice, json: { optOut: false } })).status, 200);
    const back = await call('GET', '/api/leaderboard', { cookie: root });
    assert.equal(back.json.participants, 2);
  });

  it('l’administrateur retiré du classement le voit quand même, sans y figurer', async () => {
    assert.equal((await call('PUT', '/api/auth/me/leaderboard', { cookie: root, json: { optOut: true } })).status, 200);

    const admin = await call('GET', '/api/leaderboard', { cookie: root });
    assert.equal(admin.json.optedOut, true);
    assert.equal(admin.json.adminView, true);
    assert.equal(admin.json.participants, 1, 'seule Alice est classée');
    assert.equal(admin.json.rows[0].name, 'Alice B.');
    assert.equal(admin.json.me, null, 'l’administrateur n’a pas de rang');
    assert.ok(!admin.json.rows.some((x: any) => x.isMe));

    const student = await call('GET', '/api/leaderboard', { cookie: alice });
    assert.equal(student.json.adminView, false);
    assert.equal(student.json.participants, 1, 'Alice ne voit pas l’administrateur retiré');
    assert.ok(!student.json.rows.some((x: any) => x.name === 'root'));

    // Un étudiant retiré, lui, ne voit toujours rien.
    assert.equal((await call('PUT', '/api/auth/me/leaderboard', { cookie: alice, json: { optOut: true } })).status, 200);
    const hidden = await call('GET', '/api/leaderboard', { cookie: alice });
    assert.deepEqual(hidden.json.rows, []);
    assert.equal(hidden.json.adminView, false);

    assert.equal((await call('PUT', '/api/auth/me/leaderboard', { cookie: alice, json: { optOut: false } })).status, 200);
    assert.equal((await call('PUT', '/api/auth/me/leaderboard', { cookie: root, json: { optOut: false } })).status, 200);
    const back = await call('GET', '/api/leaderboard', { cookie: root });
    assert.equal(back.json.adminView, false);
    assert.equal(back.json.participants, 2);
  });

  it('montre le score depuis le début par défaut, même passée n’importe comment', async () => {
    const r = await call('GET', '/api/leaderboard?window=n-importe-quoi', { cookie: root });
    assert.equal(r.json.window, 'all');
    assert.equal(r.json.days, null);
  });
});
