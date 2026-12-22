/**
 * Le « tic » des notifications : appelé toutes les 15 minutes (cron Cloudflare, ou minuteur du serveur Node).
 * Il décide quoi envoyer à qui, à l'heure de Paris :
 *   - rappel de révision à l'heure choisie, puis « dernière chance » pour sauver une série ;
 *   - quelqu'un te dépasse au classement (ou tu prends la tête) ;
 *   - DS à J-7, J-3, J-1 et le jour même ;
 *   - paliers de série (3, 7, 14, 30… jours).
 * Rien n'est envoyé la nuit (avant 8 h et après 22 h), et chaque message n'est envoyé qu'une fois (clé `dedupe`).
 */
import { catalog } from '../content/catalog.ts';
import { all, one, run } from '../db.ts';
import { activityDays, select, streakOf } from '../leaderboard.ts';
import { computeStats, examInfo } from '../progress.ts';
import { examNotice, lastCallNotice, leadNotice, overtakenNotice, reminderNotice, streakNotice } from './messages.ts';
import { notify } from './send.ts';

export interface NotificationPrefs {
  reminder: boolean;
  reminderHour: number;
  rank: boolean;
  exam: boolean;
  streak: boolean;
}

export const DEFAULT_PREFS: NotificationPrefs = { reminder: true, reminderHour: 18, rank: true, exam: true, streak: true };

export function getPrefs(userId: number): NotificationPrefs {
  const r = one<{ reminder: number; reminder_hour: number; rank: number; exam: number; streak: number }>('SELECT reminder, reminder_hour, rank, exam, streak FROM notification_prefs WHERE user_id = ?', userId);
  return r ? { reminder: r.reminder === 1, reminderHour: r.reminder_hour, rank: r.rank === 1, exam: r.exam === 1, streak: r.streak === 1 } : { ...DEFAULT_PREFS };
}

export function setPrefs(userId: number, p: NotificationPrefs): void {
  run(
    `INSERT INTO notification_prefs (user_id, reminder, reminder_hour, rank, exam, streak) VALUES (?,?,?,?,?,?)
     ON CONFLICT (user_id) DO UPDATE SET reminder = excluded.reminder, reminder_hour = excluded.reminder_hour, rank = excluded.rank, exam = excluded.exam, streak = excluded.streak`,
    userId, p.reminder ? 1 : 0, p.reminderHour, p.rank ? 1 : 0, p.exam ? 1 : 0, p.streak ? 1 : 0
  );
}

/** Date, heure et minuit de Paris : tout le monde révise en France, les heures de rappel s'entendent à l'heure de Paris. */
export function parisClock(ms: number): { date: string; hour: number; midnight: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  const offset = asUtc - Math.floor(ms / 1000) * 1000;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: +parts.hour!, midnight: Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, 0, 0, 0) - offset };
}

/** Nombre de jours entre deux dates `AAAA-MM-JJ` (b − a). */
export function daysBetween(a: string, b: string): number | null {
  const x = Date.parse(`${a}T00:00:00Z`);
  const y = Date.parse(`${b}T00:00:00Z`);
  return Number.isFinite(x) && Number.isFinite(y) ? Math.round((y - x) / 86_400_000) : null;
}

/** Heures où l'on peut déranger quelqu'un. */
const AWAKE = (hour: number): boolean => hour >= 8 && hour <= 21;

const STREAK_MILESTONES = new Set([3, 7, 14, 30, 50, 100]);

const workedSince = (userId: number, since: number): boolean =>
  !!one('SELECT 1 FROM question_attempts WHERE user_id = ? AND created_at >= ? UNION ALL SELECT 1 FROM exercise_attempts WHERE user_id = ? AND created_at >= ? LIMIT 1', userId, since, userId, since);

export interface TickReport { sent: number; users: number }

export async function runNotificationTick(now = Date.now()): Promise<TickReport> {
  const clock = parisClock(now);
  let sent = 0;
  const send = async (userId: number, n: Parameters<typeof notify>[1]): Promise<void> => {
    if (await notify(userId, n)) sent++;
  };
  const users = all<{ id: number }>('SELECT id FROM users');
  if (!AWAKE(clock.hour)) return { sent: 0, users: users.length };

  const cat = catalog();
  const seed = Number(clock.date.replaceAll('-', ''));

  /* Rappels, séries, DS : une décision par utilisateur */
  for (const { id } of users) {
    const prefs = getPrefs(id);
    const worked = workedSince(id, clock.midnight);
    const streak = streakOf(activityDays(id), now);

    if (prefs.reminder && !worked) {
      if (clock.hour === prefs.reminderHour) await send(id, reminderNotice(clock.date, streak, seed + id));
      else if (streak >= 2 && prefs.reminderHour + 3 <= 21 && clock.hour === prefs.reminderHour + 3) await send(id, lastCallNotice(clock.date, streak));
    }
    if (prefs.streak && worked && STREAK_MILESTONES.has(streak)) await send(id, streakNotice(streak));

    if (prefs.exam) {
      let stats: ReturnType<typeof computeStats> | null = null;
      for (const s of cat.subjects) {
        const date = examInfo(s.id, new Date(now)).date;
        const left = date ? daysBetween(clock.date, date.slice(0, 10)) : null;
        if (left === null || ![7, 3, 1, 0].includes(left)) continue;
        stats ??= computeStats(id, new Date(now));
        await send(id, examNotice({ id: s.id, name: s.short || s.name }, left, stats.subjects.get(s.id)?.readiness ?? null));
      }
    }
  }

  /* Classement : on compare l'ordre actuel au dernier relevé fait de jour */
  const { rows } = select('all', 0, now);
  const snapshotRow = one<{ v: string }>("SELECT v FROM kv WHERE k = 'rank_snapshot_all'");
  const prev: Record<string, number> | null = snapshotRow ? (JSON.parse(snapshotRow.v) as Record<string, number>) : null;
  if (prev && rows.length >= 2) {
    for (const me of rows) {
      const before = prev[me.userId];
      if (before === undefined || !getPrefs(me.userId).rank) continue;
      const today = one<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND kind = 'rank' AND created_at >= ?", me.userId, clock.midnight)?.n ?? 0;
      if (today >= 3) continue;
      if (me.rank > before) {
        // Ceux qui étaient derrière toi et te devancent maintenant : on nomme celui qui a le mieux progressé.
        const by = rows.filter((o) => prev[o.userId] !== undefined && prev[o.userId]! > before && o.rank < me.rank).sort((a, b) => a.rank - b.rank)[0];
        if (by) await send(me.userId, overtakenNotice(clock.date, { userId: by.userId, name: by.name }, me.rank));
      } else if (me.rank === 1 && before > 1) {
        await send(me.userId, leadNotice(clock.date));
      }
    }
  }
  run("INSERT INTO kv (k, v) VALUES ('rank_snapshot_all', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", JSON.stringify(Object.fromEntries(rows.map((r) => [r.userId, r.rank]))));

  /* Ménage : le fil ne garde que deux mois */
  run('DELETE FROM notifications WHERE created_at < ?', now - 60 * 86_400_000);
  return { sent, users: users.length };
}
