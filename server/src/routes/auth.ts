import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { config } from '../config.ts';
import { one, run, tx } from '../db.ts';
import { body, clientIp, HttpError } from '../http.ts';
import { revokeAllFor } from '../mcp/access.ts';
import { dummyVerify, hashPassword, passwordProblem, verifyPassword } from '../auth/password.ts';
import { RateLimiter } from '../auth/rateLimit.ts';
import {
  clearSessionCookie, createSession, destroyOtherSessions, destroySession, requireAuth, sessionToken, setSessionCookie,
  type AppEnv
} from '../auth/session.ts';
import { getSettings } from '../progress.ts';
import { consumeInvite, inviteIsValid } from '../auth/invite.ts';
import { generateRecoveryCode, hashRecoveryCode, recoveryCodeMatches } from '../auth/recovery.ts';

export const auth = new Hono<AppEnv>();

const loginFails = new RateLimiter(5, 15 * 60_000); // par IP + pseudo
const recoverFails = new RateLimiter(5, 15 * 60_000); // par IP + pseudo : le code de récupération ne se devine pas
const recoverIp = new RateLimiter(20, 60 * 60_000);
const loginIp = new RateLimiter(40, 60 * 60_000); // par IP
const registerIp = new RateLimiter(10, 60 * 60_000);

/** Pseudo choisi à l'inscription : 3 à 24 caractères (lettres, chiffres, point, tiret, tiret bas). Pas de « @ » : on ne le confond pas avec un ancien identifiant e-mail. */
export const Pseudo = z.string().trim().min(3, 'pseudo trop court (3 caractères minimum)').max(24, 'pseudo trop long (24 caractères maximum)')
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'pseudo : lettres, chiffres, point, tiret et tiret bas seulement');
/** À la connexion on accepte aussi les anciens identifiants (adresses e-mail des comptes créés avant les pseudos). */
const LoginName = z.string().trim().toLowerCase().min(1, 'pseudo requis').max(160);
const Name = z.string().trim().min(1, 'prénom requis').max(60);

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  recovery_hash: string | null;
  role: 'student' | 'admin';
}

const publicUser = (u: Pick<UserRow, 'id' | 'username' | 'display_name' | 'role'>) => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  role: u.role
});

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function startSession(c: Parameters<typeof setSessionCookie>[0], userId: number): void {
  const { token, expiresAt } = createSession(userId, c.req.header('user-agent'));
  setSessionCookie(c, token, expiresAt);
}

/** Ce que la page de connexion doit savoir : l'accès est-il ouvert, sur invitation, ou fermé ? */
auth.get('/config', (c) =>
  c.json({
    signupMode: config.signupMode,
    inviteRequired: config.signupMode === 'invite',
    /** Aucun compte n'existe encore : le premier (l'administrateur) peut toujours se créer. */
    bootstrap: !one('SELECT 1 FROM users LIMIT 1')
  })
);

auth.post('/register', async (c) => {
  const ip = clientIp(c);
  const wait = registerIp.retryAfter(ip);
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de créations de compte. Réessaie dans ${Math.ceil(wait / 60)} min.`);
  const b = await body(c, z.object({ username: Pseudo, password: z.string(), inviteCode: z.string().optional() }));
  registerIp.hit(ip);

  // En mode « invitation » : le tout premier compte (l'administrateur) se crée avec INVITE_CODE, le code fixe posé à
  // l'installation ; ensuite chaque inscription exige un code à usage unique, valable une heure (voir auth/invite.ts).
  const bootstrap = !one('SELECT 1 FROM users LIMIT 1');
  if (config.signupMode === 'invite') {
    const ok = bootstrap ? config.inviteCode.length > 0 && safeEqual(b.inviteCode ?? '', config.inviteCode) : inviteIsValid(b.inviteCode ?? '');
    if (!ok) throw new HttpError(403, 'invite_invalid', "Code d'invitation incorrect, déjà utilisé ou expiré. Demande-en un nouveau à l'administrateur.");
  }
  // En mode « fermé », seul le tout premier compte passe : sans lui, personne ne pourrait administrer le site.
  if (config.signupMode === 'closed' && one('SELECT 1 FROM users LIMIT 1')) {
    throw new HttpError(403, 'signup_closed', "Les inscriptions sont fermées : l'accès se fait sur invitation. Demande ton compte à l'administrateur.");
  }
  const login = b.username.toLowerCase();
  const problem = passwordProblem(b.password, login);
  if (problem) throw new HttpError(422, 'weak_password', problem);
  if (one('SELECT 1 FROM users WHERE username = ?', login)) throw new HttpError(409, 'username_taken', 'Ce pseudo est déjà pris : choisis-en un autre.');

  const hash = await hashPassword(b.password);
  const recoveryCode = generateRecoveryCode();
  const user = tx(() => {
    // Le tout premier compte administre la plateforme (dates des DS, etc.).
    const first = !one('SELECT 1 FROM users LIMIT 1');
    const r = run('INSERT INTO users (username, display_name, password_hash, recovery_hash, role, created_at, last_login_at) VALUES (?,?,?,?,?,?,?)', login, b.username, hash, hashRecoveryCode(recoveryCode), first ? 'admin' : 'student', Date.now(), Date.now());
    run("INSERT INTO user_settings (user_id, theme) VALUES (?, 'light')", r.lastId);
    // Le code est consommé dans la même transaction que le compte : s'il vient d'être pris par quelqu'un d'autre, tout est annulé.
    if (config.signupMode === 'invite' && !first && !consumeInvite(b.inviteCode ?? '', r.lastId)) {
      throw new HttpError(403, 'invite_invalid', "Ce code d'invitation vient d'être utilisé ou a expiré. Demande-en un nouveau à l'administrateur.");
    }
    return one<UserRow>('SELECT * FROM users WHERE id = ?', r.lastId)!;
  });
  startSession(c, user.id);
  // Le code de récupération n'est montré qu'ici, une seule fois : seule son empreinte est conservée.
  return c.json({ user: publicUser(user), recoveryCode }, 201);
});

auth.post('/login', async (c) => {
  const ip = clientIp(c);
  const b = await body(c, z.object({ username: LoginName, password: z.string().max(200) }));
  const key = `${ip}|${b.username}`;
  const wait = Math.max(loginFails.retryAfter(key), loginIp.retryAfter(ip));
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de tentatives. Réessaie dans ${Math.ceil(wait / 60)} min.`);

  const user = one<UserRow>('SELECT * FROM users WHERE username = ?', b.username);
  const ok = user ? await verifyPassword(b.password, user.password_hash) : await dummyVerify(b.password);
  if (!user || !ok) {
    loginFails.hit(key);
    loginIp.hit(ip);
    throw new HttpError(401, 'bad_credentials', 'Pseudo ou mot de passe incorrect.');
  }
  loginFails.reset(key);
  run('UPDATE users SET last_login_at = ? WHERE id = ?', Date.now(), user.id);
  startSession(c, user.id);
  return c.json({ user: publicUser(user) });
});

/**
 * Mot de passe oublié : pseudo + code de récupération (remis à l'inscription) + nouveau mot de passe.
 * Le code est à usage unique : il est remplacé par un nouveau, montré une seule fois, et tous les appareils sont déconnectés.
 */
auth.post('/recover', async (c) => {
  const ip = clientIp(c);
  const b = await body(c, z.object({ username: LoginName, recoveryCode: z.string().max(60), password: z.string().max(200) }));
  const key = `rec|${ip}|${b.username}`;
  const wait = Math.max(recoverFails.retryAfter(key), recoverIp.retryAfter(ip));
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de tentatives. Réessaie dans ${Math.ceil(wait / 60)} min.`);

  const user = one<UserRow>('SELECT * FROM users WHERE username = ?', b.username);
  if (!user || !recoveryCodeMatches(b.recoveryCode, user.recovery_hash)) {
    recoverFails.hit(key);
    recoverIp.hit(ip);
    throw new HttpError(401, 'bad_recovery', 'Pseudo ou code de récupération incorrect.');
  }
  const problem = passwordProblem(b.password, user.username);
  if (problem) throw new HttpError(422, 'weak_password', problem);
  const hash = await hashPassword(b.password);
  const recoveryCode = generateRecoveryCode();
  run('UPDATE users SET password_hash = ?, recovery_hash = ?, last_login_at = ? WHERE id = ?', hash, hashRecoveryCode(recoveryCode), Date.now(), user.id);
  recoverFails.reset(key);
  destroyOtherSessions(user.id, undefined);
  revokeAllFor(user.id); // les IA branchées sur ce compte sont débranchées aussi
  startSession(c, user.id);
  return c.json({ user: publicUser(user), recoveryCode });
});

auth.post('/logout', (c) => {
  destroySession(sessionToken(c));
  clearSessionCookie(c);
  return c.json({ ok: true });
});

auth.get('/me', requireAuth, (c) => {
  const u = c.get('user');
  const hasRecoveryCode = !!one<{ recovery_hash: string | null }>('SELECT recovery_hash FROM users WHERE id = ?', u.id)?.recovery_hash;
  return c.json({ user: { id: u.id, username: u.username, displayName: u.displayName, role: u.role, hasRecoveryCode }, settings: getSettings(u.id) });
});

auth.patch('/me', requireAuth, async (c) => {
  const u = c.get('user');
  const b = await body(c, z.object({ displayName: Name }));
  run('UPDATE users SET display_name = ? WHERE id = ?', b.displayName, u.id);
  return c.json({ user: { ...u, displayName: b.displayName } });
});

auth.put('/me/settings', requireAuth, async (c) => {
  const u = c.get('user');
  const b = await body(
    c,
    z.object({
      dailyMinutes: z.number().int().min(10).max(600),
      newPerDay: z.number().int().min(0).max(100),
      desiredRetention: z.number().min(0.75).max(0.97),
      theme: z.enum(['auto', 'light', 'dark'])
    })
  );
  getSettings(u.id);
  run('UPDATE user_settings SET daily_minutes = ?, new_per_day = ?, desired_retention = ?, theme = ? WHERE user_id = ?', b.dailyMinutes, b.newPerDay, b.desiredRetention, b.theme, u.id);
  return c.json({ settings: getSettings(u.id) });
});

/** Retrait du classement : chacun décide s'il veut y figurer (voir Réglages). */
auth.put('/me/leaderboard', requireAuth, async (c) => {
  const u = c.get('user');
  const b = await body(c, z.object({ optOut: z.boolean() }));
  getSettings(u.id);
  run('UPDATE user_settings SET leaderboard_opt_out = ? WHERE user_id = ?', b.optOut ? 1 : 0, u.id);
  return c.json({ settings: getSettings(u.id) });
});

auth.post('/me/password', requireAuth, async (c) => {
  const u = c.get('user');
  const ip = clientIp(c);
  const key = `pwd|${ip}|${u.id}`;
  const wait = loginFails.retryAfter(key);
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de tentatives. Réessaie dans ${Math.ceil(wait / 60)} min.`);
  const b = await body(c, z.object({ current: z.string().max(200), next: z.string() }));
  const row = one<UserRow>('SELECT * FROM users WHERE id = ?', u.id)!;
  if (!(await verifyPassword(b.current, row.password_hash))) {
    loginFails.hit(key);
    throw new HttpError(401, 'bad_credentials', 'Mot de passe actuel incorrect.');
  }
  const problem = passwordProblem(b.next, u.username);
  if (problem) throw new HttpError(422, 'weak_password', problem);
  run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(b.next), u.id);
  destroyOtherSessions(u.id, sessionToken(c)); // les autres appareils doivent se reconnecter
  revokeAllFor(u.id); // et les IA branchées sur le compte aussi
  return c.json({ ok: true });
});

/** Nouveau code de récupération (comptes plus anciens sans code, ou code perdu) : l'ancien cesse de fonctionner. */
auth.post('/me/recovery-code', requireAuth, async (c) => {
  const u = c.get('user');
  const key = `pwd|${clientIp(c)}|${u.id}`;
  const wait = loginFails.retryAfter(key);
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de tentatives. Réessaie dans ${Math.ceil(wait / 60)} min.`);
  const b = await body(c, z.object({ password: z.string().max(200) }));
  const row = one<UserRow>('SELECT * FROM users WHERE id = ?', u.id)!;
  if (!(await verifyPassword(b.password, row.password_hash))) {
    loginFails.hit(key);
    throw new HttpError(401, 'bad_credentials', 'Mot de passe incorrect.');
  }
  const recoveryCode = generateRecoveryCode();
  run('UPDATE users SET recovery_hash = ? WHERE id = ?', hashRecoveryCode(recoveryCode), u.id);
  return c.json({ recoveryCode });
});

/** Suppression du compte et de toutes ses données (cascade SQL). */
auth.post('/me/delete', requireAuth, async (c) => {
  const u = c.get('user');
  const b = await body(c, z.object({ password: z.string().max(200) }));
  const row = one<UserRow>('SELECT * FROM users WHERE id = ?', u.id)!;
  if (!(await verifyPassword(b.password, row.password_hash))) throw new HttpError(401, 'bad_credentials', 'Mot de passe incorrect.');
  run('DELETE FROM users WHERE id = ?', u.id);
  clearSessionCookie(c);
  return c.json({ ok: true });
});
