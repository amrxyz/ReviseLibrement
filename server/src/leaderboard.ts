/**
 * Classement : une compétition amicale entre les quelques étudiants qui ont accès au site.
 *
 * Le score récompense trois choses, dans cet ordre d'importance :
 *  - le volume de travail réellement abattu dans la fenêtre (questions, exercices, heures du planning faites) ;
 *  - la régularité (jours d'activité et meilleure série) — c'est elle qui fait tenir une révision espacée ;
 *  - la maîtrise : la part des exercices validés (TD, ou examens pour une matière à fiches « Réviser »), en moyenne sur les matières.
 *
 * Règle : un point gagné reste acquis. Depuis le début, le score ne baisse jamais :
 *  - les quarts d'heure cochés « faits » sont gardés (`study_credits`) même si le créneau est décoché ou supprimé ;
 *  - la série qui compte est la meilleure jamais réalisée, pas la série en cours ;
 *  - la maîtrise qui compte est la meilleure atteinte (`score_marks`), relevée à chaque calcul du classement.
 * Les fenêtres « 7 jours » et « 30 jours » ne comptent, pour le volume et les jours actifs, que ce qui date de la période.
 *
 * Chaque étudiant peut se retirer du classement depuis les réglages : on ne classe que ceux qui l'acceptent,
 * et un retrait ne montre pas les autres non plus. L'administrateur fait exception : retiré, il reste invisible
 * pour les autres, mais il voit le classement.
 */
import { catalog } from './content/catalog.ts';
import { all, one, run, tx } from './db.ts';
import { computeStats, getSettings } from './progress.ts';

export type LeaderWindow = 'week' | 'month' | 'all';

/** Durée de chaque fenêtre, en jours. `null` = depuis le premier jour. */
export const WINDOW_DAYS: Record<LeaderWindow, number | null> = { week: 7, month: 30, all: null };

/** Barème, public : il est affiché tel quel sur la page Classement. */
export const WEIGHTS = { sessionHour: 10, question: 1.5, exercise: 6, activeDay: 12, streakDay: 6, masteryMax: 300 } as const;

/** Plafond de la prime de série : au-delà de dix jours, la série ne rapporte pas davantage. */
const STREAK_CAP = 10;

const DAY = 86_400_000;

export interface LeaderMetrics {
  /** Minutes de créneaux du planning marqués « fait » dans la fenêtre (acquises : décocher ne les retire pas). */
  sessionMinutes: number;
  questions: number;
  correct: number;
  exercises: number;
  activeDays: number;
  /** Plus longue série de jours consécutifs jamais réalisée. */
  bestStreak: number;
  /** Meilleure maîtrise moyenne des matières atteinte (0..1), ou null si rien n'est encore mesurable. */
  mastery: number | null;
}

export interface LeaderRow extends LeaderMetrics {
  rank: number;
  userId: number;
  name: string;
  initials: string;
  isMe: boolean;
  score: number;
  accuracy: number | null;
  points: { volume: number; regularity: number; mastery: number };
}

export interface Leaderboard {
  window: LeaderWindow;
  /** Nombre de jours de la fenêtre, ou null pour « depuis le début ». */
  days: number | null;
  from: number;
  updatedAt: number;
  /** L'appelant s'est retiré du classement. */
  optedOut: boolean;
  /** L'appelant est administrateur et retiré du classement : il voit quand même la liste des autres (sans y figurer). */
  adminView: boolean;
  participants: number;
  me: LeaderRow | null;
  /** Les premiers du classement (20 au plus). */
  rows: LeaderRow[];
  weights: typeof WEIGHTS;
}

interface ActivityRow {
  userId: number;
  name: string;
  role: string;
  sessionMinutes: number;
  questions: number;
  correct: number;
  exercises: number;
}

interface DayRow {
  userId: number;
  day: string;
}

/** La journée d'étude commence à 4 h : réviser à 1 h du matin compte pour la veille (même règle que le reste du site). */
export function dayKey(ms: number): string {
  const d = new Date(ms - 4 * 3_600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Jours consécutifs d'activité : la série tient encore si l'étudiant a travaillé hier mais pas encore aujourd'hui. */
export function streakOf(days: Set<string>, now: number): number {
  let cursor = dayKey(now);
  if (!days.has(cursor)) cursor = dayKey(now - DAY);
  let n = 0;
  while (days.has(cursor) && n < 400) {
    n++;
    cursor = dayKey(Date.parse(`${cursor}T12:00:00`) - DAY);
  }
  return n;
}

/** La journée située `n` jours après `day` (avant, si `n` est négatif). */
const shiftDay = (day: string, n: number): string => dayKey(Date.parse(`${day}T12:00:00`) + n * DAY);

/** Plus longue suite de jours consécutifs de tout l'historique : elle ne peut que grandir. */
export function bestStreakOf(days: Set<string>): number {
  let best = 0;
  for (const first of days) {
    if (days.has(shiftDay(first, -1))) continue; // pas le début d'une suite
    let n = 1;
    while (days.has(shiftDay(first, n))) n++;
    best = Math.max(best, n);
  }
  return best;
}

/**
 * Garde les quarts d'heure d'un créneau coché « fait ». Un même quart d'heure ne compte qu'une fois (supprimer puis
 * recréer le créneau ne rapporte rien de plus). Un créneau fait que l'on déplace emporte ses quarts d'heure, sauf si
 * cela en faisait perdre : corriger une erreur ne compte pas double, et rien n'est retiré.
 */
export function creditSlot(userId: number, slotId: number, day: string, startMin: number, minutes: number): void {
  const first = startMin / 15;
  const end = (startMin + minutes) / 15;
  const held = one<{ n: number }>('SELECT COUNT(*) AS n FROM study_credits WHERE user_id = ? AND slot_id = ?', userId, slotId)!.n;
  const taken = one<{ n: number }>(
    'SELECT COUNT(*) AS n FROM study_credits WHERE user_id = ? AND day = ? AND quarter >= ? AND quarter < ? AND (slot_id IS NULL OR slot_id != ?)',
    userId, day, first, end, slotId
  )!.n;
  if (end - first - taken >= held) run('DELETE FROM study_credits WHERE user_id = ? AND slot_id = ?', userId, slotId);
  for (let q = first; q < end; q++) run('INSERT OR IGNORE INTO study_credits (user_id, day, quarter, slot_id) VALUES (?,?,?,?)', userId, day, q, slotId);
}

/** Détache d'un créneau supprimé les quarts d'heure qu'il a gagnés : ils restent acquis (son numéro peut être réattribué). */
export function releaseSlot(userId: number, slotId: number): void {
  run('UPDATE study_credits SET slot_id = NULL WHERE user_id = ? AND slot_id = ?', userId, slotId);
}

/** Moyenne des valeurs mesurables, ou null s'il n'y en a aucune. */
const average = (list: (number | null)[]): number | null => {
  const values = list.filter((v): v is number => v !== null);
  return values.length ? values.reduce((n, v) => n + v, 0) / values.length : null;
};

/** Garde la plus haute de la maîtrise déjà acquise et de celle proposée. */
function raiseMark(userId: number, current: number | null): number | null {
  const kept = one<{ mastery: number }>('SELECT mastery FROM score_marks WHERE user_id = ?', userId)?.mastery ?? null;
  if (current === null || (kept !== null && kept >= current)) return kept ?? current;
  if (current > 0) run('INSERT INTO score_marks (user_id, mastery) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET mastery = excluded.mastery', userId, current);
  return current;
}

/** Meilleure maîtrise moyenne atteinte : celle du moment (part des TD validés, par matière) comparée à celle déjà acquise. */
function bestMastery(userId: number, now: number): number | null {
  return raiseMark(userId, average([...computeStats(userId, new Date(now)).subjects.values()].map((s) => s.readiness)));
}

/**
 * La maîtrise du classement se comptait sur les QCM et la mémoire des exercices ; elle se compte désormais sur les TD.
 * Pour que personne ne perde de points au passage, on garde une fois pour chaque compte la valeur calculée à l'ancienne.
 */
function keepEarlierMastery(now: number): void {
  if (one("SELECT 1 FROM kv WHERE k = 'mastery_kept'")) return;
  // Comme juste avant la mise en ligne : sans les exercices ajoutés depuis (le journal les date), qui feraient baisser la valeur.
  const added = catalog().added;
  const wasThere = (exerciseId: string): boolean => !added?.get(`exo:${exerciseId}`);
  tx(() => {
    for (const u of all<{ id: number }>('SELECT id FROM users')) {
      raiseMark(u.id, average([...computeStats(u.id, new Date(now), wasThere).subjects.values()].map((s) => s.memory)));
    }
    run("INSERT INTO kv (k, v) VALUES ('mastery_kept', ?) ON CONFLICT (k) DO NOTHING", String(now));
  });
}

/**
 * Une matière à fiches « Réviser » mesure sa maîtrise sur les exercices d'examen, et plus sur ses TD. Comme ci-dessus,
 * on garde une fois pour chaque compte la valeur calculée sur les TD, pour que personne ne perde de points au passage.
 */
function keepTdMastery(now: number): void {
  if (one("SELECT 1 FROM kv WHERE k = 'mastery_td_kept'")) return;
  tx(() => {
    for (const u of all<{ id: number }>('SELECT id FROM users')) {
      raiseMark(u.id, average([...computeStats(u.id, new Date(now), undefined, true).subjects.values()].map((s) => s.readiness)));
    }
    run("INSERT INTO kv (k, v) VALUES ('mastery_td_kept', ?) ON CONFLICT (k) DO NOTHING", String(now));
  });
}

export function scoreOf(m: LeaderMetrics): LeaderRow['points'] & { total: number } {
  const volume = Math.round((WEIGHTS.sessionHour * m.sessionMinutes) / 60 + WEIGHTS.question * m.questions + WEIGHTS.exercise * m.exercises);
  const regularity = WEIGHTS.activeDay * m.activeDays + WEIGHTS.streakDay * Math.min(m.bestStreak, STREAK_CAP);
  const mastery = Math.round(WEIGHTS.masteryMax * (m.mastery ?? 0));
  return { volume, regularity, mastery, total: volume + regularity + mastery };
}

const initialsOf = (name: string): string =>
  name
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export const select = (window: LeaderWindow, viewerId: number, now = Date.now()): { rows: LeaderRow[]; participants: number } => {
  keepEarlierMastery(now);
  keepTdMastery(now);
  const days = WINDOW_DAYS[window];
  const from = days === null ? 0 : now - days * DAY;

  const activity = all<ActivityRow>(
    `SELECT u.id AS userId, u.display_name AS name, u.role AS role,
            COALESCE(r.n, 0) AS sessionMinutes, COALESCE(q.n, 0) AS questions, COALESCE(q.correct, 0) AS correct,
            COALESCE(x.n, 0) AS exercises
       FROM users u
       LEFT JOIN user_settings s ON s.user_id = u.id
       LEFT JOIN (SELECT user_id, COUNT(*) * 15 AS n FROM study_credits WHERE day >= ? AND day <= ? GROUP BY user_id) r ON r.user_id = u.id
       LEFT JOIN (SELECT user_id, COUNT(*) AS n, SUM(correct) AS correct FROM question_attempts WHERE created_at >= ? GROUP BY user_id) q ON q.user_id = u.id
       LEFT JOIN (SELECT user_id, COUNT(*) AS n FROM exercise_attempts WHERE created_at >= ? GROUP BY user_id) x ON x.user_id = u.id
      WHERE COALESCE(s.leaderboard_opt_out, 0) = 0
      ORDER BY u.id`,
    dayKey(from), dayKey(now), from, from
  );

  // Tous les jours d'activité de chaque participant : la fenêtre sert pour le volume, l'historique complet pour la série.
  const dayRows = all<DayRow>(
    `SELECT user_id AS userId, day FROM (
       SELECT user_id, day FROM study_credits
       UNION SELECT user_id, date(created_at / 1000 - 14400, 'unixepoch', 'localtime') FROM question_attempts
       UNION SELECT user_id, date(created_at / 1000 - 14400, 'unixepoch', 'localtime') FROM exercise_attempts
     ) GROUP BY user_id, day`
  );

  const daysByUser = new Map<number, Set<string>>();
  for (const r of dayRows) {
    const set = daysByUser.get(r.userId) ?? new Set<string>();
    set.add(r.day);
    daysByUser.set(r.userId, set);
  }

  const windowStart = dayKey(from);
  const today = dayKey(now);

  const scored = activity.map((a) => {
    const daySet = daysByUser.get(a.userId) ?? new Set<string>();
    const activeDays = [...daySet].filter((d) => d >= windowStart && d <= today).length;
    const metrics: LeaderMetrics = {
      sessionMinutes: a.sessionMinutes, questions: a.questions, correct: a.correct, exercises: a.exercises, activeDays,
      bestStreak: bestStreakOf(daySet), mastery: bestMastery(a.userId, now)
    };
    const points = scoreOf(metrics);
    const { total, ...parts } = points;
    const row: Omit<LeaderRow, 'rank'> = {
      ...metrics,
      userId: a.userId,
      name: a.name,
      initials: initialsOf(a.name),
      isMe: a.userId === viewerId,
      score: total,
      accuracy: a.questions > 0 ? a.correct / a.questions : null,
      points: parts
    };
    return row;
  });

  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'fr'));
  return { rows: scored.map((r, i) => ({ ...r, rank: i + 1 })), participants: scored.length };
};

/**
 * Classement d'une fenêtre. Le calcul est refait à chaque appel : avec les quelques comptes du site,
 * c'est instantané, et cela évite de classer des chiffres périmés.
 */
export function leaderboardData(window: LeaderWindow, viewerId: number, now = Date.now(), viewerIsAdmin = false): Leaderboard {
  const days = WINDOW_DAYS[window];
  const settings = getSettings(viewerId);
  const optedOut = settings.leaderboard_opt_out === 1;
  const base = {
    window,
    days,
    from: days === null ? 0 : now - days * DAY,
    updatedAt: now,
    weights: WEIGHTS
  };
  // L'administrateur voit toujours le classement, même retiré : il n'y figure pas (les autres ne le voient pas, il n'a pas de rang),
  // mais il peut suivre les autres. Pour tout autre compte, se retirer masque aussi la liste.
  if (optedOut && !viewerIsAdmin) return { ...base, optedOut, adminView: false, participants: 0, me: null, rows: [] };
  const { rows, participants } = select(window, viewerId, now);
  return { ...base, optedOut, adminView: optedOut, participants, me: rows.find((r) => r.isMe) ?? null, rows: rows.slice(0, 20) };
}

/** Jours d'activité d'un étudiant (clés `dayKey`) : de quoi calculer sa série avec `streakOf`. */
export function activityDays(userId: number): Set<string> {
  return new Set(
    all<{ day: string }>(
      `SELECT day FROM (
         SELECT day FROM study_credits WHERE user_id = ?
         UNION SELECT date(created_at / 1000 - 14400, 'unixepoch', 'localtime') FROM question_attempts WHERE user_id = ?
         UNION SELECT date(created_at / 1000 - 14400, 'unixepoch', 'localtime') FROM exercise_attempts WHERE user_id = ?
       )`,
      userId, userId, userId
    ).map((r) => r.day)
  );
}
