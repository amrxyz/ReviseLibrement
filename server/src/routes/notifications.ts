import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { all, one, run } from '../db.ts';
import { body, HttpError } from '../http.ts';
import { testNotice } from '../push/messages.ts';
import { notify } from '../push/send.ts';
import { getPrefs, setPrefs } from '../push/tick.ts';
import { vapidKeys } from '../push/vapid.ts';

export const notifications = new Hono<AppEnv>();
notifications.use('*', requireAuth);

/**
 * Seuls les services de notification des navigateurs sont acceptés comme destination : sans cela, un abonnement
 * forgé ferait envoyer des requêtes du serveur vers n'importe quelle adresse.
 */
const PUSH_HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /^updates\.push\.services\.mozilla\.com$/];
const Endpoint = z.string().url().max(1000).refine((u) => {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(x.hostname));
  } catch {
    return false;
  }
}, "Ce navigateur n'utilise pas un service de notification reconnu.");

const Prefs = z.object({
  reminder: z.boolean(),
  reminderHour: z.number().int().min(6).max(22),
  rank: z.boolean(),
  exam: z.boolean(),
  streak: z.boolean()
});

/** Clé publique à donner au navigateur pour qu'il s'abonne. */
notifications.get('/push/key', async (c) => c.json({ publicKey: (await vapidKeys()).publicKey }));

notifications.post('/push/subscribe', async (c) => {
  const u = c.get('user');
  const b = await body(c, z.object({ endpoint: Endpoint, keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }), userAgent: z.string().max(200).optional() }));
  // Un même appareil ne s'abonne qu'une fois : l'abonnement change de propriétaire si quelqu'un d'autre s'y connecte.
  run(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?,?,?,?,?,?)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, fails = 0`,
    u.id, b.endpoint, b.keys.p256dh, b.keys.auth, b.userAgent ?? '', Date.now()
  );
  return c.json({ ok: true }, 201);
});

notifications.post('/push/unsubscribe', async (c) => {
  const b = await body(c, z.object({ endpoint: z.string().max(1000) }));
  run('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?', b.endpoint, c.get('user').id);
  return c.json({ ok: true });
});

/** Le fil, les préférences et les appareils abonnés. */
notifications.get('/notifications', (c) => {
  const u = c.get('user');
  const items = all<{ id: number; kind: string; title: string; body: string; url: string; created_at: number; read_at: number | null }>(
    'SELECT id, kind, title, body, url, created_at, read_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 40', u.id
  );
  const unread = one<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', u.id)?.n ?? 0;
  const devices = all<{ id: number; endpoint: string; user_agent: string; created_at: number }>('SELECT id, endpoint, user_agent, created_at FROM push_subscriptions WHERE user_id = ? ORDER BY created_at', u.id);
  return c.json({
    items: items.map((i) => ({ id: i.id, kind: i.kind, title: i.title, body: i.body, url: i.url, createdAt: i.created_at, read: i.read_at !== null })),
    unread,
    prefs: getPrefs(u.id),
    devices: devices.map((d) => ({ id: d.id, endpoint: d.endpoint, userAgent: d.user_agent, createdAt: d.created_at }))
  });
});

notifications.put('/notifications/prefs', async (c) => {
  const p = await body(c, Prefs);
  setPrefs(c.get('user').id, p);
  return c.json({ prefs: getPrefs(c.get('user').id) });
});

notifications.post('/notifications/read', (c) => {
  run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', Date.now(), c.get('user').id);
  return c.json({ ok: true });
});

/** « Envoyer une notification test » : prouve que la chaîne complète marche sur cet appareil. */
notifications.post('/notifications/test', async (c) => {
  const u = c.get('user');
  const devices = one<{ n: number }>('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', u.id)?.n ?? 0;
  if (devices === 0) throw new HttpError(409, 'no_device', "Aucun appareil n'est abonné : active d'abord les notifications sur cet appareil.");
  const notice = testNotice(Date.now());
  await notify(u.id, notice);
  return c.json({ ok: true, devices });
});
