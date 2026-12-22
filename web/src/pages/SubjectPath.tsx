import { Mi } from '../components/Markdown';
import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import type { PathChapter, PathExercise, PathStep, SubjectDetail } from '../api';
import { useSubjectPath } from '../hooks';
import { Icon, type IconName } from '../components/Icon';
import { Empty, ErrorNote, Ruler, Spinner } from '../components/ui';

/**
 * Le parcours d'une matière, pas à pas : tout le cours d'abord, puis le TD ou le TP, puis on reprend le cours.
 * Rien n'est verrouillé : l'étape à faire maintenant est mise en avant, les autres restent ouvertes.
 */

const KIND: Record<PathStep['kind'], { name: string; icon: IconName }> = {
  cours: { name: 'Cours', icon: 'book' },
  td: { name: 'TD', icon: 'exercise' },
  tp: { name: 'TP', icon: 'flask' }
};

const hours = (min: number): string => {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
};

/** Le petit mot posé entre deux étapes : ce qu'on vient de finir, ce qu'on enchaîne. */
function linkText(a: PathStep, b: PathStep): string | null {
  if (a.kind === 'cours' && b.kind !== 'cours') return `Cours vu : place à ${b.kind === 'td' ? 'la feuille de TD' : 'la séance de TP'}`;
  if (a.kind !== 'cours' && b.kind === 'cours') return `Retour au cours : ${b.label}`;
  return null;
}

export function SubjectPath() {
  const { subject } = useOutletContext<SubjectDetail>();
  const q = useSubjectPath(subject.id);
  const [openAll, setOpenAll] = useState(false);
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const { steps, next, nextStepId, totals } = q.data;
  if (steps.length === 0) return <Empty title="Pas encore de parcours">Les chapitres de cette matière ne sont pas encore écrits.</Empty>;

  return (
    <div className="path">
      <section className="path__summary" aria-label="Où j’en suis">
        <div className="path__sum-main">
          <p className="path__eyebrow">Ton parcours</p>
          <h2><span className="mono">{totals.done}</span> étape{totals.done > 1 ? 's' : ''} faite{totals.done > 1 ? 's' : ''} sur <span className="mono">{totals.steps}</span></h2>
          <Ruler value={totals.steps ? totals.done / totals.steps : 0} label="Avancement du parcours" />
          <p className="path__sum-sub">{totals.minutesLeft > 0 ? <>Il reste environ <b>{hours(totals.minutesLeft)}</b> de travail.</> : 'Tout le parcours est fait : bravo.'} Les étapes se font dans l’ordre, mais rien n’est bloqué.</p>
        </div>
        {next && (
          <Link className="path__next" to={next.to}>
            <span className="path__eyebrow">À faire maintenant</span>
            <b>{next.label}</b>
            {next.detail && <small>{next.detail}</small>}
            <span className="path__next-go">Y aller <Icon name="arrowRight" /></span>
          </Link>
        )}
      </section>

      <div className="path__bar">
        <p className="muted">Cours → TD / TP → retour au cours, dans l’ordre de la matière.</p>
        <button type="button" className="btn btn--quiet" onClick={() => setOpenAll((v) => !v)} aria-pressed={openAll}>
          <Icon name={openAll ? 'minus' : 'plus'} />{openAll ? 'Replier le détail' : 'Tout déplier'}
        </button>
      </div>

      <ol className="path__steps">
        {steps.map((s, i) => {
          const isNext = s.id === nextStepId;
          const link = i > 0 ? linkText(steps[i - 1]!, s) : null;
          return (
            <li key={s.id} className="path__li">
              {link && <p className="path__link"><Icon name="arrowRight" />{link}</p>}
              <StepCard step={s} index={i + 1} isNext={isNext} forceOpen={openAll} subjectId={subject.id} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function StepCard({ step: s, index, isNext, forceOpen, subjectId }: { step: PathStep; index: number; isNext: boolean; forceOpen: boolean; subjectId: string }) {
  const k = KIND[s.kind];
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? (forceOpen || isNext);
  const pct = s.progress.total ? s.progress.done / s.progress.total : 0;
  const stateLabel = s.state === 'done' ? 'Fait' : isNext ? 'À faire' : s.state === 'doing' ? 'En cours' : 'À venir';

  return (
    <article className={`step step--${s.kind} step--${s.state}${isNext ? ' step--next' : ''}`} aria-current={isNext ? 'step' : undefined}>
      <div className="step__rail" aria-hidden>
        <span className="step__num">{s.state === 'done' ? <Icon name="check" /> : index}</span>
      </div>
      <div className="step__main">
        <header className="step__head">
          <span className="step__kind"><Icon name={k.icon} />{s.label}</span>
          <h3 className="step__title"><Mi>{s.title}</Mi></h3>
          <span className={`step__state step__state--${isNext ? 'next' : s.state}`}>{stateLabel}</span>
        </header>
        <p className="step__meta">
          <span>{k.name}</span>
          <span><span className="mono">{s.progress.done}</span>/<span className="mono">{s.progress.total}</span> {s.kind === 'cours' ? 'chapitre' + (s.progress.total > 1 ? 's' : '') + ' validé' + (s.progress.total > 1 ? 's' : '') : s.ficheOnly ? 'fiche lue' : 'exercice' + (s.progress.total > 1 ? 's' : '') + ' acquis'}</span>
          <span>≈ {hours(s.minutes)}</span>
        </p>
        {s.progress.total > 0 && <div className="step__ruler"><Ruler value={pct} label={`${s.label} : ${s.progress.done} sur ${s.progress.total}`} /></div>}

        <button type="button" className="step__toggle" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
          <Icon name="chevronRight" />{expanded ? 'Masquer le détail' : s.kind === 'cours' ? 'Voir les chapitres' : s.ficheOnly ? 'Voir le sujet' : 'Voir les exercices'}
        </button>

        {expanded && (s.kind === 'cours'
          ? <ul className="step__list">{s.chapters.map((c) => <CourseRow key={c.id} c={c} subjectId={subjectId} />)}</ul>
          : (
            <>
              {s.abstract && <p className="step__abstract"><Mi>{s.abstract}</Mi></p>}
              {s.needsCourse.length > 0 && (
                <p className="step__before">
                  <Icon name="book" />Avant de commencer, revois :
                  {s.needsCourse.map((n) => <Link key={n.chapterId} className="step__chip" to={`/chapitres/${n.chapterId}`} title={n.title}><b>{n.label}</b> {n.title}</Link>)}
                </p>
              )}
              <ul className="step__list">{s.exercises.map((x) => <ExerciseRow key={x.id} x={x} />)}</ul>
              <p className="step__foot">
                <Link to={`/chapitres/${s.entry.chapterId}`}>Ouvrir la fiche du {s.label}</Link>
                {s.extraExercises > 0 && <> · {s.extraExercises} exercice{s.extraExercises > 1 ? 's' : ''} d’entraînement en plus dans « S’entraîner »</>}
              </p>
            </>
          ))}
      </div>
    </article>
  );
}

function CourseRow({ c, subjectId }: { c: PathChapter; subjectId: string }) {
  const quizNeed = Math.ceil(c.quiz.total * 0.7);
  return (
    <li className={`row${c.done ? ' row--done' : ''}`}>
      <div className="row__main">
        <Link className="row__title" to={`/chapitres/${c.id}`}>{c.title}</Link>
        <p className="row__sub">{c.minutes} min · {c.formulas > 0 ? `${c.formulas} formule${c.formulas > 1 ? 's' : ''} · ` : ''}{c.quiz.total} question{c.quiz.total > 1 ? 's' : ''}</p>
      </div>
      <div className="row__checks">
        <Link className={`check${c.read ? ' check--ok' : ''}`} to={`/chapitres/${c.id}`} title={c.read ? 'Fiche marquée comme lue' : 'Lis la fiche puis clique « Terminé »'}>
          <span className="check__dot">{c.read && <Icon name="check" />}</span>Fiche {c.read ? 'lue' : 'à lire'}
        </Link>
        {c.quiz.total > 0
          ? (
            <Link className={`check${c.quiz.passed ? ' check--ok' : ''}`} to={`/quiz?subject=${subjectId}&chapter=${c.id}`} title={`Il faut ${quizNeed} questions justes sur ${c.quiz.total}`}>
              <span className="check__dot">{c.quiz.passed && <Icon name="check" />}</span>QCM <span className="mono">{c.quiz.correct}/{c.quiz.total}</span>
            </Link>
          )
          : <span className="check check--na">Pas de QCM</span>}
      </div>
    </li>
  );
}

function ExerciseRow({ x }: { x: PathExercise }) {
  const state = x.done ? 'Acquis' : x.attempts > 0 ? 'À refaire' : 'Pas fait';
  return (
    <li className={`row${x.done ? ' row--done' : ''}`}>
      <div className="row__main">
        <Link className="row__title" to={`/exercices/${x.id}`}><Mi>{x.title}</Mi></Link>
        <p className="row__sub">{x.minutes} min · {'★'.repeat(x.difficulty)}{x.hasHelp ? ' · aide « où est le cours ? » disponible' : ''}</p>
      </div>
      <div className="row__checks">
        <span className={`check${x.done ? ' check--ok' : x.attempts > 0 ? ' check--redo' : ''}`}>
          <span className="check__dot">{x.done && <Icon name="check" />}</span>{state}
        </span>
        <Link className="btn btn--quiet row__go" to={`/exercices/${x.id}`}>{x.attempts > 0 ? 'Refaire' : 'Faire'} <Icon name="arrowRight" /></Link>
      </div>
    </li>
  );
}
