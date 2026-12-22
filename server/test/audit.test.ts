/**
 * Audit de sécurité rejouable : chaque route est protégée, les données d'un étudiant restent à lui, le cookie de session
 * est durci, les en-têtes sont posés, les entrées hostiles échouent proprement.
 * Si une route est ajoutée sans protection, ce fichier échoue : c'est voulu.
 */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';
process.env.SECURE_COOKIES = 'true'; // comme en production : cookie « __Host-rv_session », Secure
process.env.TRUST_PROXY = 'true';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const { one, run } = await import('../src/db.ts');
const app = buildApp();

let n = 0;
interface Resp { status: number; json: any; cookie: string | null; setCookie: string | null; headers: Headers }
async function call(method: string, path: string, opts: { json?: unknown; cookie?: string | null; origin?: string | null; raw?: string; contentType?: string } = {}): Promise<Resp> {
  const headers: Record<string, string> = { host: 'localhost', 'x-forwarded-for': `10.4.${Math.floor(++n / 250)}.${n % 250}` };
  if (opts.origin !== null) headers.origin = opts.origin ?? 'http://localhost';
  if (opts.json !== undefined || opts.raw !== undefined) headers['content-type'] = opts.contentType ?? 'application/json';
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.request(path, { method, headers, body: opts.raw ?? (opts.json === undefined ? undefined : JSON.stringify(opts.json)) });
  const set = res.headers.getSetCookie().find((c) => c.includes('rv_session='));
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* page HTML */ }
  return { status: res.status, json, cookie: set ? set.split(';')[0]! : null, setCookie: set ?? null, headers: res.headers };
}

const PW = 'correct-horse-staple';
let admin = '';
let alice = '';
let bob = '';

describe('mise en place', () => {
  it('crée un administrateur et deux étudiants', async () => {
    const a = await call('POST', '/api/auth/register', { json: { username: 'chefaudit', password: PW, inviteCode: 'sesame' } });
    assert.equal(a.status, 201);
    admin = a.cookie!;
    await call('POST', '/api/admin/invite/rotate', { cookie: admin, json: { ttlMinutes: 60, maxUses: 5 } });
    const code = (await call('GET', '/api/admin/invite', { cookie: admin })).json.invite.code;
    alice = (await call('POST', '/api/auth/register', { json: { username: 'alicea', password: PW, inviteCode: code } })).cookie!;
    bob = (await call('POST', '/api/auth/register', { json: { username: 'bobbyb', password: PW, inviteCode: code } })).cookie!;
    assert.ok(alice && bob);
  });
});

describe('cookie de session', () => {
  it('est HttpOnly, Secure, SameSite=Lax, limité au site (préfixe __Host-)', async () => {
    const r = await call('POST', '/api/auth/login', { json: { username: 'alicea', password: PW } });
    const c = r.setCookie!;
    assert.match(c, /^__Host-rv_session=/);
    assert.match(c, /HttpOnly/i);
    assert.match(c, /Secure/i);
    assert.match(c, /SameSite=Lax/i);
    assert.match(c, /Path=\//i);
    assert.doesNotMatch(c, /Domain=/i, '« __Host- » interdit l’attribut Domain');
  });

  it('est opaque : aléatoire, long, et seule son empreinte est stockée', async () => {
    const token = alice.split('=')[1]!;
    assert.ok(token.length >= 40, 'au moins ~256 bits');
    assert.equal(one('SELECT 1 FROM sessions WHERE id = ?', token), undefined, 'le jeton brut n’est jamais en base');
  });

  it('un jeton inventé ou modifié ne donne aucun accès', async () => {
    assert.equal((await call('GET', '/api/auth/me', { cookie: '__Host-rv_session=n-importe-quoi' })).status, 401);
    assert.equal((await call('GET', '/api/auth/me', { cookie: alice + 'x' })).status, 401);
    assert.equal((await call('GET', '/api/auth/me', { cookie: '__Host-rv_session=' })).status, 401);
  });

  it('la déconnexion détruit la session côté serveur', async () => {
    const s = (await call('POST', '/api/auth/login', { json: { username: 'alicea', password: PW } })).cookie!;
    assert.equal((await call('GET', '/api/auth/me', { cookie: s })).status, 200);
    await call('POST', '/api/auth/logout', { cookie: s });
    assert.equal((await call('GET', '/api/auth/me', { cookie: s })).status, 401, 'le même jeton ne marche plus');
  });
});

describe('toutes les routes sont protégées', () => {
  const PUBLIC = new Set(['GET /api/health', 'GET /api/auth/config', 'POST /api/auth/register', 'POST /api/auth/login', 'POST /api/auth/recover', 'POST /api/auth/logout']);
  const routes = (): { method: string; path: string }[] => {
    const seen = new Set<string>();
    return (app.routes as { method: string; path: string }[])
      .filter((r) => r.path.startsWith('/api') && r.method !== 'ALL')
      .filter((r) => !seen.has(r.method + r.path) && seen.add(r.method + r.path));
  };
  const concrete = (p: string): string => p.replace(/:([a-zA-Z]+)\{[^}]*\}/g, '1').replace(/:([a-zA-Z]+)/g, '1').replace(/\*/g, 'x');

  it('sans session, seules les routes d’accès sont ouvertes', async () => {
    const open: string[] = [];
    for (const r of routes()) {
      const res = await call(r.method, concrete(r.path), { json: r.method === 'GET' ? undefined : {} });
      if (res.status !== 401) open.push(`${r.method} ${r.path} → ${res.status}`);
    }
    // Les routes publiques répondent autre chose que 401 (400, 422…) : on vérifie que ce sont exactement celles-là.
    assert.deepEqual(open.map((x) => x.split(' → ')[0]).sort(), [...PUBLIC].sort());
    assert.ok(routes().length > 60, 'le balayage couvre toute l’API');
  });

  it('un étudiant ne peut appeler aucune route d’administration', async () => {
    const adminRoutes = routes().filter((r) => r.path.includes('/admin'));
    assert.ok(adminRoutes.length >= 10);
    for (const r of adminRoutes) {
      const res = await call(r.method, concrete(r.path), { cookie: bob, json: r.method === 'GET' ? undefined : {} });
      assert.equal(res.status, 403, `${r.method} ${r.path}`);
    }
  });
});

describe('les données d’un étudiant restent à lui', () => {
  it('créneaux du planning : ni lecture, ni modification, ni suppression par un autre', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const created = await call('POST', '/api/planning/slots', { cookie: alice, json: { subjectId: 'demo', day, startMin: 600, minutes: 60, note: 'privé' } });
    assert.equal(created.status, 201);
    const id = created.json.slot.id;
    assert.equal((await call('PATCH', `/api/planning/slots/${id}`, { cookie: bob, json: { minutes: 30 } })).status, 404);
    assert.equal((await call('POST', `/api/planning/slots/${id}/delete`, { cookie: bob, json: {} })).status, 404);
    const week = await call('GET', '/api/planning', { cookie: bob });
    assert.ok(!JSON.stringify(week.json).includes('privé'), 'le planning de Bob ne montre pas le créneau d’Alice');
    assert.equal(one<{ minutes: number }>('SELECT minutes FROM study_slots WHERE id = ?', id)!.minutes, 60);
  });

  it('DS blancs et copies d’examen : on ne corrige que les siens', async () => {
    const start = await call('POST', '/api/mock/start', { cookie: alice, json: { subjectId: 'demo' } });
    if (start.status === 201) {
      assert.equal((await call('POST', `/api/mock/${start.json.id}/finish`, { cookie: bob, json: { answers: {} } })).status, 404);
    }
    run("INSERT INTO paper_attempts (user_id, paper_id, subject_id, started_at, limit_min) VALUES ((SELECT id FROM users WHERE username = 'alicea'), 'demo.mock', 'demo', ?, 60)", Date.now());
    const aid = one<{ id: number }>('SELECT MAX(id) AS id FROM paper_attempts')!.id;
    assert.equal((await call('POST', `/api/papers/attempts/${aid}/finish`, { cookie: bob, json: { scores: {} } })).status, 404);
    assert.equal(one<{ finished_at: number | null }>('SELECT finished_at FROM paper_attempts WHERE id = ?', aid)!.finished_at, null);
  });

  it('abonnements et fil de notifications : chacun les siens', async () => {
    const endpoint = 'https://web.push.apple.com/audit-alice';
    const keys = { p256dh: 'BPd5KrAZ2lj0yq1sB2sP9bYq9G0KXvZ8dUq4o2m1m6e3VxjD5n3r9hKq0uYwQfWbP7S6pA2nLw3tH8sZ1xCeVuA', auth: 'abcdefghijklmnop' };
    assert.equal((await call('POST', '/api/push/subscribe', { cookie: alice, json: { endpoint, keys } })).status, 201);
    await call('POST', '/api/push/unsubscribe', { cookie: bob, json: { endpoint } });
    assert.ok(one('SELECT 1 FROM push_subscriptions WHERE endpoint = ?', endpoint), 'Bob ne peut pas désabonner l’appareil d’Alice');
    const bobFeed = await call('GET', '/api/notifications', { cookie: bob });
    assert.equal(bobFeed.json.devices.length, 0);
  });

  it('suppression de compte : mot de passe exigé, et seulement le sien', async () => {
    assert.equal((await call('POST', '/api/auth/me/delete', { cookie: bob, json: { password: 'pas-le-bon-mot-de-passe' } })).status, 401);
    assert.ok(one("SELECT 1 FROM users WHERE username = 'bobbyb'"));
  });
});

describe('protection contre les requêtes forgées et les entrées hostiles', () => {
  it('refuse une requête qui modifie l’état venant d’un autre site (CSRF)', async () => {
    for (const origin of ['https://evil.example', 'http://localhost.evil.example', 'null']) {
      const r = await call('POST', '/api/auth/me/password', { cookie: alice, origin, json: { current: PW, next: 'un-autre-mot-de-passe-1' } });
      assert.equal(r.status, 403, origin);
    }
  });

  it('exige du JSON : un formulaire classique ou du texte est refusé', async () => {
    assert.equal((await call('POST', '/api/auth/login', { raw: 'username=a&password=b', contentType: 'application/x-www-form-urlencoded' })).status, 400);
    assert.equal((await call('POST', '/api/auth/login', { raw: 'x', contentType: 'text/plain' })).status, 400);
  });

  it('refuse un corps trop gros et un JSON cassé, sans erreur 500', async () => {
    assert.equal((await call('POST', '/api/auth/login', { raw: JSON.stringify({ username: 'a'.repeat(70_000), password: 'x' }) })).status, 413);
    assert.equal((await call('POST', '/api/auth/login', { raw: '{"username": ' })).status, 400);
  });

  it('les tentatives d’injection SQL ou de script échouent proprement', async () => {
    for (const evil of ["' OR 1=1 --", "admin'--", '"; DROP TABLE users; --', '<script>alert(1)</script>', '../../etc/passwd', '\u0000']) {
      const login = await call('POST', '/api/auth/login', { json: { username: evil, password: evil } });
      assert.ok([400, 401, 422, 429].includes(login.status), `${evil} → ${login.status}`);
      const reg = await call('POST', '/api/auth/register', { json: { username: evil, password: PW, inviteCode: 'sesame' } });
      assert.ok([403, 422].includes(reg.status), `${evil} → ${reg.status}`);
    }
    assert.ok(one('SELECT 1 FROM users LIMIT 1'), 'la table des comptes est intacte');
    assert.equal((await call('GET', '/api/search?q=' + encodeURIComponent("' OR 1=1 --"), { cookie: alice })).status < 500, true);
  });

  it('refuse l’accès à un fichier hors du dossier des supports', async () => {
    for (const p of ['/api/sources/demo/../../.env', '/api/sources/demo/..%2F..%2Fpackage.json', '/api/sources/demo/%2e%2e/%2e%2e/.env', '/api/sources/inconnue/x.pdf']) {
      const r = await call('GET', p, { cookie: alice });
      assert.ok([400, 403, 404].includes(r.status), `${p} → ${r.status}`);
    }
  });

  it('un code d’invitation ne se devine pas : les essais sont limités par adresse', async () => {
    const ip = '10.77.7.7';
    let last = 0;
    for (let i = 0; i < 14; i++) {
      const res = await app.request('/api/auth/register', { method: 'POST', headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ username: `devine${i}`, password: PW, inviteCode: `ZZZZ-${1000 + i}` }) });
      last = res.status;
    }
    assert.equal(last, 429);
  });

  it('les mots de passe ne sortent jamais d’une réponse', async () => {
    const me = await call('GET', '/api/auth/me', { cookie: alice });
    const users = await call('GET', '/api/admin/users', { cookie: admin });
    for (const body of [JSON.stringify(me.json), JSON.stringify(users.json)]) {
      assert.doesNotMatch(body, /scrypt\$|password_hash|recovery_hash|passwordHash/i);
    }
  });
});

describe('en-têtes de sécurité et informations sensibles', () => {
  it('pose une politique de contenu stricte, sans script en ligne ni plugin', async () => {
    const r = await call('GET', '/api/health', { origin: null });
    const csp = r.headers.get('content-security-policy')!;
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'( 'wasm-unsafe-eval')?(;|$)/, 'aucun script externe ni en ligne');
    const connect = /connect-src ([^;]*)/.exec(csp)?.[1]?.split(' ');
    assert.deepEqual(
      connect,
      ["'self'", 'https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co', 'https://*.ts.net', 'https://*.trycloudflare.com', 'http://127.0.0.1:*', 'http://localhost:*'],
      'seuls le modèle (Hugging Face) et « Mon ordinateur » (Tailscale, Cloudflare Tunnel, le pont local) sortent du site'
    );
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'self'/);
    assert.match(csp, /base-uri 'self'/);
    assert.match(r.headers.get('strict-transport-security') ?? '', /max-age=31536000/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(r.headers.get('referrer-policy'), 'same-origin');
    assert.equal(r.headers.get('cache-control'), 'no-store', 'jamais de cache sur l’API');
  });

  it('ne dévoile pas le chemin du serveur aux étudiants (seulement à l’administrateur)', async () => {
    const forStudent = JSON.stringify((await call('GET', '/api/ai/config', { cookie: alice })).json);
    const forAdmin = JSON.stringify((await call('GET', '/api/ai/config', { cookie: admin })).json);
    assert.doesNotMatch(forStudent, /Projets|Users|[A-Z]:\\\\|\/home\//i);
    assert.match(forAdmin, /mcp\.ts/);
    const status = (await call('GET', '/api/ai/status', { cookie: alice })).json;
    assert.equal(status.contentDir, undefined);
  });

  it('une erreur interne ne montre ni pile d’appels ni chemin', async () => {
    const r = await call('GET', '/api/route-inexistante', { cookie: alice });
    assert.equal(r.status, 404);
    assert.deepEqual(Object.keys(r.json).sort(), ['error', 'message']);
  });
});
