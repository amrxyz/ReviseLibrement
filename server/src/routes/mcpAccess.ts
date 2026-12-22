/**
 * Brancher son IA : ce que l'étudiant voit et décide, depuis le site (session + protection CSRF, comme le reste de /api).
 *
 *   GET    /api/mcp/access         adresse du serveur, jetons personnels et applications autorisées
 *   POST   /api/mcp/tokens         crée un jeton personnel (montré une seule fois)
 *   DELETE /api/mcp/tokens/:id     le révoque
 *   DELETE /api/mcp/grants/:id     retire une application autorisée par OAuth
 *   GET    /api/mcp/consent        décrit la demande d'une application (page « /autoriser »)
 *   POST   /api/mcp/consent        l'étudiant autorise ou refuse : renvoie l'adresse où retourner l'application
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { RateLimiter } from '../auth/rateLimit.ts';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { body, HttpError } from '../http.ts';
import { checkAuthRequest, createPersonalToken, describeClient, issueCode, listAccess, OAuthError, revokeGrant, revokePersonal } from '../mcp/access.ts';
import { mcpUrl, siteOrigin } from './oauth.ts';

export const mcpAccess = new Hono<AppEnv>();
mcpAccess.use('*', requireAuth);

const tokenLimit = new RateLimiter(10, 60 * 60_000);
const consentLimit = new RateLimiter(30, 10 * 60_000);

/** Une erreur OAuth devient une erreur d'API lisible par la page du site. */
const asHttp = (e: unknown): never => {
  if (e instanceof OAuthError) throw new HttpError(e.status === 429 ? 429 : e.status === 403 ? 403 : 400, e.error, e.message);
  throw e;
};

mcpAccess.get('/mcp/access', (c) => {
  const user = c.get('user');
  return c.json({ url: mcpUrl(c), origin: siteOrigin(c), ...listAccess(user.id) });
});

const TokenBody = z.object({
  name: z.string().trim().min(2, 'au moins 2 caractères').max(60),
  days: z.number().int().min(1).max(365).default(90)
});

mcpAccess.post('/mcp/tokens', async (c) => {
  const user = c.get('user');
  const wait = tokenLimit.retryAfter(String(user.id));
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de jetons créés. Réessaie dans ${Math.ceil(wait / 60)} min.`);
  const b = await body(c, TokenBody);
  tokenLimit.hit(String(user.id));
  try {
    return c.json(createPersonalToken(user.id, b.name, b.days), 201);
  } catch (e) {
    return asHttp(e);
  }
});

mcpAccess.delete('/mcp/tokens/:id', (c) => {
  if (!revokePersonal(c.get('user').id, c.req.param('id'))) throw new HttpError(404, 'not_found', 'Jeton introuvable.');
  return c.json({ ok: true });
});

mcpAccess.delete('/mcp/grants/:id', (c) => {
  if (!revokeGrant(c.get('user').id, c.req.param('id'))) throw new HttpError(404, 'not_found', 'Autorisation introuvable.');
  return c.json({ ok: true });
});

/* ───────────── Page « /autoriser » ───────────── */

const ConsentQuery = z.object({
  client_id: z.string().min(1).max(100),
  redirect_uri: z.string().min(1).max(500),
  code_challenge: z.string().min(1).max(200),
  code_challenge_method: z.string().min(1).max(10),
  state: z.string().max(512).optional()
});

mcpAccess.get('/mcp/consent', (c) => {
  const q = ConsentQuery.safeParse(c.req.query());
  if (!q.success) throw new HttpError(422, 'invalid_request', 'Demande d’autorisation incomplète.');
  try {
    const client = checkAuthRequest({ clientId: q.data.client_id, redirectUri: q.data.redirect_uri, codeChallenge: q.data.code_challenge, codeChallengeMethod: q.data.code_challenge_method });
    return c.json({ client: describeClient(client, q.data.redirect_uri), access: 'lecture' });
  } catch (e) {
    return asHttp(e);
  }
});

const ConsentBody = ConsentQuery.extend({ decision: z.enum(['allow', 'deny']) });

mcpAccess.post('/mcp/consent', async (c) => {
  const user = c.get('user');
  const wait = consentLimit.retryAfter(String(user.id));
  if (wait) throw new HttpError(429, 'rate_limited', 'Trop de demandes. Réessaie dans quelques minutes.');
  const b = await body(c, ConsentBody);
  consentLimit.hit(String(user.id));
  try {
    const req = { clientId: b.client_id, redirectUri: b.redirect_uri, codeChallenge: b.code_challenge, codeChallengeMethod: b.code_challenge_method };
    checkAuthRequest(req); // l'adresse de retour est vérifiée ici, jamais crue sur la foi de la page
    const back = new URL(b.redirect_uri);
    if (b.decision === 'deny') back.searchParams.set('error', 'access_denied');
    else back.searchParams.set('code', issueCode(user.id, req));
    if (b.state) back.searchParams.set('state', b.state);
    return c.json({ redirectTo: back.toString() });
  } catch (e) {
    return asHttp(e);
  }
});
