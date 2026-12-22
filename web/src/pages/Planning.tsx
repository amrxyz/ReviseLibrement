import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type ExamRow, type PlanningWeek, type StudySlot, type SubjectSummary } from '../api';
import { useAuth } from '../auth';
import { useExams, usePlanning, useSubjects } from '../hooks';
import { clockLabel, controlLabel, countdown, hoursLabel, longDate, subjStyle } from '../lib';
import { Icon } from '../components/Icon';
import { Empty, ErrorNote, Notice, Spinner, SubjectTag } from '../components/ui';

/** Plage horaire affichée : de 8 h à 22 h, élargie si un créneau en sort. */
const DEFAULT_FROM = 8, DEFAULT_TO = 22;
const HOUR_PX = 46;
const DAY_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const DAY_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const DURATIONS = [30, 45, 60, 90, 120, 150, 180, 240];

const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dayNum = (day: string) => Number(day.slice(8, 10));
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const monthOf = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1]!;

/** Le créneau en cours d'édition : un nouveau (sans id) ou un existant. */
type Draft = { id?: number; subjectId: string; day: string; startMin: number; minutes: number; note: string; done: boolean };

/** La matière du dernier créneau ajouté : un confort par appareil, gardé dans le navigateur (jamais indispensable). */
const LAST_SUBJECT_KEY = 'rv_planning_last_subject';
function readLastSubject(): string {
  try {
    return window.localStorage.getItem(LAST_SUBJECT_KEY) ?? '';
  } catch {
    return '';
  }
}
function saveLastSubject(id: string): void {
  try {
    window.localStorage.setItem(LAST_SUBJECT_KEY, id);
  } catch {
    /* stockage indisponible : la matière sera simplement reproposée par défaut */
  }
}

export function PlanningPage() {
  const [week, setWeek] = useState<string | undefined>(undefined);
  const planning = usePlanning(week);
  const subjects = useSubjects();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [lastSubject, setLastSubject] = useState<string>(readLastSubject);
  /** Téléphone : le jour affiché (vue « Jour ») et le choix Jour / Semaine. */
  const [picked, setPicked] = useState<string | null>(null);
  const [view, setView] = useState<'day' | 'week'>('day');
  const location = useLocation();

  useEffect(() => {
    if (location.hash === '#ds') document.getElementById('ds')?.scrollIntoView({ block: 'start' });
  }, [location.hash, planning.isSuccess]);

  if (planning.isLoading || subjects.isLoading) return <div className="page"><Spinner /></div>;
  if (planning.error || subjects.error || !planning.data || !subjects.data) return <div className="page"><ErrorNote error={planning.error ?? subjects.error} /></div>;

  const p = planning.data;
  const all = subjects.data;
  const byId = new Map(all.map((s) => [s.id, s]));
  const studied = all.filter((s) => s.mine && s.stats.counts.chapters > 0);
  const choices = studied.length ? studied : all;
  // La matière du dernier créneau ajouté est proposée d'abord pour le suivant (on enchaîne souvent plusieurs séances de la même matière).
  const remembered = lastSubject && choices.some((s) => s.id === lastSubject) ? lastSubject : '';
  const firstSubject = remembered || (p.targets[0]?.subjectId ?? studied[0]?.id ?? all[0]?.id ?? '');
  const isCurrent = p.week <= p.today && p.today <= addDays(p.week, 6);
  const partielsWeek = p.week === p.partiels.weekOf;
  const afterPartiels = p.week > p.partiels.weekOf;

  const newDraft = (day: string, startMin = 18 * 60, subjectId = firstSubject): void =>
    setDraft({ subjectId, day, startMin, minutes: 90, note: '', done: false });

  return (
    <div className="page planning">
      <header className="page__head">
        <div>
          <h1>Planning</h1>
          <p className="page__lede">
            {p.partiels.daysLeft > 0 ? (
              <>
                <strong className="planning__count mono">J-{p.partiels.daysLeft}</strong> avant les examens · <strong>{longDate(p.partiels.start)}</strong>
              </>
            ) : (
              <>Les examens ont commencé le <strong>{longDate(p.partiels.start)}</strong>. Courage !</>
            )}
          </p>
        </div>
        <div className="page__actions">
          <button className="btn btn--primary btn--lg" onClick={() => newDraft(isCurrent ? p.today : p.week)}><Icon name="plus" />Ajouter un créneau</button>
        </div>
      </header>

      <WeekBar p={p} onWeek={setWeek} isCurrent={isCurrent} />

      {partielsWeek && <Notice tone="red" title="Semaine des examens">Les épreuves commencent le {longDate(p.partiels.start)} : garde des créneaux courts pour relire tes fiches la veille de chaque épreuve.</Notice>}
      {afterPartiels && <Notice tone="amber" title="Après le début des examens">Cette semaine tombe pendant ou après les examens.</Notice>}

      <div className="planning__layout">
        <section className="sheet planning__board" data-view={view} aria-label={`Semaine du ${longDate(p.week)}`}>
          <div className="segmented planning__view" role="group" aria-label="Affichage du planning">
            <button type="button" aria-pressed={view === 'day'} onClick={() => setView('day')}>Jour</button>
            <button type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>Semaine</button>
          </div>
          <WeekGrid p={p} byId={byId} onNew={newDraft} onOpen={(s) => setDraft({ ...s, note: s.note ?? '' })} />
          <DayView
            p={p}
            byId={byId}
            onNew={newDraft}
            onOpen={(s) => setDraft({ ...s, note: s.note ?? '' })}
            day={picked && p.days.includes(picked) ? picked : p.days.includes(p.today) ? p.today : p.days[0]!}
            onDay={setPicked}
            onShiftWeek={(n) => setWeek(addDays(p.week, 7 * n))}
          />
          <DayList p={p} byId={byId} onNew={newDraft} onOpen={(s) => setDraft({ ...s, note: s.note ?? '' })} />
        </section>
        <Targets p={p} byId={byId} onPick={(subjectId) => newDraft(isCurrent ? p.today : p.week, 18 * 60, subjectId)} />
      </div>

      <ExamCalendar />

      {draft && (
        <SlotDialog
          draft={draft}
          p={p}
          subjects={choices}
          onClose={() => setDraft(null)}
          onAdded={(subjectId) => {
            setLastSubject(subjectId);
            saveLastSubject(subjectId);
          }}
        />
      )}
    </div>
  );
}

/* ───────────── Barre de semaine : navigation, totaux, recopie ───────────── */

function WeekBar({ p, onWeek, isCurrent }: { p: PlanningWeek; onWeek: (w: string | undefined) => void; isCurrent: boolean }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const planned = p.slots.reduce((n, s) => n + s.minutes, 0);
  const done = p.slots.filter((s) => s.done).reduce((n, s) => n + s.minutes, 0);
  const end = addDays(p.week, 6);
  const copy = useMutation({
    mutationFn: () => api.post<{ copied: number; skipped: number }>('/planning/copy-week', { from: addDays(p.week, -7), to: p.week }),
    onSuccess: (r) => {
      setMsg(r.copied ? `${r.copied} créneau${r.copied > 1 ? 'x' : ''} recopié${r.copied > 1 ? 's' : ''}${r.skipped ? `, ${r.skipped} ignoré${r.skipped > 1 ? 's' : ''} (chevauchement)` : ''}.` : 'La semaine précédente est vide : rien à recopier.');
      void qc.invalidateQueries({ queryKey: ['planning'] });
    },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : 'Recopie impossible.')
  });
  useEffect(() => setMsg(null), [p.week]);

  return (
    <div className="planning__bar sheet">
      <div className="planning__nav">
        <button className="btn btn--quiet btn--icon" onClick={() => onWeek(addDays(p.week, -7))} aria-label="Semaine précédente"><Icon name="chevronLeft" /></button>
        <strong className="planning__range">
          {dayNum(p.week)} {monthOf(p.week)} – {dayNum(end)} {monthOf(end)}
        </strong>
        <button className="btn btn--quiet btn--icon" onClick={() => onWeek(addDays(p.week, 7))} aria-label="Semaine suivante"><Icon name="chevronRight" /></button>
        {!isCurrent && <button className="btn btn--sm" onClick={() => onWeek(undefined)}>Cette semaine</button>}
        {p.week !== p.partiels.weekOf && p.partiels.daysLeft > 0 && <button className="btn btn--sm btn--quiet" onClick={() => onWeek(p.partiels.weekOf)}>Semaine des examens</button>}
      </div>
      <div className="planning__totals">
        <span><Icon name="clock" /> <span className="mono">{hoursLabel(planned)}</span> prévues</span>
        <span className="planning__done"><Icon name="check" /> <span className="mono">{hoursLabel(done)}</span> faites</span>
        <button className="btn btn--sm btn--quiet" onClick={() => copy.mutate()} disabled={copy.isPending} title="Recopie les créneaux de la semaine précédente sur celle-ci">
          <Icon name="copy" />Reprendre la semaine précédente
        </button>
      </div>
      {msg && <p className="planning__msg muted" role="status">{msg}</p>}
    </div>
  );
}

/* ───────────── Grille de la semaine (écrans larges) ───────────── */

interface BoardProps {
  p: PlanningWeek;
  byId: Map<string, SubjectSummary>;
  onNew: (day: string, startMin?: number) => void;
  onOpen: (s: StudySlot) => void;
}

function WeekGrid({ p, byId, onNew, onOpen }: BoardProps) {
  const from = Math.min(DEFAULT_FROM, ...p.slots.map((s) => Math.floor(s.startMin / 60)));
  const to = Math.max(DEFAULT_TO, ...p.slots.map((s) => Math.ceil((s.startMin + s.minutes) / 60)));
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const examsByDay = groupExams(p);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  return (
    <div className="wgrid" style={{ ['--hour' as string]: `${HOUR_PX}px`, ['--rows' as string]: hours.length }}>
      <div className="wgrid__corner" aria-hidden />
      {p.days.map((d, i) => (
        <div key={d} className={`wgrid__head${d === p.today ? ' is-today' : ''}${d === p.partiels.start ? ' is-partiels' : ''}`}>
          <span className="wgrid__dname">{DAY_SHORT[i]}</span>
          <span className="wgrid__dnum mono">{dayNum(d)}</span>
          {d === p.partiels.start && <span className="wgrid__flag">Examens</span>}
          {(examsByDay.get(d) ?? []).map((sid) => <span key={sid} className="wgrid__exam subj" style={byId.get(sid) ? subjStyle(byId.get(sid)!.color) : undefined}>DS {byId.get(sid)?.short ?? sid}</span>)}
        </div>
      ))}
      <div className="wgrid__hours" aria-hidden>
        {hours.map((h) => <span key={h} className="mono">{h} h</span>)}
      </div>
      {p.days.map((d) => {
        const slots = p.slots.filter((s) => s.day === d);
        return (
          <div
            key={d}
            className={`wgrid__col${d === p.today ? ' is-today' : ''}${d < p.today ? ' is-past' : ''}`}
            onClick={(e) => {
              if (e.target !== e.currentTarget) return;
              const y = e.nativeEvent.offsetY;
              const start = Math.max(6 * 60, Math.min(22 * 60 + 30, from * 60 + Math.floor(y / HOUR_PX * 2) * 30));
              onNew(d, start);
            }}
            title="Cliquer pour ajouter un créneau"
          >
            {d === p.today && nowMin >= from * 60 && nowMin <= to * 60 && <span className="wgrid__now" style={{ top: ((nowMin - from * 60) / 60) * HOUR_PX }} aria-hidden />}
            {slots.map((s) => {
              const subj = byId.get(s.subjectId);
              return (
                <button
                  key={s.id}
                  className={`wslot subj${s.done ? ' is-done' : ''}${s.minutes <= 45 ? ' is-short' : ''}`}
                  style={{ ...(subj ? subjStyle(subj.color) : {}), top: ((s.startMin - from * 60) / 60) * HOUR_PX, height: (s.minutes / 60) * HOUR_PX - 3 }}
                  onClick={() => onOpen(s)}
                  aria-label={`${subj?.name ?? s.subjectId}, ${clockLabel(s.startMin)} à ${clockLabel(s.startMin + s.minutes)}${s.done ? ', fait' : ''}`}
                >
                  <span className="wslot__top">
                    <strong>{subj?.short ?? s.subjectId}</strong>
                    {s.done && <Icon name="check" />}
                  </span>
                  <span className="wslot__time mono">{clockLabel(s.startMin)}–{clockLabel(s.startMin + s.minutes)}</span>
                  {s.note && <span className="wslot__note">{s.note}</span>}
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/* ───────────── Vue par jour (téléphone) ───────────── */

const PHONE_HOUR_PX = 64;

/**
 * Un jour à la fois, comme dans l'app Calendrier : une bande de sept pastilles pour choisir le jour, puis la journée heure par heure.
 * On glisse le doigt à gauche ou à droite pour changer de jour (au-delà de dimanche ou de lundi, on change de semaine).
 */
function DayView({ p, byId, onNew, onOpen, day, onDay, onShiftWeek }: BoardProps & { day: string; onDay: (d: string) => void; onShiftWeek: (n: number) => void }) {
  const idx = Math.max(0, p.days.indexOf(day));
  const slots = p.slots.filter((s) => s.day === day).sort((a, b) => a.startMin - b.startMin);
  const from = Math.min(DEFAULT_FROM, ...slots.map((s) => Math.floor(s.startMin / 60)));
  const to = Math.max(DEFAULT_TO, ...slots.map((s) => Math.ceil((s.startMin + s.minutes) / 60)));
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const examsByDay = groupExams(p);
  const exams = examsByDay.get(day) ?? [];
  const planned = slots.reduce((n, s) => n + s.minutes, 0);
  const done = slots.filter((s) => s.done).reduce((n, s) => n + s.minutes, 0);
  const [dir, setDir] = useState<'next' | 'prev' | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const go = (n: number): void => {
    const target = idx + n;
    setDir(n > 0 ? 'next' : 'prev');
    if (target < 0) {
      onDay(addDays(p.week, -1));
      onShiftWeek(-1);
    } else if (target > 6) {
      onDay(addDays(p.week, 7));
      onShiftWeek(1);
    } else onDay(p.days[target]!);
  };

  // Glisser pour changer de jour : un geste surtout horizontal, assez long.
  const start = useRef<{ x: number; y: number } | null>(null);
  const onTouchEnd = (e: React.TouchEvent): void => {
    const t = e.changedTouches[0];
    const from0 = start.current;
    start.current = null;
    if (!from0 || !t) return;
    const dx = t.clientX - from0.x;
    const dy = t.clientY - from0.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) go(dx < 0 ? 1 : -1);
  };

  return (
    <div className="dview">
      <div className="dview__strip" role="group" aria-label="Jours de la semaine">
        {p.days.map((d, i) => {
          const dots = [...new Set(p.slots.filter((s) => s.day === d).map((s) => s.subjectId))].slice(0, 3);
          return (
            <button key={d} type="button" className={`dview__day${d === p.today ? ' is-today' : ''}`} aria-pressed={d === day} onClick={() => { setDir(i > idx ? 'next' : 'prev'); onDay(d); }} aria-label={`${DAY_NAMES[i]} ${dayNum(d)}`}>
              <span className="dview__dname">{DAY_SHORT[i]!.slice(0, 1)}</span>
              <span className="dview__dnum mono">{dayNum(d)}</span>
              <span className="dview__dots" aria-hidden>
                {dots.map((sid) => <i key={sid} className="subj" style={byId.get(sid) ? subjStyle(byId.get(sid)!.color) : undefined} />)}
              </span>
            </button>
          );
        })}
      </div>

      <div className="dview__head">
        <div>
          <h3 className="dview__title">{DAY_NAMES[idx]} {dayNum(day)} {monthOf(day)}{day === p.today ? ' · aujourd’hui' : ''}</h3>
          <p className="dview__sub faint">
            {planned > 0 ? <><span className="mono">{hoursLabel(planned)}</span> prévues{done > 0 && <> · <span className="mono">{hoursLabel(done)}</span> faites</>}</> : 'Rien de prévu'}
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={() => onNew(day)}><Icon name="plus" />Créneau</button>
      </div>
      {(day === p.partiels.start || exams.length > 0) && (
        <p className="dview__flags">
          {day === p.partiels.start && <span className="wgrid__flag">Début des examens</span>}
          {exams.map((sid) => <span key={sid} className="wgrid__exam subj" style={byId.get(sid) ? subjStyle(byId.get(sid)!.color) : undefined}>DS {byId.get(sid)?.short ?? sid}</span>)}
        </p>
      )}

      <div
        key={day}
        className={`dview__body${dir ? ` is-${dir}` : ''}`}
        style={{ ['--hour' as string]: `${PHONE_HOUR_PX}px`, ['--rows' as string]: hours.length }}
        onTouchStart={(e) => { start.current = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY }; }}
        onTouchEnd={onTouchEnd}
      >
        <div className="dview__hours" aria-hidden>
          {hours.map((h) => <span key={h} className="mono">{h} h</span>)}
        </div>
        <div
          className="dview__col"
          onClick={(e) => {
            if (e.target !== e.currentTarget) return;
            const y = e.nativeEvent.offsetY;
            onNew(day, Math.max(6 * 60, Math.min(22 * 60 + 30, from * 60 + Math.floor((y / PHONE_HOUR_PX) * 2) * 30)));
          }}
        >
          {day === p.today && nowMin >= from * 60 && nowMin <= to * 60 && <span className="wgrid__now" style={{ top: ((nowMin - from * 60) / 60) * PHONE_HOUR_PX }} aria-hidden />}
          {slots.map((s) => {
            const subj = byId.get(s.subjectId);
            return (
              <button
                key={s.id}
                type="button"
                className={`wslot wslot--phone subj${s.done ? ' is-done' : ''}${s.minutes <= 45 ? ' is-short' : ''}`}
                style={{ ...(subj ? subjStyle(subj.color) : {}), top: ((s.startMin - from * 60) / 60) * PHONE_HOUR_PX, height: (s.minutes / 60) * PHONE_HOUR_PX - 3 }}
                onClick={() => onOpen(s)}
                aria-label={`${subj?.name ?? s.subjectId}, ${clockLabel(s.startMin)} à ${clockLabel(s.startMin + s.minutes)}${s.done ? ', fait' : ''}`}
              >
                <span className="wslot__top">
                  <strong>{subj?.name ?? s.subjectId}</strong>
                  {s.done && <Icon name="check" />}
                </span>
                <span className="wslot__time mono">{clockLabel(s.startMin)}–{clockLabel(s.startMin + s.minutes)}</span>
                {s.note && <span className="wslot__note">{s.note}</span>}
              </button>
            );
          })}
          {slots.length === 0 && <p className="dview__empty faint">Journée libre : touche l’agenda pour ajouter un créneau.</p>}
        </div>
      </div>
    </div>
  );
}

/* ───────────── Liste par jour (téléphone) ───────────── */

function DayList({ p, byId, onNew, onOpen }: BoardProps) {
  const examsByDay = groupExams(p);
  return (
    <ol className="wlist">
      {p.days.map((d, i) => {
        const slots = p.slots.filter((s) => s.day === d);
        return (
          <li key={d} className={`wlist__day${d === p.today ? ' is-today' : ''}`}>
            <div className="wlist__head">
              <strong>{DAY_NAMES[i]} {dayNum(d)} {monthOf(d)}</strong>
              {d === p.partiels.start && <span className="wgrid__flag">Examens</span>}
              {(examsByDay.get(d) ?? []).map((sid) => <span key={sid} className="wgrid__exam subj" style={byId.get(sid) ? subjStyle(byId.get(sid)!.color) : undefined}>DS {byId.get(sid)?.short ?? sid}</span>)}
              <button className="btn btn--sm btn--quiet" onClick={() => onNew(d)} aria-label={`Ajouter un créneau le ${DAY_NAMES[i]}`}><Icon name="plus" /></button>
            </div>
            {slots.length > 0 ? (
              <ul className="wlist__slots">
                {slots.map((s) => {
                  const subj = byId.get(s.subjectId);
                  return (
                    <li key={s.id}>
                      <button className={`wlist__slot subj${s.done ? ' is-done' : ''}`} style={subj ? subjStyle(subj.color) : undefined} onClick={() => onOpen(s)}>
                        <span className="mono">{clockLabel(s.startMin)}–{clockLabel(s.startMin + s.minutes)}</span>
                        <strong>{subj?.short ?? s.subjectId}</strong>
                        <span className="faint">{s.note}</span>
                        {s.done && <Icon name="check" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="faint wlist__empty">Libre</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function groupExams(p: PlanningWeek): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const e of p.exams) m.set(e.day, [...(m.get(e.day) ?? []), e.subjectId]);
  return m;
}

/* ───────────── Temps conseillé par matière ───────────── */

function Targets({ p, byId, onPick }: { p: PlanningWeek; byId: Map<string, SubjectSummary>; onPick: (subjectId: string) => void }) {
  const plannedBy = new Map<string, number>();
  for (const s of p.slots) plannedBy.set(s.subjectId, (plannedBy.get(s.subjectId) ?? 0) + s.minutes);
  const extra = [...plannedBy.keys()].filter((id) => !p.targets.some((t) => t.subjectId === id));
  const rows = [...p.targets, ...extra.map((subjectId) => ({ subjectId, minutes: 0 }))];
  const max = Math.max(60, ...rows.map((r) => Math.max(r.minutes, plannedBy.get(r.subjectId) ?? 0)));

  return (
    <aside className="sheet planning__targets" aria-labelledby="targets-title">
      <div className="sheet__head">
        <h2 id="targets-title">Temps conseillé</h2>
      </div>
      <p className="muted planning__hint">D’après les coefficients, tes points faibles et la date des DS, pour <span className="mono">{hoursLabel(p.budgetMinutes)}</span> par semaine (<Link to="/reglages">réglable</Link>). Clique sur une matière pour lui caser un créneau.</p>
      {rows.length === 0 ? (
        <Empty title="Rien à conseiller">Les matières à examen apparaissent ici dès qu’elles ont du contenu.</Empty>
      ) : (
        <ul className="target-list">
          {rows.map((r) => {
            const s = byId.get(r.subjectId);
            const planned = plannedBy.get(r.subjectId) ?? 0;
            const ok = r.minutes > 0 && planned >= r.minutes;
            return (
              <li key={r.subjectId}>
                <button className="target subj" style={s ? subjStyle(s.color) : undefined} onClick={() => onPick(r.subjectId)}>
                  <span className="target__name"><strong>{s?.short ?? r.subjectId}</strong><span className="faint">{s?.name}</span></span>
                  <span className={`target__nums mono${ok ? ' is-ok' : ''}`}>{hoursLabel(planned)}<span className="faint"> / {r.minutes ? hoursLabel(r.minutes) : '—'}</span></span>
                  <span className="target__bar" aria-hidden>
                    <span className="target__goal" style={{ width: `${(r.minutes / max) * 100}%` }} />
                    <span className="target__fill" style={{ width: `${(planned / max) * 100}%` }} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

/* ───────────── Éditeur de créneau ───────────── */

function SlotDialog({ draft, p, subjects, onClose, onAdded }: { draft: Draft; p: PlanningWeek; subjects: SubjectSummary[]; onClose: () => void; onAdded: (subjectId: string) => void }) {
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(draft);
  const [error, setError] = useState<string | null>(null);
  const editing = draft.id !== undefined;
  const subj = subjects.find((s) => s.id === d.subjectId);
  const times = useMemo(() => Array.from({ length: (23 * 60 + 45 - 6 * 60) / 15 + 1 }, (_, i) => 6 * 60 + i * 15), []);
  const started = d.day < p.today || (d.day === p.today && d.startMin <= new Date().getHours() * 60 + new Date().getMinutes());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const done = () => {
    void qc.invalidateQueries({ queryKey: ['planning'] });
    void qc.invalidateQueries({ queryKey: ['leaderboard'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: (body: Omit<Draft, 'id'>) => (editing ? api.patch(`/planning/slots/${draft.id}`, body) : api.post('/planning/slots', { ...body, done: undefined })),
    onSuccess: () => {
      if (!editing) onAdded(d.subjectId);
      done();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Enregistrement impossible.')
  });
  const remove = useMutation({
    mutationFn: () => api.post(`/planning/slots/${draft.id}/delete`),
    onSuccess: done,
    onError: (e) => setError(e instanceof ApiError ? e.message : 'Suppression impossible.')
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const { id: _id, ...body } = d;
    save.mutate({ ...body, note: body.note.trim() });
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <form className="dialog sheet slot-dialog subj" style={subj ? subjStyle(subj.color) : undefined} role="dialog" aria-modal="true" aria-labelledby="slot-title" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2 id="slot-title">{editing ? 'Modifier le créneau' : 'Nouveau créneau de révision'}</h2>
        <div className="field">
          <label htmlFor="slot-subj">Matière</label>
          <select id="slot-subj" className="select" value={d.subjectId} onChange={(e) => setD({ ...d, subjectId: e.target.value })} required autoFocus>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="slot-dialog__row">
          <div className="field">
            <label htmlFor="slot-day">Jour</label>
            <select id="slot-day" className="select" value={d.day} onChange={(e) => setD({ ...d, day: e.target.value })}>
              {p.days.map((x, i) => <option key={x} value={x}>{DAY_NAMES[i]} {dayNum(x)} {monthOf(x)}</option>)}
              {!p.days.includes(d.day) && <option value={d.day}>{longDate(d.day)}</option>}
            </select>
          </div>
          <div className="field">
            <label htmlFor="slot-start">Début</label>
            <select id="slot-start" className="select" value={d.startMin} onChange={(e) => setD({ ...d, startMin: Number(e.target.value) })}>
              {times.map((t) => <option key={t} value={t}>{clockLabel(t)}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="slot-len">Durée</label>
            <select id="slot-len" className="select" value={d.minutes} onChange={(e) => setD({ ...d, minutes: Number(e.target.value) })}>
              {[...new Set([...DURATIONS, d.minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{hoursLabel(m)}</option>)}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="slot-note">Objectif <span className="faint">(facultatif)</span></label>
          <input id="slot-note" className="input" maxLength={200} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} placeholder="Ex. : TD2 exercices 3 et 4, relire la fiche CM4…" />
        </div>
        <p className="faint slot-dialog__sum">
          <Icon name="clock" /> {clockLabel(d.startMin)} → {clockLabel(d.startMin + d.minutes)}
          {subj && <> · {subj.short}</>}
        </p>
        {editing && (
          <label className={`slot-dialog__done${started ? '' : ' is-disabled'}`}>
            <input type="checkbox" checked={d.done} disabled={!started} onChange={(e) => setD({ ...d, done: e.target.checked })} />
            <span>Séance faite{!started && <span className="faint"> — possible une fois le créneau commencé</span>}</span>
          </label>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="row-actions">
          <button className="btn btn--primary" disabled={save.isPending}>{editing ? 'Enregistrer' : 'Ajouter au planning'}</button>
          <button type="button" className="btn" onClick={onClose}>Annuler</button>
          {editing && <button type="button" className="btn btn--quiet slot-dialog__del" onClick={() => remove.mutate()} disabled={remove.isPending}><Icon name="trash" />Supprimer</button>}
        </div>
      </form>
    </div>
  );
}

/* ───────────── Calendrier des DS (dates saisies par l'administrateur) ───────────── */

function ExamCalendar() {
  const { user } = useAuth();
  const subjects = useSubjects();
  const exams = useExams();
  if (!subjects.data || !exams.data) return null;
  const subj = new Map(subjects.data.map((s) => [s.id, s]));
  const rows = exams.data.filter((e) => e.control === 'ET').sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || (subj.get(a.subjectId)?.short ?? '').localeCompare(subj.get(b.subjectId)?.short ?? ''));
  const nothingDated = rows.every((r) => !r.date);
  return (
    <section className="sheet" id="ds" aria-labelledby="exams-title">
      <div className="sheet__head">
        <h2 id="exams-title">Calendrier des DS</h2>
        {user?.role === 'admin' && <span className="faint">Tu peux saisir les dates (administrateur).</span>}
      </div>
      {nothingDated && (
        <div className="sheet__foot sheet__foot--top">
          <Notice tone="blue" title="Dates par matière pas encore publiées">
            Les examens ne sont pas encore datés précisément ; dès que le calendrier détaillé est annoncé, {user?.role === 'admin' ? 'saisis-le ci-dessous' : 'l’administrateur le saisira ici'} : chaque DS apparaîtra dans le planning et les priorités se caleront dessus.
          </Notice>
        </div>
      )}
      <ul className="exam-list">
        {rows.map((e) => <ExamRowView key={e.subjectId} exam={e} subject={subj.get(e.subjectId)} admin={user?.role === 'admin'} />)}
      </ul>
      <p className="sheet__foot muted" style={{ marginBottom: 0 }}>
        <Icon name="info" /> Un créneau court et régulier vaut mieux qu’une longue séance la veille.
      </p>
    </section>
  );
}

function ExamRowView({ exam, subject, admin }: { exam: ExamRow; subject: SubjectSummary | undefined; admin: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const save = useMutation({
    mutationFn: (b: { date: string | null; durationMin: number | null; format: string | null; allowedDocs: string | null; notes: string | null }) => api.put(`/exams/${exam.subjectId}`, b),
    onSuccess: () => {
      for (const k of ['exams', 'plan', 'projection', 'subjects', 'planning']) void qc.invalidateQueries({ queryKey: [k] });
      setEditing(false);
    }
  });
  if (!subject) return null;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim() || null;
    const dur = Number(f.get('dur'));
    save.mutate({ date: text('date'), durationMin: Number.isFinite(dur) && dur > 0 ? dur : null, format: text('format'), allowedDocs: text('docs'), notes: null });
  }

  return (
    <li className="exam-row subj" style={subjStyle(subject.color)}>
      <div className="exam-row__main">
        <SubjectTag subject={subject} to={`/matieres/${subject.id}`} />
        <div className="exam-row__name">
          <strong>{subject.name}</strong>
          <span className="faint">coef. <span className="mono">{subject.coef}</span> · {controlLabel(subject.control)}</span>
        </div>
        <div className="exam-row__when">
          {exam.date ? (
            <>
              <span className="mono exam-row__count">{countdown(exam.daysLeft)}</span>
              <span className="muted">{longDate(exam.date)}</span>
            </>
          ) : (
            <span className="faint">Date non publiée</span>
          )}
        </div>
        <div className="exam-row__meta faint">
          {[exam.durationMin ? `${exam.durationMin} min` : null, exam.format, exam.allowedDocs].filter(Boolean).join(' · ') || 'Format inconnu'}
        </div>
        {admin && (
          <button className="btn btn--quiet btn--sm" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
            {editing ? 'Fermer' : 'Modifier'}
          </button>
        )}
      </div>
      {editing && (
        <form className="exam-row__form" onSubmit={submit}>
          <div className="field"><label htmlFor={`d-${exam.subjectId}`}>Date</label><input id={`d-${exam.subjectId}`} name="date" type="date" className="input" defaultValue={exam.date?.slice(0, 10) ?? ''} /></div>
          <div className="field"><label htmlFor={`m-${exam.subjectId}`}>Durée (min)</label><input id={`m-${exam.subjectId}`} name="dur" type="number" min={10} max={480} className="input num" defaultValue={exam.durationMin ?? ''} /></div>
          <div className="field"><label htmlFor={`f-${exam.subjectId}`}>Format</label><input id={`f-${exam.subjectId}`} name="format" className="input" placeholder="QCM + exercices rédigés" defaultValue={exam.format ?? ''} /></div>
          <div className="field"><label htmlFor={`o-${exam.subjectId}`}>Documents autorisés</label><input id={`o-${exam.subjectId}`} name="docs" className="input" placeholder="Aucun / une feuille A4…" defaultValue={exam.allowedDocs ?? ''} /></div>
          <div className="exam-row__save">
            <button className="btn btn--primary" disabled={save.isPending}>Enregistrer</button>
            {save.error && <span className="form-error" role="alert">{(save.error as Error).message}</span>}
          </div>
        </form>
      )}
    </li>
  );
}
