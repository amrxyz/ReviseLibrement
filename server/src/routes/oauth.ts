/**
 * L'accès des IA au site, en ligne : serveur MCP (`POST /mcp`) et OAuth 2.1 qui lui sert de porte.
 *
 *   l'IA  ──► POST /mcp                    401 + « resource_metadata » : où apprendre à se connecter
 *         ──► GET  /.well-known/…          métadonnées : où sont /oauth/register, /oauth/authorize, /oauth/token
 *         ──► POST /oauth/register         l'application se déclare (client public, PKCE)
 *         ──► GET  /oauth/authorize        renvoie l'étudiant vers la page du site « /autoriser »
 *   l'étudiant : se connecte au site, lit ce qui est demandé, autorise (POST /api/mcp/consent, voir mcpAccess.ts)
 *         ──► POST /oauth/token            l'IA échange le code contre un jeton d'accès (1 h) et un jeton de renouvellement
 *         ──► POST /mcp  Authorization: Bearer …   les outils de lecture du contenu (src/ai/mcpCore.ts)
 *
 * Ces routes vivent à la racine du site (pas sous /api) : c'est là que les clients MCP les cherchent.
 * Aucun cookie n'est lu ici : un jeton ne donne que la lecture du contenu pédagogique, jamais le compte.
 */
import { Hono, type Context } from 'hono';
import { config } from '../config.ts';
import { clientIp, HttpError, readCapped } from '../http.ts';
import { RateLimiter } from '../auth/rateLimit.ts';
import { handleMessage, newState, type Msg } from '../ai/mcpCore.ts';
import { getClient, OAuthError, refreshTokens, exchangeCode, registerClient, revokeByToken, verifyBearer } from '../mcp/access.ts';

export const oauth = new Hono();

/** Adresse publique du site : PUBLIC_URL si elle est posée, sinon celle de la requête (le relais Cloudflare la conserve). */
export function siteOrigin(c: Context): string {
  if (config.publicUrl) return config.publicUrl;
  const u = new URL(c.req.url);
  if (config.trustProxy) {
    const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
    if (proto === 'https' || proto === 'http') u.protocol = `${proto}:`;
  }
  return u.origin;
}
export const mcpUrl = (c: Context): string => `${siteOrigin(c)}/mcp`;

const registerLimit = new RateLimiter(15, 60 * 60_000);
const tokenLimit = new RateLimiter(60, 10 * 60_000);
const mcpLimit = new RateLimiter(240, 60_000);
const MAX_RPC_BYTES = 256 * 1024;
const MAX_FORM_BYTES = 16 * 1024;

/** Les assistants web appellent depuis leur propre domaine ; on ne laisse entrer que des origines connues (protection contre le « DNS rebinding »). */
const AI_ORIGINS = ['https://claude.ai', 'https://claude.com', 'https://chatgpt.com', 'https://chat.openai.com', 'https://gemini.google.com', 'https://aistudio.google.com'];
function originAllowed(c: Context, origin: string): boolean {
  if (origin === siteOrigin(c) || AI_ORIGINS.includes(origin) || config.allowedOrigins.includes(origin)) return true;
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'); // outils de développement (MCP Inspector…)
  } catch {
    return false;
  }
}

/** En-têtes CORS des routes qui ne lisent aucun cookie : n'importe quelle page peut les appeler, elle n'y gagne rien sans jeton. */
function openCors(c: Context): void {
  c.header('Access-Control-Allow-Origin', '*');
  c.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, MCP-Protocol-Version');
  c.header('Access-Control-Max-Age', '600');
}

oauth.use('/.well-known/*', async (c, next) => {
  openCors(c);
  if (c.req.method === 'OPTIONS') return c.body(null, 204);
  await next();
});
oauth.use('/oauth/token', async (c, next) => { openCors(c); if (c.req.method === 'OPTIONS') return c.body(null, 204); await next(); });
oauth.use('/oauth/register', async (c, next) => { openCors(c); if (c.req.method === 'OPTIONS') return c.body(null, 204); await next(); });
oauth.use('/oauth/revoke', async (c, next) => { openCors(c); if (c.req.method === 'OPTIONS') return c.body(null, 204); await next(); });

const oauthJson = (c: Context, data: unknown, status: 200 | 201 | 400 | 401 | 403 | 429 = 200): Response => {
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
  return c.json(data as Record<string, unknown>, status);
};
const oauthFail = (c: Context, e: unknown): Response => {
  if (e instanceof OAuthError) return oauthJson(c, { error: e.error, error_description: e.message }, e.status);
  if (e instanceof HttpError) return oauthJson(c, { error: 'invalid_request', error_description: e.message }, 400);
  throw e;
};

/* ───────────── Métadonnées ───────────── */

const protectedResource = (c: Context): Response =>
  c.json({
    resource: mcpUrl(c),
    authorization_servers: [siteOrigin(c)],
    bearer_methods_supported: ['header'],
    scopes_supported: ['mcp:read'],
    resource_name: 'ReviseLibre — contenu des cours',
    resource_documentation: `${siteOrigin(c)}/ia`
  });
oauth.get('/.well-known/oauth-protected-resource', protectedResource);
oauth.get('/.well-known/oauth-protected-resource/mcp', protectedResource);

const authorizationServer = (c: Context): Response => {
  const o = siteOrigin(c);
  return c.json({
    issuer: o,
    authorization_endpoint: `${o}/oauth/authorize`,
    token_endpoint: `${o}/oauth/token`,
    registration_endpoint: `${o}/oauth/register`,
    revocation_endpoint: `${o}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['mcp:read'],
    service_documentation: `${o}/ia`
  });
};
oauth.get('/.well-known/oauth-authorization-server', authorizationServer);
oauth.get('/.well-known/oauth-authorization-server/mcp', authorizationServer);
oauth.get('/.well-known/openid-configuration', authorizationServer);

/* ───────────── Enregistrement, autorisation, jetons ───────────── */

oauth.post('/oauth/register', async (c) => {
  const ip = clientIp(c);
  const wait = registerLimit.retryAfter(ip);
  if (wait) return oauthJson(c, { error: 'temporarily_unavailable', error_description: `Trop d'enregistrements. Réessaie dans ${Math.ceil(wait / 60)} min.` }, 429);
  registerLimit.hit(ip);
  try {
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json')) throw new OAuthError('invalid_client_metadata', 'Corps JSON attendu.');
    let input: unknown;
    try {
      input = JSON.parse(await readCapped(c.req.raw.body, MAX_FORM_BYTES));
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new OAuthError('invalid_client_metadata', 'JSON invalide.');
    }
    return oauthJson(c, registerClient(input).metadata, 201);
  } catch (e) {
    return oauthFail(c, e);
  }
});

/** Page d'erreur sobre, sans redirection : on ne renvoie jamais l'étudiant vers une adresse qu'on n'a pas validée. */
const errorPage = (c: Context, message: string): Response =>
  c.html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Autorisation impossible</title><body style="font:16px system-ui;max-width:34rem;margin:15vh auto;padding:0 1rem"><h1>Autorisation impossible</h1><p>${message.replace(/[<>&]/g, '')}</p><p><a href="/ia">Retour au site</a></p>`, 400);

oauth.get('/oauth/authorize', (c) => {
  const q = c.req.query();
  const client = getClient(q.client_id);
  if (!client) return errorPage(c, 'Application inconnue : elle doit d’abord s’enregistrer.');
  if (!q.redirect_uri || !client.redirectUris.includes(q.redirect_uri)) return errorPage(c, 'Adresse de retour non enregistrée pour cette application.');
  const back = (error: string, description: string): Response => {
    const u = new URL(q.redirect_uri!);
    u.searchParams.set('error', error);
    u.searchParams.set('error_description', description);
    if (q.state) u.searchParams.set('state', q.state.slice(0, 512));
    return c.redirect(u.toString(), 302);
  };
  if (q.response_type !== 'code') return back('unsupported_response_type', 'Seul response_type=code est pris en charge.');
  if (q.code_challenge_method !== 'S256' || !q.code_challenge) return back('invalid_request', 'PKCE S256 obligatoire.');
  if (q.resource && q.resource !== mcpUrl(c) && q.resource !== siteOrigin(c)) return back('invalid_target', 'Ressource inconnue.');
  // La page de consentement est dans le site : elle s'appuie sur la session de l'étudiant (connexion comprise).
  const keep = new URLSearchParams();
  for (const k of ['client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method']) if (q[k]) keep.set(k, q[k]!);
  c.header('Cache-Control', 'no-store');
  return c.redirect(`/autoriser?${keep.toString()}`, 302);
});

/** Le corps d'un appel au point d'accès des jetons : formulaire (norme), ou JSON par tolérance. */
async function tokenParams(c: Context): Promise<Record<string, string>> {
  const raw = await readCapped(c.req.raw.body, MAX_FORM_BYTES);
  const ct = (c.req.header('content-type') ?? '').toLowerCase();
  if (ct.startsWith('application/json')) {
    try {
      const j = JSON.parse(raw) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(j).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    } catch {
      throw new OAuthError('invalid_request', 'JSON invalide.');
    }
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

oauth.post('/oauth/token', async (c) => {
  const ip = clientIp(c);
  const wait = tokenLimit.retryAfter(ip);
  if (wait) return oauthJson(c, { error: 'temporarily_unavailable', error_description: 'Trop de requêtes.' }, 429);
  tokenLimit.hit(ip);
  try {
    const p = await tokenParams(c);
    if (p.resource && p.resource !== mcpUrl(c) && p.resource !== siteOrigin(c)) throw new OAuthError('invalid_target', 'Ressource inconnue.');
    if (!p.client_id) throw new OAuthError('invalid_client', 'client_id manquant.');
    if (p.grant_type === 'authorization_code') {
      if (!p.code || !p.redirect_uri || !p.code_verifier) throw new OAuthError('invalid_request', 'code, redirect_uri et code_verifier sont obligatoires.');
      return oauthJson(c, exchangeCode({ code: p.code, clientId: p.client_id, redirectUri: p.redirect_uri, codeVerifier: p.code_verifier }));
    }
    if (p.grant_type === 'refresh_token') {
      if (!p.refresh_token) throw new OAuthError('invalid_request', 'refresh_token manquant.');
      return oauthJson(c, refreshTokens({ refreshToken: p.refresh_token, clientId: p.client_id }));
    }
    throw new OAuthError('unsupported_grant_type', 'grant_type : authorization_code ou refresh_token.');
  } catch (e) {
    return oauthFail(c, e);
  }
});

oauth.post('/oauth/revoke', async (c) => {
  const ip = clientIp(c);
  if (tokenLimit.retryAfter(ip)) return oauthJson(c, { error: 'temporarily_unavailable' }, 429);
  tokenLimit.hit(ip);
  try {
    const p = await tokenParams(c);
    if (p.token) revokeByToken(p.token);
    return oauthJson(c, {});
  } catch (e) {
    return oauthFail(c, e);
  }
});

/* ───────────── Le serveur MCP ───────────── */

oauth.options('/mcp', (c) => {
  const origin = c.req.header('origin');
  if (origin && !originAllowed(c, origin)) return c.body(null, 403);
  if (origin) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
  }
  c.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
  c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Session-Id');
  c.header('Access-Control-Max-Age', '600');
  return c.body(null, 204);
});

const unauthorized = (c: Context, invalid: boolean): Response => {
  c.header('WWW-Authenticate', `Bearer realm="reviselibre", resource_metadata="${siteOrigin(c)}/.well-known/oauth-protected-resource"${invalid ? ', error="invalid_token"' : ''}`);
  c.header('Cache-Control', 'no-store');
  return c.json({ error: invalid ? 'invalid_token' : 'unauthenticated', message: invalid ? 'Jeton invalide, expiré ou révoqué.' : 'Connexion requise : jeton Bearer manquant.' }, 401);
};

oauth.post('/mcp', async (c) => {
  const origin = c.req.header('origin');
  if (origin) {
    if (!originAllowed(c, origin)) return c.json({ error: 'forbidden', message: 'Origine refusée.' }, 403);
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
  }
  const auth = c.req.header('authorization') ?? '';
  const raw = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
  if (!raw) return unauthorized(c, false);
  const who = verifyBearer(raw);
  if (!who) return unauthorized(c, true);
  const wait = mcpLimit.retryAfter(who.tokenId);
  if (wait) {
    c.header('Retry-After', String(wait));
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: `Trop d'appels : réessaie dans ${wait} s.` } }, 429);
  }
  mcpLimit.hit(who.tokenId);

  if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Content-Type : application/json attendu.' } }, 415);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readCapped(c.req.raw.body, MAX_RPC_BYTES));
  } catch (e) {
    if (e instanceof HttpError) return c.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Requête trop volumineuse.' } }, 413);
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }
  c.header('Cache-Control', 'no-store');
  const state = newState(c.req.header('mcp-protocol-version'));
  const one = (m: unknown) => handleMessage((m && typeof m === 'object' ? m : {}) as Msg, state);

  if (Array.isArray(parsed)) {
    if (!parsed.length || parsed.length > 20) return c.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }, 400);
    const replies = parsed.map(one).filter((r) => r !== null);
    return replies.length ? c.json(replies) : c.body(null, 202);
  }
  const reply = one(parsed);
  // Notification : le protocole attend « 202 Accepted » sans corps.
  return reply ? c.json(reply) : c.body(null, 202);
});

/** Ce serveur n'ouvre pas de flux serveur→client : GET et DELETE reçoivent « méthode non permise » (ce que le protocole prévoit). */
oauth.on(['GET', 'DELETE'], '/mcp', (c) => {
  c.header('Allow', 'POST, OPTIONS');
  return c.json({ error: 'method_not_allowed', message: 'Utiliser POST (Streamable HTTP sans flux serveur).' }, 405 as never);
});
