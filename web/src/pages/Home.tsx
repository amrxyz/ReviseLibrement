import { ClassePicker } from '../components/ClassePicker';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { SubjectSummary } from '../api';
import { useAuth } from '../auth';
import { clockLabel, countdown, hoursLabel, longDate, pct, subjStyle } from '../lib';
import { useErrors, useOverview, usePlan, usePlanning, useProjection, useSubjects } from '../hooks';
import { ForgettingChart } from '../components/ForgettingChart';
import { Icon } from '../components/Icon';
import { TaskList } from '../components/TaskList';
import { Empty, ErrorNote, Notice, Ruler, Spinner, SubjectTag } from '../components/ui';
import { NotificationNudge } from '../components/NotificationPrompt';
import { NewsPanel } from '../components/News';

/**
 * Relevé (accueil) : l'écran dit ce qu'il y a à faire maintenant, où en est la mémoire,
 * et où en est chaque matière — sans reprendre le registre complet, qui vit sur « Matières ».
 */
export function Home() {
  const { user } = useAuth();
  const subjects = useSubjects();
  const projection = useProjection();
  const plan = usePlan();
  const planning = usePlanning();
  const overview = useOverview();
  const errors = useErrors();
  const [focus, setFocus] = useState<string | null>(null);

  if (subjects.isLoading || projection.isLoading || plan.isLoading || overview.isLoading) return <div className="page"><Spinner /></div>;
  if (subjects.error || !subjects.data) return <div className="page"><ErrorNote error={subjects.error} /></div>;

  const all = subjects.data.filter((s) => s.mine);
  const withContent = all.filter((s) => s.stats.counts.chapters > 0);
  const due = all.reduce((n, s) => n + s.stats.due, 0);
  const week = planning.data;
  const weekPlanned = week?.slots.reduce((n, s) => n + s.minutes, 0) ?? 0;
  const weekDone = week?.slots.filter((s) => s.done).reduce((n, s) => n + s.minutes, 0) ?? 0;
  const todaySlots = week ? week.slots.filter((s) => s.day === week.today) : [];
  const byId = new Map(all.map((s) => [s.id, s]));
  const nextExam = plan.data?.nextExam ?? null;
  const next = nextExam ? all.find((s) => s.id === nextExam.subjectId) ?? null : null;
  const measured = withContent.filter((s) => s.stats.readiness !== null);
  const mastered = measured.filter((s) => (s.stats.readiness ?? 0) >= 0.8).length;
  const mean = measured.length ? measured.reduce((n, s) => n + (s.stats.readiness ?? 0), 0) / measured.length : null;
  const streak = overview.data?.streak ?? 0;
  const todayCount = overview.data?.todayCount ?? 0;
  const activity = overview.data?.last14 ?? [];
  const peak = Math.max(1, ...activity.map((d) => d.n));
  const errorCount = errors.data?.length ?? 0;
  const hasSeries = (projection.data?.series.length ?? 0) > 0;
  const awaiting = all.filter((s) => s.control === 'ET' && s.stats.counts.chapters === 0);
  const masteryTone = mean === null ? '' : mean >= 0.7 ? ' stat--good' : mean < 0.4 ? ' stat--alert' : '';

  return (
    <div className="page">
      <NotificationNudge />
      <header className="page__head">
        <div>
          <h1>Bonjour {user?.displayName}</h1>
          <p className="page__lede">
            {next && nextExam ? (
              <>
                Prochain DS : <strong>{next.name}</strong>, <span className="mono">{countdown(nextExam.daysLeft)}</span>
                {next.exam.date ? <> — {longDate(next.exam.date)}</> : null}.
              </>
            ) : (
              'Aucune date de DS publiée pour l’instant.'
            )}{' '}
            {streak > 0 && <>🔥 <span className="mono">{streak}</span> jour{streak > 1 ? 's' : ''} d’affilée.</>}
          </p>
        </div>
        <div className="page__actions">
          <Link to="/planning" className="btn btn--primary btn--lg">
            <Icon name="calendar" />
            Mon planning
          </Link>
          <Link to="/matieres" className="btn btn--quiet btn--lg">
            <Icon name="subjects" />
            Mes matières
          </Link>
        </div>
      </header>

      <ClassePicker />

      <NewsPanel subjects={all} />

      {/* Quatre repères : le temps qui reste, la semaine en cours, ce qui est su, ce qui tient la régularité. */}
      <ul className="home__stats">
        <li className={`stat${week && week.partiels.daysLeft <= 21 ? ' stat--alert' : ''}`}>
          <span className="stat__label">Examens</span>
          <span className="stat__value mono">{week ? (week.partiels.daysLeft > 0 ? `J-${week.partiels.daysLeft}` : 'en cours') : '—'}</span>
          <span className="stat__note">{week ? <>à partir du {longDate(week.partiels.start)}</> : 'date inconnue'}</span>
        </li>
        <li className="stat">
          <span className="stat__label">Cette semaine</span>
          <span className="stat__value mono">{hoursLabel(weekDone)}</span>
          <span className="stat__note">{weekPlanned > 0 ? <>faites sur <span className="mono">{hoursLabel(weekPlanned)}</span> prévues</> : <Link to="/planning">aucun créneau prévu</Link>}</span>
        </li>
        <li className={`stat${masteryTone}`}>
          <span className="stat__label">Maîtrise moyenne</span>
          <span className="stat__value mono">{pct(mean)}</span>
          <span className="stat__note">
            {measured.length === 0 ? 'aucune matière mesurable' : `exercices validés · ${mastered} matière${mastered > 1 ? 's' : ''} au-dessus de 80 %`}
          </span>
        </li>
        <li className="stat">
          <span className="stat__label">Série</span>
          <span className="stat__value mono">{streak}<span className="stat__unit">j</span></span>
          <span className="stat__note">{todayCount > 0 ? <><span className="mono">{todayCount}</span> réponse{todayCount > 1 ? 's' : ''} aujourd’hui</>: 'rien encore aujourd’hui'}</span>
          <span className="home__spark" role="img" aria-label="Révisions des 14 derniers jours">
            {activity.map((d) => (
              <span
                key={d.day}
                aria-hidden
                className={`home__bar${d.n > 0 ? ' home__bar--on' : ''}`}
                style={{ ['--n' as string]: Math.max(d.n / peak, d.n > 0 ? 0.2 : 0.05) }}
                title={`${d.day} : ${d.n}`}
              />
            ))}
          </span>
        </li>
      </ul>

      <div className="split">
        <section className="sheet" aria-labelledby="today-title">
          <div className="sheet__head">
            <h2 id="today-title">Aujourd’hui</h2>
            <Link to="/planning" className="btn btn--quiet btn--sm">Planning de la semaine <Icon name="arrowRight" /></Link>
          </div>
          {todaySlots.length > 0 ? (
            <ul className="home__slots">
              {todaySlots.map((sl) => {
                const s = byId.get(sl.subjectId);
                return (
                  <li key={sl.id} className={`home__slot subj${sl.done ? ' home__slot--done' : ''}`} style={s ? subjStyle(s.color) : undefined}>
                    <span className="mono home__slot-time">{clockLabel(sl.startMin)} – {clockLabel(sl.startMin + sl.minutes)}</span>
                    <strong>{s?.short ?? sl.subjectId}</strong>
                    <span className="faint home__slot-note">{sl.note || hoursLabel(sl.minutes)}</span>
                    {sl.done && <Icon name="check" />}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted home__noslot"><Icon name="calendar" /> Aucun créneau aujourd’hui. <Link to="/planning">Place une séance dans ton planning</Link>.</p>
          )}
          <h3 className="home__sub">À travailler en priorité</h3>
          {plan.data && plan.data.subjects.some((p) => p.minutes > 0) ? (
            <TaskList plan={plan.data} subjects={all} limit={5} />
          ) : (
            <Empty title="Pas encore de plan">
              Le plan se construit à partir des matières qui ont du contenu et de leurs coefficients.{' '}
              {awaiting.length > 0 && `${awaiting.length} matière${awaiting.length > 1 ? 's' : ''} à examen attendent leurs fiches.`}
            </Empty>
          )}
        </section>

        <div className="home__col">
          <section className="sheet" aria-labelledby="ds-title">
            <div className="sheet__head">
              <h2 id="ds-title">Prochain DS</h2>
              {next && <SubjectTag subject={next} to={`/matieres/${next.id}`} />}
            </div>
            {next && nextExam ? (
              <div className="home__ds">
                <h3 className="home__ds-name">{next.name}</h3>
                <p className="home__ds-when">
                  <span className="mono home__ds-count">{countdown(nextExam.daysLeft)}</span>
                  <span className="muted">{next.exam.date ? longDate(next.exam.date) : 'date du jour non publiée'}</span>
                </p>
                <ul className="home__ds-facts">
                  <li>coef. <span className="mono">{next.coef}</span></li>
                  {next.exam.durationMin !== null && <li>durée <span className="mono">{next.exam.durationMin} min</span></li>}
                  {next.exam.format && <li>{next.exam.format}</li>}
                  {next.exam.allowedDocs && <li>docs : {next.exam.allowedDocs}</li>}
                </ul>
                <div className="home__ds-links">
                  <Link className="chip-link" to="/planning#ds"><Icon name="calendar" />Calendrier des DS</Link>
                  <Link className="chip-link" to={`/matieres/${next.id}`}><Icon name="book" />Fiches de la matière</Link>
                </div>
              </div>
            ) : (
              <Empty title="Aucune date publiée">
                Dès que la date des examens est connue, le compte à rebours apparaît ici et les intervalles de révision se calent sur chaque DS.
              </Empty>
            )}
          </section>

          <section className="sheet" aria-labelledby="watch-title">
            <div className="sheet__head">
              <h2 id="watch-title">À ne pas perdre de vue</h2>
            </div>
            <ul className="home__reps">
              <li>
                <Link to="/erreurs" className="home__rep">
                  <Icon name="errors" />
                  <span className="home__rep-what">
                    <strong>Carnet d’erreurs</strong>
                    <span className="faint">Les questions et exercices ratés la dernière fois.</span>
                  </span>
                  <span className="mono home__rep-n">{errorCount}</span>
                </Link>
              </li>
              <li>
                <Link to="/matieres" className="home__rep">
                  <Icon name="exam" />
                  <span className="home__rep-what">
                    <strong>Examens blancs et annales</strong>
                    <span className="faint">Dans l’espace de chaque matière : sujets complets, chronométrés, corrigés.</span>
                  </span>
                  <Icon name="arrowRight" />
                </Link>
              </li>
              <li>
                <Link to="/matieres" className="home__rep">
                  <Icon name="exercise" />
                  <span className="home__rep-what">
                    <strong>Exercices d’entraînement</strong>
                    <span className="faint">{due > 0 ? `${due} exercice${due > 1 ? 's' : ''} à refaire aujourd’hui.` : 'Des exercices types, comme en TD.'}</span>
                  </span>
                  <Icon name="arrowRight" />
                </Link>
              </li>
            </ul>
          </section>
        </div>
      </div>

      <section className="sheet sheet--flush" aria-labelledby="releve-title">
        <div className="sheet__head">
          <h2 id="releve-title">Relevé de mémoire</h2>
          <p className="muted">Ce que tu retiendras à chaque DS si tu ne révises plus. Chaque séance relève ta courbe.</p>
        </div>
        {hasSeries && projection.data ? (
          <div className="home__releve">
            <ForgettingChart projection={projection.data} subjects={all} focus={focus} onFocus={setFocus} />
          </div>
        ) : (
          <div className="home__releve">
            <Empty title="Rien à tracer pour l’instant">
              Le relevé apparaît dès qu’une matière a du contenu publié et que tu as fait un premier exercice.
            </Empty>
          </div>
        )}
        {projection.data && !projection.data.hasExamDates && hasSeries && (
          <div className="sheet__foot">
            <Notice tone="amber" title="Dates de DS non publiées">
              Les traits rouges apparaîtront dès que l’administrateur aura saisi les dates (page <Link to="/planning#ds">Planning</Link>). En attendant, les intervalles de révision sont plafonnés à 60 jours.
            </Notice>
          </div>
        )}
      </section>

      <section className="sheet" aria-labelledby="mine-title">
        <div className="sheet__head">
          <h2 id="mine-title">Tes matières</h2>
          <Link to="/matieres" className="btn btn--quiet btn--sm">Toutes les matières <Icon name="arrowRight" /></Link>
        </div>
        {withContent.length === 0 ? (
          <Empty title="Aucun support traité pour l’instant">
            Les PDF reçus sont en cours de traitement : dès qu’une fiche est publiée, sa matière apparaît ici avec sa maîtrise.
          </Empty>
        ) : (
          <ul className="home__subjects">
            {withContent.map((s) => <SubjectTile key={s.id} subject={s} />)}
          </ul>
        )}
        {awaiting.length > 0 && (
          <div className="sheet__foot">
            <Notice tone="amber" title={`${awaiting.length} matière${awaiting.length > 1 ? 's' : ''} à examen sans contenu`}>
              {awaiting.map((s) => s.short).join(', ')} — absentes du plan tant que leurs fiches ne sont pas publiées, mais bien comptées dans le DS.
            </Notice>
          </div>
        )}
      </section>
    </div>
  );
}

/** Tuile de matière : sa couleur, sa maîtrise, son travail en attente — un raccourci vers sa fiche. */
function SubjectTile({ subject: s }: { subject: SubjectSummary }) {
  const ready = s.stats.readiness;
  const exam = s.control === 'ET' && s.exam.date ? countdown(s.exam.daysLeft) : null;
  return (
    <li>
      <Link to={`/matieres/${s.id}`} className="home__tile subj" style={subjStyle(s.color)}>
        <span className="home__tile-top">
          <span className="home__tile-code mono">{s.code}</span>
          <span className="home__tile-coef faint">coef. <span className="mono">{s.coef}</span></span>
        </span>
        <span className="home__tile-name">{s.name}</span>
        <span className="home__tile-meta faint">
          {s.stats.counts.chapters} fiche{s.stats.counts.chapters > 1 ? 's' : ''}
          {s.stats.counts.exercises > 0 && ` · ${s.stats.counts.exercises} exo${s.stats.counts.exercises > 1 ? 's' : ''}`}
        </span>
        <span className="home__tile-gauge">
          <Ruler value={ready} label={`Maîtrise ${s.short}`} />
          <span className="mono">{pct(ready)}</span>
        </span>
        <span className="home__tile-foot">
          {s.stats.due > 0 ? (
            <span className="home__tile-due"><Icon name="exercise" /><span className="mono">{s.stats.due}</span> exo{s.stats.due > 1 ? 's' : ''} à refaire</span>
          ) : (
            <span className="faint">à jour</span>
          )}
          {exam && <span className="faint mono">{exam}</span>}
        </span>
      </Link>
    </li>
  );
}
