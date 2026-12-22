import { buildPushPayload } from '@block65/webcrypto-web-push';
import { all, one, run } from '../db.ts';
import { vapidKeys } from './vapid.ts';

export interface Notice {
  /** Famille : reminder, lastcall, rank, exam, streak, test… (sert d'étiquette : une notification remplace la précédente de même famille). */
  kind: string;
  /** Clé d'unicité par utilisateur : « reminder:2026-10-22 ». Une même clé n'est jamais envoyée deux fois. */
  dedupe: string;
  title: string;
  body: string;
  /** Page ouverte au toucher. */
  url?: string;
}

interface SubRow {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  fails: number;
}

/** Le transport est remplaçable : les tests n'appellent pas Apple. */
export type Transport = (endpoint: string, init: RequestInit) => Promise<{ status: number }>;
let transport: Transport = (endpoint, init) => fetch(endpoint, init);
export function setPushTransport(t: Transport | null): void {
  transport = t ?? ((endpoint, init) => fetch(endpoint, init));
}

const MAX_FAILS = 5;

/** Pousse un message sur tous les appareils abonnés d'un utilisateur ; retire ceux dont l'abonnement est mort. */
export async function pushToUser(userId: number, msg: { title: string; body: string; url?: string; tag?: string }, ttl = 6 * 3600): Promise<number> {
  const subs = all<SubRow>('SELECT id, endpoint, p256dh, auth, fails FROM push_subscriptions WHERE user_id = ?', userId);
  if (subs.length === 0) return 0;
  const vapid = await vapidKeys();
  let delivered = 0;
  for (const s of subs) {
    try {
      const payload = await buildPushPayload(
        { data: { title: msg.title, body: msg.body, url: msg.url ?? '/', tag: msg.tag ?? null }, options: { ttl, urgency: 'normal' } },
        { endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.p256dh, auth: s.auth } },
        vapid
      );
      const res = await transport(s.endpoint, payload as RequestInit);
      if (res.status >= 200 && res.status < 300) {
        delivered++;
        run('UPDATE push_subscriptions SET last_ok_at = ?, fails = 0 WHERE id = ?', Date.now(), s.id);
      } else if (res.status === 404 || res.status === 410) {
        run('DELETE FROM push_subscriptions WHERE id = ?', s.id); // l'appareil s'est désabonné
      } else if (s.fails + 1 >= MAX_FAILS) {
        run('DELETE FROM push_subscriptions WHERE id = ?', s.id);
      } else {
        run('UPDATE push_subscriptions SET fails = fails + 1 WHERE id = ?', s.id);
      }
    } catch {
      run('UPDATE push_subscriptions SET fails = fails + 1 WHERE id = ?', s.id);
    }
  }
  return delivered;
}

/**
 * Crée la notification (fil de l'application) puis la pousse sur les appareils abonnés.
 * Renvoie false si cette clé a déjà été envoyée à cet utilisateur.
 */
export async function notify(userId: number, n: Notice): Promise<boolean> {
  const r = run('INSERT OR IGNORE INTO notifications (user_id, kind, dedupe, title, body, url, created_at) VALUES (?,?,?,?,?,?,?)', userId, n.kind, n.dedupe, n.title, n.body, n.url ?? '/', Date.now());
  if (r.changes === 0) return false;
  const delivered = await pushToUser(userId, { title: n.title, body: n.body, url: n.url, tag: n.kind });
  if (delivered > 0) run('UPDATE notifications SET pushed = 1 WHERE id = ?', r.lastId);
  return true;
}

export const subscriptionCount = (userId: number): number => one<{ n: number }>('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', userId)?.n ?? 0;
