import { Hono } from 'hono';
import { z } from 'zod';
import { catalog, reloadCatalog } from '../content/catalog.ts';
import { verifyCatalog } from '../content/verify.ts';
import { all, one, run, tx } from '../db.ts';
import { body, HttpError } from '../http.ts';
import { hashPassword, passwordProblem, temporaryPassword } from '../auth/password.ts';
import { generateRecoveryCode, hashRecoveryCode } from '../auth/recovery.ts';
import { Pseudo } from './auth.ts';
import { destroyOtherSessions, requireAdmin, requireAuth, type AppEnv } from '../auth/session.ts';
import { revokeAllFor } from '../mcp/access.ts';
import { RateLimiter } from '../auth/rateLimit.ts';
import { currentInvite, getInviteSettings, INVITE_LIMITS, recentInviteUses, rotateInvite, setInviteSettings } from '../auth/invite.ts';
import { examInfo } from '../progress.ts';
import { readCache } from '../sources/cache.ts';

export const admin = new Hono<AppEnv>();
admin.use('*', requireAuth);

/** Signalements : 20 par heure et par compte (au-delà, c'est du remplissage de base, pas un usage). */
const reportLimit = new RateLimiter(20, 60 * 60_000);
/**
 * L'état de traçabilité relit le catalogue entier et le cache des PDF : c'est une opération
 * d'administration, pas un tableau de bord à rafraîchir en boucle.
 */
const healthLimit = new RateLimiter(10, 10 * 60_000);

/** Code d'invitation en cours (une heure, un seul usage) et les dernières personnes entrées avec un code. */
const InviteSettingsBody = z.object({
  ttlMinutes: z.number().int().min(INVITE_LIMITS.ttlMinutes.min).max(INVITE_LIMITS.ttlMinutes.max),
  maxUses: z.number().int().min(INVITE_LIMITS.maxUses.min).max(INVITE_LIMITS.maxUses.max)
});
const inviteState = () => ({ invite: currentInvite(), settings: getInviteSettings(), limits: INVITE_LIMITS, recent: recentInviteUses() });

admin.get('/admin/invite', requireAdmin, (c) => c.json(inviteState()));
/** Règle la durée d'un code et le nombre de personnes : vaut pour les prochains codes (le code en cours ne change pas). */
admin.put('/admin/invite/settings', requireAdmin, async (c) => {
  setInviteSettings(await body(c, InviteSettingsBody));
  return c.json(inviteState());
});
/** Renouvelle tout de suite : le code en cours est invalidé ; réglages facultatifs, enregistrés pour la suite. */
admin.post('/admin/invite/rotate', requireAdmin, async (c) => {
  // Sans corps JSON, on renouvelle avec les réglages en place ; avec un corps, il est validé (une valeur hors bornes est refusée).
  const settings = (c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json') ? await body(c, InviteSettingsBody.partial()) : undefined;
  rotateInvite(settings);
  return c.json(inviteState());
});

/* Dates et formats de DS : visibles par tous, modifiables par l'administrateur. */
admin.get('/exams', (c) => c.json({ exams: catalog().subjects.map((s) => ({ subjectId: s.id, control: s.control, ...examInfo(s.id) })) }));

admin.put('/exams/:subjectId', requireAdmin, async (c) => {
  const id = c.req.param('subjectId');
  if (!catalog().subjectById.has(id)) throw new HttpError(404, 'not_found', 'Matière inconnue.');
  const b = await body(
    c,
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'date au format AAAA-MM-JJ').nullable(),
      durationMin: z.number().int().min(10).max(480).nullable(),
      format: z.string().max(200).nullable(),
      allowedDocs: z.string().max(200).nullable(),
      notes: z.string().max(1000).nullable()
    })
  );
  run(
    `INSERT INTO exams (subject_id, exam_date, duration_min, format, allowed_docs, notes, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT (subject_id) DO UPDATE SET exam_date=excluded.exam_date, duration_min=excluded.duration_min, format=excluded.format,
       allowed_docs=excluded.allowed_docs, notes=excluded.notes, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
    id, b.date, b.durationMin, b.format, b.allowedDocs, b.notes, c.get('user').id, Date.now()
  );
  return c.json({ exam: examInfo(id) });
});

/* Signalement d'erreur dans un contenu : n'importe quel étudiant. */
admin.post('/reports', async (c) => {
  const key = String(c.get('user').id);
  const wait = reportLimit.retryAfter(key);
  if (wait) throw new HttpError(429, 'rate_limited', `Trop de signalements d'affilée. Réessaie dans ${Math.ceil(wait / 60)} min.`);
  reportLimit.hit(key);
  const b = await body(c, z.object({ itemType: z.enum(['section', 'card', 'question', 'exercise']), itemId: z.string().max(200), message: z.string().trim().min(3).max(1000) }));
  run('INSERT INTO reports (user_id, item_type, item_id, message, created_at) VALUES (?,?,?,?,?)', c.get('user').id, b.itemType, b.itemId, b.message, Date.now());
  return c.json({ ok: true }, 201);
});

admin.get('/admin/reports', requireAdmin, (c) =>
  c.json({
    reports: all(
      `SELECT r.id, r.item_type AS itemType, r.item_id AS itemId, r.message, r.status, r.created_at AS createdAt, u.display_name AS author
         FROM reports r LEFT JOIN users u ON u.id = r.user_id ORDER BY (r.status = 'open') DESC, r.created_at DESC LIMIT 200`
    )
  })
);

admin.patch('/admin/reports/:id', requireAdmin, async (c) => {
  const b = await body(c, z.object({ status: z.enum(['open', 'fixed', 'dismissed']) }));
  run('UPDATE reports SET status = ? WHERE id = ?', b.status, Number(c.req.param('id')));
  return c.json({ ok: true });
});

/* ───────────── Comptes : l'accès est réservé, c'est l'administrateur qui ouvre les portes ───────────── */

const DisplayName = z.string().trim().min(1, 'prénom requis').max(60);
const Role = z.enum(['student', 'admin']);

/** Une ligne de compte, avec l'activité réelle : de quoi voir qui se sert du site. */
const USER_SELECT = `
  SELECT u.id, u.username, u.display_name, u.role, u.created_at, u.last_login_at,
         COALESCE(r.n, 0) AS reviews, COALESCE(q.n, 0) AS questions, COALESCE(x.n, 0) AS exercises,
         MAX(COALESCE(r.lastAt, 0), COALESCE(q.lastAt, 0), COALESCE(x.lastAt, 0)) AS lastAt
    FROM users u
    LEFT JOIN (SELECT user_id, COUNT(*) AS n, MAX(reviewed_at) AS lastAt FROM review_log GROUP BY user_id) r ON r.user_id = u.id
    LEFT JOIN (SELECT user_id, COUNT(*) AS n, MAX(created_at) AS lastAt FROM question_attempts GROUP BY user_id) q ON q.user_id = u.id
    LEFT JOIN (SELECT user_id, COUNT(*) AS n, MAX(created_at) AS lastAt FROM exercise_attempts GROUP BY user_id) x ON x.user_id = u.id`;

interface UserListRow {
  id: number;
  username: string;
  display_name: string;
  role: 'student' | 'admin';
  created_at: number;
  last_login_at: number | null;
  reviews: number;
  questions: number;
  exercises: number;
  lastAt: number;
}

const account = (r: UserListRow) => ({
  id: r.id,
  username: r.username,
  displayName: r.display_name,
  role: r.role,
  createdAt: r.created_at,
  lastLoginAt: r.last_login_at,
  activity: { reviews: r.reviews, questions: r.questions, exercises: r.exercises, lastAt: r.lastAt || null }
});

const accountById = (id: number): UserListRow | undefined => one<UserListRow>(`${USER_SELECT} WHERE u.id = ?`, id);
const adminCount = (): number => one<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")?.n ?? 0;

admin.get('/admin/users', requireAdmin, (c) => {
  const me = c.get('user');
  return c.json({
    users: all<UserListRow>(`${USER_SELECT} ORDER BY u.created_at`).map((r) => ({ ...account(r), isMe: r.id === me.id }))
  });
});

/** Création d'un compte : le mot de passe est fabriqué ici et affiché UNE fois à l'administrateur. */
admin.post('/admin/users', requireAdmin, async (c) => {
  const b = await body(c, z.object({ username: Pseudo, displayName: DisplayName.optional(), role: Role.default('student'), password: z.string().optional() }));
  const login = b.username.toLowerCase();
  if (one('SELECT 1 FROM users WHERE username = ?', login)) throw new HttpError(409, 'username_taken', 'Ce pseudo est déjà pris.');
  const generated = b.password ? null : temporaryPassword();
  const password = b.password ?? generated!;
  const problem = passwordProblem(password, login);
  if (problem) throw new HttpError(422, 'weak_password', problem);
  const hash = await hashPassword(password);
  const recoveryCode = generateRecoveryCode();
  const id = tx(() => {
    const r = run('INSERT INTO users (username, display_name, password_hash, recovery_hash, role, created_at) VALUES (?,?,?,?,?,?)', login, b.displayName ?? b.username, hash, hashRecoveryCode(recoveryCode), b.role, Date.now());
    run("INSERT INTO user_settings (user_id, theme) VALUES (?, 'light')", r.lastId);
    return r.lastId;
  });
  return c.json({ user: account(accountById(id)!), password, recoveryCode, generated: generated !== null }, 201);
});

/** Nouveau mot de passe provisoire : tous les appareils du compte sont déconnectés. */
admin.post('/admin/users/:id/password', requireAdmin, async (c) => {
  const id = Number(c.req.param('id'));
  if (!accountById(id)) throw new HttpError(404, 'not_found', 'Compte inconnu.');
  const password = temporaryPassword();
  run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(password), id);
  destroyOtherSessions(id, undefined);
  revokeAllFor(id);
  return c.json({ password });
});

/** Renommer un compte, ou lui donner / retirer le rôle d'administrateur. */
admin.patch('/admin/users/:id', requireAdmin, async (c) => {
  const me = c.get('user');
  const id = Number(c.req.param('id'));
  const row = accountById(id);
  if (!row) throw new HttpError(404, 'not_found', 'Compte inconnu.');
  const b = await body(c, z.object({ displayName: DisplayName.optional(), role: Role.optional() }));
  if (b.role === 'student' && row.role === 'admin') {
    if (id === me.id) throw new HttpError(422, 'self_demote', 'Tu ne peux pas retirer ton propre rôle : demande à un autre administrateur.');
    if (adminCount() <= 1) throw new HttpError(422, 'last_admin', 'Il doit rester au moins un administrateur.');
  }
  run('UPDATE users SET display_name = COALESCE(?, display_name), role = COALESCE(?, role) WHERE id = ?', b.displayName ?? null, b.role ?? null, id);
  return c.json({ user: account(accountById(id)!) });
});

/** Suppression d'un compte : progression, tentatives et sessions partent en cascade. */
admin.post('/admin/users/:id/delete', requireAdmin, async (c) => {
  const me = c.get('user');
  const id = Number(c.req.param('id'));
  const row = accountById(id);
  if (!row) throw new HttpError(404, 'not_found', 'Compte inconnu.');
  if (id === me.id) throw new HttpError(422, 'self_delete', 'Supprime ton propre compte depuis les réglages.');
  if (row.role === 'admin' && adminCount() <= 1) throw new HttpError(422, 'last_admin', 'Il doit rester au moins un administrateur.');
  run('DELETE FROM users WHERE id = ?', id);
  return c.json({ ok: true });
});

/* État de la traçabilité du contenu (rechargé à chaud). */
admin.get('/admin/content-health', requireAdmin, (c) => {
  const key = String(c.get('user').id);
  const wait = healthLimit.retryAfter(key);
  if (wait) throw new HttpError(429, 'rate_limited', `Vérification déjà lancée récemment. Réessaie dans ${Math.ceil(wait / 60)} min.`);
  healthLimit.hit(key);
  const cat = reloadCatalog();
  const { findings, coverage } = verifyCatalog(cat, readCache);
  return c.json({ findings, coverage, totals: { chapters: cat.chapters.length, questions: cat.questions.size, exercises: cat.exercises.size } });
});
