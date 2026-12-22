/** Brancher une IA en ligne : serveur MCP en HTTP, OAuth 2.1 (PKCE), jetons personnels — et ce qu'ils ne doivent jamais permettre. */
process.env.DB_FILE = ':memory:';
process.env.CONTENT_DIR = 'server/test/fixtures/content';
process.env.INVITE_CODE = 'sesame';
process.env.SECURE_COOKIES = 'false';

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { before, describe, it } from 'node:test';

const { buildApp } = await import('../src/app.ts');
const { all } = await import('../src/db.ts');
const app = buildApp();

interface Resp { status: number; json: any; headers: Headers; text: string; cookie: string | null }

async function call(method: string, path: string, opts: { json?: unknown; form?: Record<string, string>; cookie?: string | null; bearer?: string; headers?: Record<string, string> } = {}): Promise<Resp> {
  const headers: Record<string, string> = { host: 'localhost', ...opts.headers };
  // Les routes /api sont protégées contre le CSRF : un navigateur envoie Origin sur les requêtes qui modifient l'état.
  if (path.startsWith('/api/') && method !== 'GET') headers.origin = headers.origin ?? 'http://localhost';
  let body: string | undefined;
  if (opts.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.json); }
  if (opts.form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(opts.form).toString(); }
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  const res = await app.request(path, { method, headers, body, redirect: 'manual' });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* page HTML ou corps vide */ }
  const set = res.headers.getSetCookie().find((c) => c.startsWith('rv_session='));
  return { status: res.status, json, headers: res.headers, text, cookie: set ? set.split(';')[0]! : null };
}

const rpc = (bearer: string, method: string, params?: unknown, id: number | null = 1) =>
  call('POST', '/mcp', { json: { jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params }, bearer, headers: { 'mcp-protocol-version': '2025-06-18' } });

const PW = 'correct-horse-staple';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const b64url = (b: Buffer) => b.toString('base64url');
const pkce = () => {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
};

let alice = '';
let bob = '';

async function registerClient(redirect = REDIRECT): Promise<string> {
  const r = await call('POST', '/oauth/register', { json: { client_name: 'Claude', redirect_uris: [redirect], token_endpoint_auth_method: 'none' } });
  assert.equal(r.status, 201, r.text);
  return r.json.client_id as string;
}

/** Joue l'autorisation en entier, comme le ferait une IA et son étudiant ; rend le code reçu et le défi PKCE. */
async function authorize(clientId: string, cookie: string, state = 'xyz') {
  const { verifier, challenge } = pkce();
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, state, code_challenge: challenge, code_challenge_method: 'S256' });
  const go = await call('GET', `/oauth/authorize?${q}`);
  assert.equal(go.status, 302);
  assert.match(go.headers.get('location') ?? '', /^\/autoriser\?/);
  const consent = { client_id: clientId, redirect_uri: REDIRECT, state, code_challenge: challenge, code_challenge_method: 'S256' };
  const info = await call('GET', `/api/mcp/consent?${new URLSearchParams(consent)}`, { cookie });
  assert.equal(info.status, 200, info.text);
  const done = await call('POST', '/api/mcp/consent', { json: { ...consent, decision: 'allow' }, cookie });
  assert.equal(done.status, 200, done.text);
  const back = new URL(done.json.redirectTo);
  assert.equal(`${back.origin}${back.pathname}`, REDIRECT);
  assert.equal(back.searchParams.get('state'), state);
  return { code: back.searchParams.get('code')!, verifier, challenge };
}

const exchange = (clientId: string, code: string, verifier: string, redirect = REDIRECT) =>
  call('POST', '/oauth/token', { form: { grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirect, code_verifier: verifier } });

describe('serveur MCP en ligne', () => {
  before(async () => {
    alice = (await call('POST', '/api/auth/register', { json: { username: 'alice', password: PW, displayName: 'Alice', inviteCode: 'sesame' } })).cookie!;
    assert.ok(alice);
    // Le premier compte est l'administrateur : il donne au second un code d'invitation à usage unique.
    const invite = (await call('GET', '/api/admin/invite', { cookie: alice })).json.invite.code as string;
    bob = (await call('POST', '/api/auth/register', { json: { username: 'bob', password: PW, displayName: 'Bob', inviteCode: invite } })).cookie!;
    assert.ok(bob);
  });

  it('annonce où et comment se connecter (métadonnées de la ressource et du serveur d’autorisation)', async () => {
    const prm = await call('GET', '/.well-known/oauth-protected-resource');
    assert.equal(prm.status, 200);
    assert.equal(prm.json.resource, 'http://localhost/mcp');
    assert.deepEqual(prm.json.authorization_servers, ['http://localhost']);
    const as = (await call('GET', '/.well-known/oauth-authorization-server')).json;
    assert.equal(as.token_endpoint, 'http://localhost/oauth/token');
    assert.equal(as.registration_endpoint, 'http://localhost/oauth/register');
    assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(as.token_endpoint_auth_methods_supported, ['none']);
    assert.equal(as.grant_types_supported.includes('implicit'), false);
  });

  it('refuse un appel sans jeton et dit où se connecter', async () => {
    const r = await call('POST', '/mcp', { json: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    assert.equal(r.status, 401);
    assert.match(r.headers.get('www-authenticate') ?? '', /resource_metadata="http:\/\/localhost\/\.well-known\/oauth-protected-resource"/);
    const bad = await rpc('rvmcp_at_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'tools/list');
    assert.equal(bad.status, 401);
    assert.match(bad.headers.get('www-authenticate') ?? '', /invalid_token/);
  });

  it('ne s’enregistre que pour des adresses de retour sûres et des clients publics', async () => {
    for (const bad of ['http://evil.example/cb', 'javascript:alert(1)', 'https://user:pw@claude.ai/cb', 'https://claude.ai/cb#frag', 'pas une adresse']) {
      const r = await call('POST', '/oauth/register', { json: { client_name: 'X', redirect_uris: [bad] } });
      assert.equal(r.status, 400, bad);
      assert.equal(r.json.error, 'invalid_redirect_uri');
    }
    assert.equal((await call('POST', '/oauth/register', { json: { client_name: 'X', redirect_uris: ['http://localhost:6274/cb'] } })).status, 201, 'boucle locale acceptée');
    const secret = await call('POST', '/oauth/register', { json: { client_name: 'X', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' } });
    assert.equal(secret.status, 400);
  });

  it('suit le parcours complet : autorisation, jeton, appels MCP, renouvellement', async () => {
    const clientId = await registerClient();
    const { code, verifier } = await authorize(clientId, alice);
    const tok = await exchange(clientId, code, verifier);
    assert.equal(tok.status, 200, tok.text);
    assert.equal(tok.json.token_type, 'Bearer');
    assert.equal(tok.json.expires_in, 3600);
    assert.equal(tok.headers.get('cache-control'), 'no-store');
    const access = tok.json.access_token as string;

    const init = await rpc(access, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.status, 200);
    assert.equal(init.json.result.serverInfo.name, 'reviselibre');
    assert.match(init.json.result.instructions, /liste_matieres/);

    const list = await rpc(access, 'tools/list');
    const names = list.json.result.tools.map((t: { name: string }) => t.name);
    for (const want of ['liste_matieres', 'chercher', 'lire_fiche', 'liste_annales', 'lire_annale', 'chercher_source', 'lire_source']) assert.ok(names.includes(want), `outil manquant : ${want}`);

    const call1 = await rpc(access, 'tools/call', { name: 'liste_matieres', arguments: {} });
    assert.equal(call1.status, 200);
    assert.match(call1.json.result.content[0].text, /identifiant/);
    const unknown = await rpc(access, 'tools/call', { name: 'effacer_tout', arguments: {} });
    assert.equal(unknown.json.result.isError, true);

    // Une notification n'attend aucune réponse.
    const note = await call('POST', '/mcp', { json: { jsonrpc: '2.0', method: 'notifications/initialized' }, bearer: access });
    assert.equal(note.status, 202);

    // Renouvellement : l'ancien jeton meurt, le nouveau marche.
    const next = await call('POST', '/oauth/token', { form: { grant_type: 'refresh_token', client_id: clientId, refresh_token: tok.json.refresh_token } });
    assert.equal(next.status, 200, next.text);
    assert.notEqual(next.json.refresh_token, tok.json.refresh_token);
    assert.equal((await rpc(next.json.access_token, 'ping')).status, 200);

    // Rejouer l'ancien jeton de renouvellement trahit un vol : toute l'autorisation est fermée.
    const replay = await call('POST', '/oauth/token', { form: { grant_type: 'refresh_token', client_id: clientId, refresh_token: tok.json.refresh_token } });
    assert.equal(replay.status, 400);
    assert.equal(replay.json.error, 'invalid_grant');
    assert.equal((await rpc(next.json.access_token, 'ping')).status, 401, 'le jeton issu du renouvellement est révoqué aussi');
  });

  it('refuse un échange sans PKCE valide, ou pour une autre application ou adresse', async () => {
    const clientId = await registerClient();
    const a = await authorize(clientId, alice);
    assert.equal((await exchange(clientId, a.code, pkce().verifier)).json.error, 'invalid_grant', 'mauvais code_verifier');
    const b = await authorize(clientId, alice);
    assert.equal((await exchange(clientId, b.code, b.verifier, 'https://claude.ai/autre')).json.error, 'invalid_grant', 'autre adresse de retour');
    const other = await registerClient();
    const c = await authorize(clientId, alice);
    assert.equal((await exchange(other, c.code, c.verifier)).json.error, 'invalid_grant', 'code d’une autre application');
    const d = await authorize(clientId, alice);
    const missing = await call('POST', '/oauth/token', { form: { grant_type: 'authorization_code', client_id: clientId, code: d.code, redirect_uri: REDIRECT } });
    assert.equal(missing.status, 400, 'sans code_verifier');
  });

  it('un code rejoué ferme l’autorisation qu’il avait ouverte', async () => {
    const clientId = await registerClient();
    const { code, verifier } = await authorize(clientId, alice);
    const first = await exchange(clientId, code, verifier);
    assert.equal(first.status, 200);
    const again = await exchange(clientId, code, verifier);
    assert.equal(again.status, 400);
    assert.equal((await rpc(first.json.access_token, 'ping')).status, 401);
  });

  it('exige une session pour autoriser, et ne renvoie que vers une adresse enregistrée', async () => {
    const clientId = await registerClient();
    const { challenge } = pkce();
    const consent = { client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' };
    assert.equal((await call('GET', `/api/mcp/consent?${new URLSearchParams(consent)}`)).status, 401);
    assert.equal((await call('POST', '/api/mcp/consent', { json: { ...consent, decision: 'allow' } })).status, 401);
    const evil = await call('POST', '/api/mcp/consent', { json: { ...consent, redirect_uri: 'https://evil.example/steal', decision: 'allow' }, cookie: alice });
    assert.equal(evil.status, 400);
    assert.equal(all('SELECT 1 FROM oauth_codes WHERE redirect_uri = ?', 'https://evil.example/steal').length, 0, 'aucun code émis pour cette adresse');
    const plain = await call('POST', '/api/mcp/consent', { json: { ...consent, code_challenge_method: 'plain', decision: 'allow' }, cookie: alice });
    assert.equal(plain.status, 400, 'PKCE « plain » refusé');
    const deny = await call('POST', '/api/mcp/consent', { json: { ...consent, state: 's1', decision: 'deny' }, cookie: alice });
    const url = new URL(deny.json.redirectTo);
    assert.equal(url.searchParams.get('error'), 'access_denied');
    assert.equal(url.searchParams.get('code'), null);
    // /oauth/authorize ne redirige jamais vers une adresse inconnue : page d'erreur.
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: 'https://evil.example/steal', code_challenge: challenge, code_challenge_method: 'S256' });
    const bad = await call('GET', `/oauth/authorize?${q}`);
    assert.equal(bad.status, 400);
    assert.equal(bad.headers.get('location'), null);
  });

  it('crée des jetons personnels, les liste sans jamais les redonner, et les révoque', async () => {
    const made = await call('POST', '/api/mcp/tokens', { json: { name: 'Gemini CLI', days: 30 }, cookie: alice });
    assert.equal(made.status, 201, made.text);
    const token = made.json.token as string;
    assert.match(token, /^rvmcp_pat_/);
    assert.equal((await rpc(token, 'ping')).status, 200);

    const list = await call('GET', '/api/mcp/access', { cookie: alice });
    assert.equal(list.status, 200);
    assert.equal(list.json.url, 'http://localhost/mcp');
    assert.ok(list.json.tokens.some((t: { name: string }) => t.name === 'Gemini CLI'));
    assert.equal(list.text.includes(token), false, 'le jeton n’est montré qu’à sa création');
    assert.equal(all('SELECT id FROM mcp_tokens').some((r) => r.id === token), false, 'rien n’est stocké en clair');

    // Un autre étudiant ne peut ni voir ni retirer le jeton d'Alice.
    assert.equal((await call('DELETE', `/api/mcp/tokens/${made.json.id}`, { cookie: bob })).status, 404);
    assert.equal((await rpc(token, 'ping')).status, 200);
    const bobs = await call('GET', '/api/mcp/access', { cookie: bob });
    assert.equal(bobs.json.tokens.length, 0);

    assert.equal((await call('DELETE', `/api/mcp/tokens/${made.json.id}`, { cookie: alice })).status, 200);
    assert.equal((await rpc(token, 'ping')).status, 401);
  });

  it('permet de retirer une application autorisée', async () => {
    const clientId = await registerClient();
    const { code, verifier } = await authorize(clientId, bob);
    const tok = await exchange(clientId, code, verifier);
    const access = tok.json.access_token as string;
    assert.equal((await rpc(access, 'ping')).status, 200);
    const list = await call('GET', '/api/mcp/access', { cookie: bob });
    assert.equal(list.json.grants.length, 1);
    assert.equal(list.json.grants[0].name, 'Claude');
    assert.equal((await call('DELETE', `/api/mcp/grants/${list.json.grants[0].id}`, { cookie: alice })).status, 404, 'pas celle d’un autre');
    assert.equal((await call('DELETE', `/api/mcp/grants/${list.json.grants[0].id}`, { cookie: bob })).status, 200);
    assert.equal((await rpc(access, 'ping')).status, 401);
    const refresh = await call('POST', '/oauth/token', { form: { grant_type: 'refresh_token', client_id: clientId, refresh_token: tok.json.refresh_token } });
    assert.equal(refresh.status, 400);
  });

  it('ne laisse entrer que des origines connues, et ne répond qu’en POST', async () => {
    const t = (await call('POST', '/api/mcp/tokens', { json: { name: 'Origines', days: 1 }, cookie: alice })).json.token as string;
    assert.equal((await call('POST', '/mcp', { json: { jsonrpc: '2.0', id: 1, method: 'ping' }, bearer: t, headers: { origin: 'https://evil.example' } })).status, 403);
    const ok = await call('POST', '/mcp', { json: { jsonrpc: '2.0', id: 1, method: 'ping' }, bearer: t, headers: { origin: 'https://claude.ai' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://claude.ai');
    assert.equal((await call('GET', '/mcp', { bearer: t })).status, 405);
    assert.equal((await call('OPTIONS', '/mcp', { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await call('OPTIONS', '/mcp', { headers: { origin: 'https://chatgpt.com' } })).status, 204);
  });

  it('refuse les corps invalides ou trop gros sans planter', async () => {
    const t = (await call('POST', '/api/mcp/tokens', { json: { name: 'Corps', days: 1 }, cookie: alice })).json.token as string;
    const junk = await app.request('/mcp', { method: 'POST', headers: { host: 'localhost', authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: '{pas du json' });
    assert.equal(junk.status, 400);
    const huge = await app.request('/mcp', { method: 'POST', headers: { host: 'localhost', authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { x: 'a'.repeat(300_000) } }) });
    assert.equal(huge.status, 413);
    const wrong = await app.request('/mcp', { method: 'POST', headers: { host: 'localhost', authorization: `Bearer ${t}`, 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(wrong.status, 415);
    const batch = await call('POST', '/mcp', { json: [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'inconnue' }], bearer: t });
    assert.equal(batch.status, 200);
    assert.equal(batch.json.length, 2);
    assert.equal(batch.json[1].error.code, -32601);
  });

  it('limite les jetons personnels et la création d’applications', async () => {
    const { json } = await call('POST', '/api/mcp/tokens', { json: { name: 'Trop', days: 400 }, cookie: bob });
    assert.equal(json.error, 'invalid', 'durée maximale : 365 jours');
    let last = 201;
    for (let i = 0; i < 12 && last === 201; i++) last = (await call('POST', '/api/mcp/tokens', { json: { name: `Jeton ${i}`, days: 1 }, cookie: bob })).status;
    assert.notEqual(last, 201, 'une limite doit finir par répondre non');
    let reg = 201;
    for (let i = 0; i < 20 && reg === 201; i++) reg = (await call('POST', '/oauth/register', { json: { client_name: `Bot ${i}`, redirect_uris: [REDIRECT] } })).status;
    assert.equal(reg, 429, 'l’enregistrement d’applications est limité par adresse');
  });
});
