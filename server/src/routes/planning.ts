/**
 * Planning de la semaine : l'étudiant y case ses créneaux de révision (matière, heure, durée, objectif),
 * les coche quand ils sont faits, et voit en regard le temps conseillé par matière jusqu'aux partiels.
 *
 * Les jours sont des dates locales « AAAA-MM-JJ » et les heures des minutes depuis minuit : aucun fuseau
 * horaire ne vient décaler un créneau d'un jour à l'autre. Les créneaux sont privés (jamais montrés aux autres) ;
 * seules les heures faites comptent, en nombre, dans le classement, et elles y restent acquises.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { config } from '../config.ts';
import { catalog } from '../content/catalog.ts';
import { all, one, run, tx } from '../db.ts';
import { body, HttpError } from '../http.ts';
import { creditSlot, releaseSlot } from '../leaderboard.ts';
import { buildPlan, examInfo } from '../progress.ts';

export const planning = new Hono<AppEnv>();
planning.use('*', requireAuth);

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const Day = z.string().regex(DAY_RE);

/** Arithmétique de dates sur des jours civils (en UTC pour ignorer les changements d'heure). */
export const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const mondayOf = (day: string): string => {
  const d = new Date(`${day}T00:00:00Z`);
  return addDays(day, -((d.getUTCDay() + 6) % 7));
};
const todayLocal = (now = new Date()): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

interface SlotRow { id: number; subject_id: string; day: string; start_min: number; minutes: number; note: string | null; done: number }
const toSlot = (r: SlotRow) => ({ id: r.id, subjectId: r.subject_id, day: r.day, startMin: r.start_min, minutes: r.minutes, note: r.note, done: r.done === 1 });

/** Un créneau tient dans la journée (de 6 h à minuit), au quart d'heure. */
const SlotInput = z.object({
  subjectId: z.string().min(1).max(40),
  day: Day,
  startMin: z.number().int().min(360).max(1425).refine((v) => v % 15 === 0, 'au quart d’heure'),
  minutes: z.number().int().min(15).max(480).refine((v) => v % 15 === 0, 'au quart d’heure'),
  note: z.string().trim().max(200).nullable().optional()
});

function checkSlot(userId: number, s: { subjectId: string; day: string; startMin: number; minutes: number }, ignoreId: number | null): void {
  if (!catalog().subjectById.has(s.subjectId)) throw new HttpError(422, 'unknown_subject', 'Matière inconnue.');
  if (s.startMin + s.minutes > 24 * 60) throw new HttpError(422, 'too_late', 'Le créneau doit finir avant minuit.');
  const clash = one<{ id: number }>(
    'SELECT id FROM study_slots WHERE user_id = ? AND day = ? AND id != ? AND start_min < ? AND start_min + minutes > ?',
    userId, s.day, ignoreId ?? -1, s.startMin + s.minutes, s.startMin
  );
  if (clash) throw new HttpError(409, 'overlap', 'Ce créneau en chevauche un autre ce jour-là.');
}

/** Un créneau ne peut être coché « fait » qu'une fois commencé. */
function started(day: string, startMin: number, now = new Date()): boolean {
  const today = todayLocal(now);
  if (day !== today) return day < today;
  return startMin <= now.getHours() * 60 + now.getMinutes();
}

planning.get('/planning', (c) => {
  const u = c.get('user');
  const now = new Date();
  const today = todayLocal(now);
  const asked = c.req.query('week');
  const week = mondayOf(asked && DAY_RE.test(asked) ? asked : today);
  const end = addDays(week, 6);
  const cat = catalog();

  const slots = all<SlotRow>('SELECT id, subject_id, day, start_min, minutes, note, done FROM study_slots WHERE user_id = ? AND day >= ? AND day <= ? ORDER BY day, start_min', u.id, week, end).map(toSlot);

  // Temps conseillé : le plan quotidien (coefficients × points faibles × proximité des DS) ramené à la semaine.
  const plan = buildPlan(u.id, now);
  const targets = plan.subjects
    .filter((s) => s.minutes > 0)
    .map((s) => ({ subjectId: s.subjectId, minutes: Math.round((s.minutes * 7) / 15) * 15 }))
    .sort((a, b) => b.minutes - a.minutes);

  const exams = cat.subjects
    .map((s) => ({ subjectId: s.id, date: examInfo(s.id, now).date }))
    .filter((e): e is { subjectId: string; date: string } => !!e.date)
    .map((e) => ({ subjectId: e.subjectId, day: e.date.slice(0, 10) }));

  const partiels = config.partielsStart;
  const daysLeft = daysBetween(today, partiels);
  return c.json({
    week,
    today,
    days: Array.from({ length: 7 }, (_, i) => addDays(week, i)),
    slots,
    targets,
    exams,
    partiels: { start: partiels, daysLeft, weeksLeft: Math.max(0, Math.ceil(daysLeft / 7)), weekOf: mondayOf(partiels) },
    budgetMinutes: plan.budgetMinutes * 7
  });
});

planning.post('/planning/slots', async (c) => {
  const u = c.get('user');
  const b = await body(c, SlotInput);
  checkSlot(u.id, b, null);
  const t = Date.now();
  const r = run('INSERT INTO study_slots (user_id, subject_id, day, start_min, minutes, note, done, created_at, updated_at) VALUES (?,?,?,?,?,?,0,?,?)', u.id, b.subjectId, b.day, b.startMin, b.minutes, b.note || null, t, t);
  return c.json({ slot: toSlot(one<SlotRow>('SELECT * FROM study_slots WHERE id = ?', r.lastId)!) }, 201);
});

planning.patch('/planning/slots/:id', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const cur = one<SlotRow>('SELECT id, subject_id, day, start_min, minutes, note, done FROM study_slots WHERE id = ? AND user_id = ?', id, u.id);
  if (!cur) throw new HttpError(404, 'not_found', 'Créneau introuvable.');
  const b = await body(c, SlotInput.partial().extend({ done: z.boolean().optional() }));
  const next = {
    subjectId: b.subjectId ?? cur.subject_id,
    day: b.day ?? cur.day,
    startMin: b.startMin ?? cur.start_min,
    minutes: b.minutes ?? cur.minutes,
    note: b.note === undefined ? cur.note : b.note || null,
    done: b.done ?? cur.done === 1
  };
  checkSlot(u.id, next, id);
  if (next.done && !started(next.day, next.startMin)) throw new HttpError(422, 'not_started', 'Un créneau à venir ne peut pas encore être marqué comme fait.');
  tx(() => {
    run('UPDATE study_slots SET subject_id = ?, day = ?, start_min = ?, minutes = ?, note = ?, done = ?, updated_at = ? WHERE id = ?', next.subjectId, next.day, next.startMin, next.minutes, next.note, next.done ? 1 : 0, Date.now(), id);
    // Les heures faites sont acquises au classement : décocher ou supprimer le créneau ensuite ne les retire pas.
    if (next.done) creditSlot(u.id, id, next.day, next.startMin, next.minutes);
  });
  return c.json({ slot: toSlot(one<SlotRow>('SELECT * FROM study_slots WHERE id = ?', id)!) });
});

planning.post('/planning/slots/:id/delete', (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  tx(() => {
    const r = run('DELETE FROM study_slots WHERE id = ? AND user_id = ?', id, u.id);
    if (!r.changes) throw new HttpError(404, 'not_found', 'Créneau introuvable.');
    releaseSlot(u.id, id);
  });
  return c.json({ ok: true });
});

/** Recopie les créneaux d'une semaine sur une autre (sans les cases « fait »), en sautant ceux qui chevaucheraient. */
planning.post('/planning/copy-week', async (c) => {
  const u = c.get('user');
  const b = await body(c, z.object({ from: Day, to: Day }));
  const from = mondayOf(b.from), to = mondayOf(b.to);
  if (from === to) throw new HttpError(422, 'same_week', 'Choisis deux semaines différentes.');
  const src = all<SlotRow>('SELECT id, subject_id, day, start_min, minutes, note, done FROM study_slots WHERE user_id = ? AND day >= ? AND day <= ? ORDER BY day, start_min', u.id, from, addDays(from, 6));
  const shift = daysBetween(from, to);
  let copied = 0, skipped = 0;
  tx(() => {
    for (const s of src) {
      const slot = { subjectId: s.subject_id, day: addDays(s.day, shift), startMin: s.start_min, minutes: s.minutes };
      try {
        checkSlot(u.id, slot, null);
      } catch {
        skipped++;
        continue;
      }
      const t = Date.now();
      run('INSERT INTO study_slots (user_id, subject_id, day, start_min, minutes, note, done, created_at, updated_at) VALUES (?,?,?,?,?,?,0,?,?)', u.id, slot.subjectId, slot.day, slot.startMin, slot.minutes, s.note, t, t);
      copied++;
    }
  });
  return c.json({ copied, skipped });
});
