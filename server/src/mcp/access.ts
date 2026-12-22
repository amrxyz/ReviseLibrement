/**
 * Donner à l'IA d'un étudiant (ChatGPT, Claude, Gemini…) l'accès au contenu du site, sans jamais lui donner son compte.
 *
 * Deux façons de se connecter, qui aboutissent au même jeton :
 *  - OAuth 2.1 (code + PKCE S256, enregistrement dynamique des clients) : c'est ce que savent faire
 *    ChatGPT et Claude.ai quand on leur ajoute un « connecteur ». L'étudiant se connecte au site, voit ce qui est
 *    demandé, autorise ; l'IA reçoit un jeton d'accès (1 h) et un jeton de renouvellement (60 jours, tourné à chaque usage).
 *  - Jeton personnel : une clé à coller dans les outils qui ne font pas OAuth (Gemini CLI, Claude Code, scripts).
 *
 * Règles de sûreté, appliquées ici et non dans les routes :
 *  - aucun jeton ni code n'est stocké en clair (sha256) ; un jeton montré une fois ne se retrouve plus ;
 *  - un jeton ne donne qu'une lecture du contenu pédagogique : jamais le compte, la progression, ni une écriture ;
 *  - tout est révocable par l'étudiant, par jeton ou par application ; un code rejoué ou un renouvellement rejoué
 *    (signe d'un vol) révoque toute l'autorisation ;
 *  - une application ne reçoit de code que sur une adresse de retour enregistrée à l'identique.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { all, one, run, tx } from '../db.ts';

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const rand = (bytes: number): string => randomBytes(bytes).toString('base64url');

const MIN = 60_000;
const DAY = 86_400_000;
export const ACCESS_TTL = 60 * MIN;
export const REFRESH_TTL = 60 * DAY;
const CODE_TTL = 5 * MIN;
const MAX_PERSONAL = 10;
const MAX_GRANTS = 20;
const MAX_CLIENTS = 2000;

/** Erreur au format OAuth (RFC 6749 §5.2) : le code d'erreur est celui que le client attend. */
export class OAuthError extends Error {
  error: string;
  status: 400 | 401 | 403 | 429;
  constructor(error: string, description: string, status: 400 | 401 | 403 | 429 = 400) {
    super(description);
    this.error = error;
    this.status = status;
  }
}

/* ───────────── Applications (enregistrement dynamique, RFC 7591) ───────────── */

export interface Client { clientId: string; name: string; redirectUris: string[]; createdAt: number }

const DANGEROUS_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'about:', 'blob:', 'ftp:']);

const isLoopback = (u: URL): boolean => u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]');

/** Adresse de retour acceptable : https, boucle locale en http (outils sur l'ordinateur), ou schéma propre à une appli de bureau. */
export function validRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length > 500) return false;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false; // RFC 6749 : pas de fragment
  if (DANGEROUS_SCHEMES.has(u.protocol)) return false;
  if (u.protocol === 'https:') return !u.username && !u.password;
  if (u.protocol === 'http:') return isLoopback(u);
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol); // schémas personnalisés (vscode://, cursor://…)
}

export function registerClient(input: unknown): { client: Client; metadata: Record<string, unknown> } {
  if (!input || typeof input !== 'object') throw new OAuthError('invalid_client_metadata', 'Corps JSON attendu.');
  const b = input as Record<string, unknown>;
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
  if (uris.length < 1 || uris.length > 5 || !uris.every(validRedirectUri)) {
    throw new OAuthError('invalid_redirect_uri', 'redirect_uris : de 1 à 5 adresses https (ou http://localhost) sans fragment.');
  }
  const method = typeof b.token_endpoint_auth_method === 'string' ? b.token_endpoint_auth_method : 'none';
  if (method !== 'none') throw new OAuthError('invalid_client_metadata', 'Seuls les clients publics (token_endpoint_auth_method: none, avec PKCE) sont acceptés.');
  const name = (typeof b.client_name === 'string' ? b.client_name : '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80) || 'Application sans nom';
  if ((one<{ n: number }>('SELECT COUNT(*) AS n FROM oauth_clients')?.n ?? 0) >= MAX_CLIENTS) throw new OAuthError('temporarily_unavailable', 'Trop d’applications enregistrées : réessaie plus tard.', 429);

  const client: Client = { clientId: `rvmcp_client_${rand(16)}`, name, redirectUris: [...new Set(uris as string[])], createdAt: Date.now() };
  run('INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?,?,?,?)', client.clientId, client.name, JSON.stringify(client.redirectUris), client.createdAt);
  return {
    client,
    metadata: {
      client_id: client.clientId,
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      client_id_issued_at: Math.floor(client.createdAt / 1000)
    }
  };
}

export function getClient(clientId: string | undefined): Client | null {
  if (!clientId) return null;
  const r = one<{ client_id: string; client_name: string; redirect_uris: string; created_at: number }>('SELECT * FROM oauth_clients WHERE client_id = ?', clientId);
  return r ? { clientId: r.client_id, name: r.client_name, redirectUris: JSON.parse(r.redirect_uris) as string[], createdAt: r.created_at } : null;
}

/** Ce que l'étudiant voit avant d'autoriser : qui demande, et où le code sera renvoyé. */
const KNOWN: [RegExp, string][] = [
  [/(^|\.)claude\.ai$|(^|\.)claude\.com$|(^|\.)anthropic\.com$/, 'Claude'],
  [/(^|\.)chatgpt\.com$|(^|\.)openai\.com$/, 'ChatGPT'],
  [/(^|\.)gemini\.google\.com$|(^|\.)google\.com$/, 'Gemini / Google']
];
export function describeClient(c: Client, redirectUri: string): { name: string; host: string; known: string | null; local: boolean } {
  const u = new URL(redirectUri);
  const local = isLoopback(u);
  return { name: c.name, host: local ? 'cet ordinateur' : u.host || u.protocol, known: local ? null : KNOWN.find(([re]) => re.test(u.hostname))?.[1] ?? null, local };
}

/* ───────────── Autorisation (code + PKCE) ───────────── */

const B64URL_43 = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

export interface AuthRequest { clientId: string; redirectUri: string; codeChallenge: string; codeChallengeMethod: string }

/** Valide une demande d'autorisation ; ne crée rien. Lève OAuthError si elle ne tient pas debout. */
export function checkAuthRequest(r: AuthRequest): Client {
  const client = getClient(r.clientId);
  if (!client) throw new OAuthError('invalid_client', 'Application inconnue.');
  if (!client.redirectUris.includes(r.redirectUri)) throw new OAuthError('invalid_request', 'Adresse de retour non enregistrée pour cette application.');
  if (r.codeChallengeMethod !== 'S256' || !B64URL_43.test(r.codeChallenge)) throw new OAuthError('invalid_request', 'PKCE S256 obligatoire (code_challenge, code_challenge_method=S256).');
  return client;
}

/** L'étudiant a autorisé : crée un code à usage unique (5 minutes), lié à l'application, à l'adresse et au défi PKCE. */
export function issueCode(userId: number, r: AuthRequest): string {
  const client = checkAuthRequest(r);
  const active = one<{ n: number }>("SELECT COUNT(DISTINCT grant_id) AS n FROM mcp_tokens WHERE user_id = ? AND kind = 'refresh' AND revoked_at IS NULL AND expires_at > ?", userId, Date.now())?.n ?? 0;
  if (active >= MAX_GRANTS) throw new OAuthError('access_denied', `Déjà ${MAX_GRANTS} applications autorisées : en retirer une dans « Connecter une IA ».`, 403);
  const code = `rvmcp_code_${rand(32)}`;
  run('INSERT INTO oauth_codes (code_hash, grant_id, client_id, user_id, redirect_uri, code_challenge, expires_at) VALUES (?,?,?,?,?,?,?)', sha(code), rand(12), client.clientId, userId, r.redirectUri, r.codeChallenge, Date.now() + CODE_TTL);
  return code;
}

export interface TokenSet { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string }

function issueTokens(userId: number, client: Client, grantId: string): TokenSet {
  const now = Date.now();
  const access = `rvmcp_at_${rand(32)}`;
  const refresh = `rvmcp_rt_${rand(32)}`;
  run("INSERT INTO mcp_tokens (id, user_id, kind, client_id, grant_id, name, created_at, expires_at) VALUES (?,?,'access',?,?,?,?,?)", sha(access), userId, client.clientId, grantId, client.name, now, now + ACCESS_TTL);
  run("INSERT INTO mcp_tokens (id, user_id, kind, client_id, grant_id, name, created_at, expires_at) VALUES (?,?,'refresh',?,?,?,?,?)", sha(refresh), userId, client.clientId, grantId, client.name, now, now + REFRESH_TTL);
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope: 'mcp:read' };
}

const revokeGrantById = (grantId: string): void => void run('UPDATE mcp_tokens SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL', Date.now(), grantId);

interface CodeRow { grant_id: string; client_id: string; user_id: number; redirect_uri: string; code_challenge: string; expires_at: number; used_at: number | null }

/**
 * Une transaction qui lève une erreur est annulée en entier, révocation comprise : les échecs « de sécurité »
 * (code ou jeton rejoué) renvoient donc leur erreur **après** validation de la transaction, pour que la révocation tienne.
 */
const settle = <T>(fn: () => T | OAuthError): T => {
  const r = tx(fn);
  if (r instanceof OAuthError) throw r;
  return r;
};

export function exchangeCode(p: { code: string; clientId: string; redirectUri: string; codeVerifier: string }): TokenSet {
  return settle(() => {
    const row = one<CodeRow>('SELECT * FROM oauth_codes WHERE code_hash = ?', sha(p.code));
    if (!row) return new OAuthError('invalid_grant', 'Code inconnu ou expiré.');
    if (row.used_at) {
      // Un code rejoué : soit une erreur, soit un vol. Dans le doute, ce qu'il a ouvert est refermé.
      revokeGrantById(row.grant_id);
      return new OAuthError('invalid_grant', 'Code déjà utilisé : l’autorisation a été révoquée par précaution.');
    }
    if (row.expires_at <= Date.now()) return new OAuthError('invalid_grant', 'Code expiré.');
    if (row.client_id !== p.clientId || row.redirect_uri !== p.redirectUri) return new OAuthError('invalid_grant', 'Code émis pour une autre application ou une autre adresse.');
    if (!VERIFIER.test(p.codeVerifier)) return new OAuthError('invalid_grant', 'code_verifier invalide.');
    const expected = Buffer.from(row.code_challenge);
    const got = Buffer.from(createHash('sha256').update(p.codeVerifier).digest('base64url'));
    if (expected.length !== got.length || !timingSafeEqual(expected, got)) return new OAuthError('invalid_grant', 'Vérification PKCE échouée.');
    // Marqué utilisé avant d'émettre : deux échanges simultanés ne peuvent pas réussir tous les deux.
    if (run('UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL', Date.now(), sha(p.code)).changes !== 1) return new OAuthError('invalid_grant', 'Code déjà utilisé.');
    const client = getClient(row.client_id);
    if (!client) return new OAuthError('invalid_client', 'Application inconnue.');
    return issueTokens(row.user_id, client, row.grant_id);
  });
}

interface TokenRow { id: string; user_id: number; kind: string; client_id: string | null; grant_id: string | null; name: string; expires_at: number | null; revoked_at: number | null }

/** Renouvellement : l'ancien jeton meurt, un nouveau couple naît. Un ancien jeton rejoué révoque tout. */
export function refreshTokens(p: { refreshToken: string; clientId: string }): TokenSet {
  return settle(() => {
    const row = one<TokenRow>("SELECT * FROM mcp_tokens WHERE id = ? AND kind = 'refresh'", sha(p.refreshToken));
    if (!row || !row.grant_id) return new OAuthError('invalid_grant', 'Jeton de renouvellement inconnu.');
    if (row.revoked_at) {
      revokeGrantById(row.grant_id);
      return new OAuthError('invalid_grant', 'Jeton de renouvellement déjà utilisé ou révoqué : l’autorisation a été fermée.');
    }
    if (!row.expires_at || row.expires_at <= Date.now()) return new OAuthError('invalid_grant', 'Jeton de renouvellement expiré : reconnecte l’application.');
    if (row.client_id !== p.clientId) return new OAuthError('invalid_grant', 'Jeton émis pour une autre application.');
    const client = getClient(row.client_id);
    if (!client) return new OAuthError('invalid_client', 'Application inconnue.');
    run('UPDATE mcp_tokens SET revoked_at = ? WHERE id = ?', Date.now(), row.id);
    return issueTokens(row.user_id, client, row.grant_id);
  });
}

/** RFC 7009 : retirer un jeton qu'on détient. Ne dit jamais s'il existait. */
export function revokeByToken(token: string): void {
  const row = one<TokenRow>('SELECT * FROM mcp_tokens WHERE id = ?', sha(token));
  if (!row) return;
  if (row.grant_id && row.kind === 'refresh') revokeGrantById(row.grant_id);
  else run('UPDATE mcp_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', Date.now(), row.id);
}

/* ───────────── Jetons personnels ───────────── */

export function createPersonalToken(userId: number, name: string, days: number): { token: string; id: string; expiresAt: number } {
  const active = one<{ n: number }>("SELECT COUNT(*) AS n FROM mcp_tokens WHERE user_id = ? AND kind = 'personal' AND revoked_at IS NULL AND expires_at > ?", userId, Date.now())?.n ?? 0;
  if (active >= MAX_PERSONAL) throw new OAuthError('access_denied', `Déjà ${MAX_PERSONAL} jetons actifs : en révoquer un d’abord.`, 403);
  const token = `rvmcp_pat_${rand(32)}`;
  const now = Date.now();
  const expiresAt = now + Math.min(Math.max(Math.floor(days), 1), 365) * DAY;
  run("INSERT INTO mcp_tokens (id, user_id, kind, name, created_at, expires_at) VALUES (?,?,'personal',?,?,?)", sha(token), userId, name.slice(0, 60), now, expiresAt);
  return { token, id: sha(token).slice(0, 16), expiresAt };
}

/* ───────────── Ce que voit l'étudiant, et ce qu'il peut retirer ───────────── */

export interface AccessList {
  tokens: { id: string; name: string; createdAt: number; expiresAt: number; lastUsedAt: number | null }[];
  grants: { id: string; name: string; createdAt: number; lastUsedAt: number | null }[];
}

export function listAccess(userId: number): AccessList {
  const now = Date.now();
  const tokens = all<{ id: string; name: string; created_at: number; expires_at: number; last_used_at: number | null }>(
    "SELECT id, name, created_at, expires_at, last_used_at FROM mcp_tokens WHERE user_id = ? AND kind = 'personal' AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC",
    userId, now
  ).map((t) => ({ id: t.id.slice(0, 16), name: t.name, createdAt: t.created_at, expiresAt: t.expires_at, lastUsedAt: t.last_used_at }));
  const grants = all<{ grant_id: string; name: string; created_at: number; last: number | null }>(
    `SELECT r.grant_id, r.name, MIN(a.created_at) AS created_at, MAX(a.last_used_at) AS last
       FROM mcp_tokens r JOIN mcp_tokens a ON a.grant_id = r.grant_id
      WHERE r.user_id = ? AND r.kind = 'refresh' AND r.revoked_at IS NULL AND r.expires_at > ?
      GROUP BY r.grant_id, r.name ORDER BY created_at DESC`,
    userId, now
  ).map((g) => ({ id: g.grant_id, name: g.name, createdAt: g.created_at, lastUsedAt: g.last }));
  return { tokens, grants };
}

export function revokePersonal(userId: number, publicId: string): boolean {
  if (!/^[0-9a-f]{16}$/.test(publicId)) return false;
  return run("UPDATE mcp_tokens SET revoked_at = ? WHERE user_id = ? AND kind = 'personal' AND revoked_at IS NULL AND id LIKE ?", Date.now(), userId, `${publicId}%`).changes > 0;
}

export function revokeGrant(userId: number, grantId: string): boolean {
  return run('UPDATE mcp_tokens SET revoked_at = ? WHERE user_id = ? AND grant_id = ? AND revoked_at IS NULL', Date.now(), userId, grantId).changes > 0;
}

/** Retire tous les accès d'un utilisateur (mot de passe changé, compte supprimé). */
export function revokeAllFor(userId: number): void {
  run('UPDATE mcp_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', Date.now(), userId);
}

/* ───────────── Vérification d'un jeton à chaque appel ───────────── */

export interface Bearer { userId: number; tokenId: string }

export function verifyBearer(raw: string): Bearer | null {
  if (!/^rvmcp_(pat|at)_[A-Za-z0-9_-]{20,80}$/.test(raw)) return null;
  const id = sha(raw);
  const row = one<TokenRow & { last_used_at: number | null }>("SELECT * FROM mcp_tokens WHERE id = ? AND kind IN ('personal','access')", id);
  const now = Date.now();
  if (!row || row.revoked_at || !row.expires_at || row.expires_at <= now) return null;
  // Une écriture par minute au plus : « dernier usage » est une information pour l'étudiant, pas un journal.
  if (!row.last_used_at || now - row.last_used_at > MIN) run('UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?', now, id);
  return { userId: row.user_id, tokenId: id };
}

/** Ménage : codes périmés, jetons morts depuis un mois, applications enregistrées mais jamais autorisées. */
export function purgeMcp(): void {
  const now = Date.now();
  run('DELETE FROM oauth_codes WHERE expires_at < ?', now - DAY);
  run('DELETE FROM mcp_tokens WHERE (revoked_at IS NOT NULL AND revoked_at < ?) OR (expires_at IS NOT NULL AND expires_at < ?)', now - 30 * DAY, now - 30 * DAY);
  run('DELETE FROM oauth_clients WHERE created_at < ? AND client_id NOT IN (SELECT client_id FROM mcp_tokens WHERE client_id IS NOT NULL) AND client_id NOT IN (SELECT client_id FROM oauth_codes)', now - 7 * DAY);
}
