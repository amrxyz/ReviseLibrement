import { createHash, randomBytes } from 'node:crypto';
import { createMiddleware } from 'hono/factory';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { config } from '../config.ts';
import { one, run } from '../db.ts';

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: 'student' | 'admin';
}

export type AppEnv = { Variables: { user: AuthUser } };

const DAY = 86_400_000;
export const COOKIE = config.secureCookies ? '__Host-rv_session' : 'rv_session';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function createSession(userId: number, userAgent: string | undefined): { token: string; expiresAt: number } {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = now + config.sessionDays * DAY;
  run('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?,?,?,?,?)', sha(token), userId, now, expiresAt, (userAgent ?? '').slice(0, 200));
  return { token, expiresAt };
}

export function setSessionCookie(c: Context, token: string, expiresAt: number): void {
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: config.secureCookies,
    path: '/',
    expires: new Date(expiresAt)
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, COOKIE, { path: '/', secure: config.secureCookies });
}

interface SessionRow {
  user_id: number;
  expires_at: number;
  created_at: number;
  username: string;
  display_name: string;
  role: 'student' | 'admin';
}

/** Une session n'est reprolongée (écriture en base) qu'au plus une fois par jour : « 30 jours sans venir » suffit à la perdre. */
const renewEvery = (): number => Math.min(DAY, (config.sessionDays * DAY) / 2);

/** Retrouve l'utilisateur d'un jeton, prolonge la session si besoin, et renvoie l'échéance à donner au cookie. */
export function authenticate(token: string | undefined): { user: AuthUser; expiresAt: number } | null {
  if (!token) return null;
  const id = sha(token);
  const row = one<SessionRow>(
    `SELECT s.user_id, s.expires_at, s.created_at, u.username, u.display_name, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
    id
  );
  if (!row) return null;
  const now = Date.now();
  if (row.expires_at <= now) {
    run('DELETE FROM sessions WHERE id = ?', id);
    return null;
  }
  // Session glissante : à chaque jour d'activité, l'échéance repart pour toute la durée.
  let expiresAt = row.expires_at;
  const full = config.sessionDays * DAY;
  if (expiresAt - now < full - renewEvery()) {
    expiresAt = now + full;
    run('UPDATE sessions SET expires_at = ? WHERE id = ?', expiresAt, id);
  }
  return { user: { id: row.user_id, username: row.username, displayName: row.display_name, role: row.role }, expiresAt };
}

export function destroySession(token: string | undefined): void {
  if (token) run('DELETE FROM sessions WHERE id = ?', sha(token));
}

/** Révoque toutes les sessions d'un utilisateur (changement de mot de passe), sauf éventuellement la courante. */
export function destroyOtherSessions(userId: number, keepToken: string | undefined): void {
  if (keepToken) run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', userId, sha(keepToken));
  else run('DELETE FROM sessions WHERE user_id = ?', userId);
}

export function purgeExpiredSessions(): void {
  run('DELETE FROM sessions WHERE expires_at <= ?', Date.now());
}

export const sessionToken = (c: Context): string | undefined => getCookie(c, COOKIE);

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const token = sessionToken(c);
  const found = authenticate(token);
  if (!found) return c.json({ error: 'unauthenticated', message: 'Connexion requise.' }, 401);
  // Le cookie suit l'échéance de la session en base : sans cela, il expirait à la date de la connexion + 30 jours
  // même si le serveur avait prolongé la session, et le navigateur oubliait la connexion d'un étudiant pourtant actif.
  setSessionCookie(c, token!, found.expiresAt);
  c.set('user', found.user);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  if (user.role !== 'admin') return c.json({ error: 'forbidden', message: 'Réservé aux administrateurs.' }, 403);
  await next();
});

/**
 * Protection CSRF des requêtes qui modifient l'état : un navigateur envoie toujours
 * Origin sur POST/PUT/PATCH/DELETE ; on exige qu'il corresponde à l'hôte ou à une origine autorisée.
 * Les clients hors navigateur (curl, tests) n'ont ni Origin ni Sec-Fetch-Site : pas de cookie à détourner.
 */
export const csrfGuard = createMiddleware(async (c, next) => {
  const m = c.req.method;
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return next();
  const origin = c.req.header('origin');
  const site = c.req.header('sec-fetch-site');
  if (origin) {
    const host = c.req.header('host');
    const ok = config.allowedOrigins.includes(origin) || (host !== undefined && /^https?:\/\/([^/]+)$/.exec(origin)?.[1] === host);
    if (!ok) return c.json({ error: 'csrf', message: 'Origine refusée.' }, 403);
  } else if (site && site !== 'same-origin' && site !== 'none') {
    return c.json({ error: 'csrf', message: 'Requête inter-sites refusée.' }, 403);
  }
  await next();
});
