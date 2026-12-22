import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError, type ExerciseFull } from '../api';
import { useRefreshProgress, useSubjects } from '../hooks';
import { formatDuration, inDays, subjStyle } from '../lib';
import { Aids } from '../components/Aids';
import { emit } from '../agent/signals';
import { Guide } from '../components/Guide';
import { CourseHelp } from '../components/CourseHelp';
import { Icon } from '../components/Icon';
import { Markdown, Mi } from '../components/Markdown';
import { Solution } from '../components/Solution';
import { ReportButton } from '../components/ReportButton';
import { SourceChip, useSourcePanel } from '../components/SourcePanel';
import { Tasks, type TasksSummary } from '../components/Tasks';
import { AiBadge, ErrorNote, HorsDsBadge, Notice, OriginBadge, Spinner, SubjectTag, TrustBadge } from '../components/ui';

const GRADES = [
  { v: 0, label: 'Pas su faire', hint: 'Je reviens dessus bientôt' },
  { v: 1, label: 'Avec de l’aide', hint: 'Il m’a fallu la solution' },
  { v: 2, label: 'Réussi', hint: 'Quelques hésitations' },
  { v: 3, label: 'Maîtrisé', hint: 'Net et rapide' }
];

export function ExercisePage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['exercise', id], enabled: !!id, queryFn: () => api.get<ExerciseFull>(`/exercises/${id}`), staleTime: 0 });
  const subjects = useSubjects();
  if (q.isLoading || subjects.isLoading) return <div className="page page--narrow"><Spinner /></div>;
  if (q.error || !q.data || !subjects.data) return <div className="page page--narrow"><ErrorNote error={q.error} /></div>;
  return <Run key={id} data={q.data} />;
}

function Run({ data }: { data: ExerciseFull }) {
  const x = data.exercise;
  const nav = useNavigate();
  const subjects = useSubjects().data!;
  const subj = subjects.find((s) => s.id === x.subjectId);
  const { open: openSource } = useSourcePanel();
  const fromAnnale = (x.tags ?? []).includes('annale') && !!subj && !!x.src[0];
  const refresh = useRefreshProgress();
  const [hints, setHints] = useState(0);
  const [aidsOpened, setAidsOpened] = useState(0);
  const [courseHelp, setCourseHelp] = useState(0);
  const [taskSummary, setTaskSummary] = useState<TasksSummary | null>(null);
  const [showSolution, setShowSolution] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const solRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showSolution || saved) return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [showSolution, saved]);
  useEffect(() => { if (showSolution) solRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [showSolution]);
  useEffect(() => () => refresh(), [refresh]);

  async function grade(v: number) {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ due: number; scheduledDays: number }>(`/exercises/${x.id}/attempt`, { selfGrade: v, hintsUsed: hints + aidsOpened + courseHelp, seconds });
      setSaved(`Cet exercice reviendra dans ${inDays(r.due)}.`);
      emit({ type: 'exerciseDone', exerciseId: x.id, subjectId: x.subjectId, grade: v, revision: x.revision });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  }

  const over = seconds > x.minutes * 60;

  return (
    <div className="page page--narrow subj" style={subj ? subjStyle(subj.color) : undefined}>
      <section className="sheet exo">
        <header className="exo__head">
          <div className="exo__tags">
            {subj && <SubjectTag subject={subj} />}
            <span className="difficulty" aria-label={`Difficulté ${x.difficulty} sur 3`}>{[1, 2, 3].map((n) => <i key={n} className={n <= x.difficulty ? 'on' : ''} />)}</span>
            <OriginBadge origin={x.origin} />
            {x.horsDs && <HorsDsBadge />}
          </div>
          <h1><Mi>{x.title}</Mi></h1>
          <div className={`timer mono${over ? ' timer--over' : ''}`} role="timer" aria-label="Temps écoulé">
            {formatDuration(seconds)}<span className="faint"> / {x.minutes} min</span>
          </div>
        </header>

        {x.horsProgramme && <Notice tone="amber" title="En partie hors du CM">{x.horsProgramme}</Notice>}
        {fromAnnale && (
          <button type="button" className="btn btn--sm exo__origin" onClick={() => openSource(subj!.id, subj!.code, x.src[0]!)}>
            <Icon name="file" />Ouvrir le sujet d’origine à côté <span className="faint">(PDF, p. {x.src[0]!.page})</span>
          </button>
        )}
        <Markdown className="md--statement">{x.statement}</Markdown>
        <div className="flashcard__src">
          {subj && x.src[0] && <SourceChip subjectId={subj.id} code={subj.code} src={x.src[0]} />}
        </div>

        {subj && x.needs.length > 0 && <CourseHelp needs={x.needs} subjectId={subj.id} code={subj.code} onOpened={setCourseHelp} />}
        {x.aids.length > 0 && <Aids aids={x.aids} onOpened={setAidsOpened} />}
        {/* `guide` manque dans une copie hors connexion faite avant l'arrivée des marches à suivre : pas de plantage pour autant. */}
        {(x.guide?.length ?? 0) > 0 && <Guide guide={x.guide} exerciseId={x.id} />}

        {x.tasks.length > 0 && (
          <div className="exo__tasks">
            <h2 className="exo__tasks-title"><Icon name="exercise" /> Réponds ici, la correction est automatique</h2>
            <Tasks tasks={x.tasks} keyPrefix={x.id} onChange={setTaskSummary} />
            {taskSummary?.score != null && (
              <p className="exo__tasks-score">
                Score : <strong>{Math.round(taskSummary.score * 100)} %</strong> sur {taskSummary.checked} question{taskSummary.checked > 1 ? 's' : ''} vérifiée{taskSummary.checked > 1 ? 's' : ''}
              </p>
            )}
          </div>
        )}

        {!showSolution && (
          <div className="exo__help">
            {x.hints.slice(0, hints).map((h, i) => (
              <div key={i} className="hint-step">
                <span className="hint-step__n mono">Indice {i + 1}</span>
                <Markdown>{h}</Markdown>
              </div>
            ))}
            <div className="row-actions">
              {hints < x.hints.length && (
                <button className="btn" onClick={() => setHints((h) => h + 1)}>
                  <Icon name="lightbulb" /> {hints === 0 ? 'Un indice' : 'Indice suivant'} <span className="faint mono">{hints + 1}/{x.hints.length}</span>
                </button>
              )}
              <button className="btn btn--primary" onClick={() => setShowSolution(true)}>
                <Icon name="eye" /> Voir la solution
              </button>
            </div>
            <p className="faint">Essaie d’abord sur papier : le temps compte, et chaque indice utilisé est noté.</p>
          </div>
        )}
      </section>

      {showSolution && (
        <section className="sheet exo__solution" ref={solRef} aria-labelledby="sol">
          <header className="exo__solution-head">
            <h2 id="sol">{x.teacherSolution ? 'Correction' : 'Solution'}</h2>
            <div className="row-actions">
              {x.teacherSolution
                ? <OriginBadge origin="corrige" />
                : <AiBadge title="Cette solution a été écrite par l'IA (Claude), pas par ton enseignant. Le niveau de confiance à droite dit ce qui a été vérifié.">Rédigée par IA</AiBadge>}
              <TrustBadge trust={x.trust} />
            </div>
          </header>
          {x.teacherSolution && (
            <div className="correction correction--prof">
              <p className="correction__label"><Icon name="shield" /> Corrigé du prof <span className="faint">— code du prof, extraits{x.teacherSource ? ` · ${x.teacherSource}` : ''}</span></p>
              <Markdown>{x.teacherSolution}</Markdown>
            </div>
          )}
          {x.teacherSolution && (
            <div className="correction correction--ia">
              <p className="correction__label"><Icon name="sparkle" /> Explication <AiBadge title="Écrite par l'IA (Claude) pour expliquer le corrigé du prof. Le code vient du prof ; les commentaires, non.">Rédigée par IA</AiBadge></p>
              <Solution>{x.explanation ?? x.solution}</Solution>
            </div>
          )}
          {x.trust === 'non_verifie' && (
            <Notice tone="amber" title="Solution non vérifiée">
              Elle a été rédigée à partir de l’énoncé et n’a pas été confrontée à un corrigé de l’enseignant. Compare avec ta propre démarche, et signale tout doute.
            </Notice>
          )}
          {x.final && <p className="exo__final"><span className="label">Résultat</span><Markdown>{x.final}</Markdown></p>}
          {!x.teacherSolution && <Solution>{x.solution}</Solution>}
          <div className="flashcard__src"><ReportButton itemType="exercise" itemId={x.id} /></div>

          {saved ? (
            <Notice tone="green" title="Enregistré" action={<button className="btn btn--sm" onClick={() => nav(`/matieres/${x.subjectId}/${x.revision ? 'reviser' : x.tags?.includes('entrainement') ? 'exos' : 'td'}`)}>Retour aux exercices</button>}>{saved}</Notice>
          ) : (
            <div className="selfgrade" role="group" aria-label="Comment t’en es-tu sorti ?">
              <p className="label">Auto-évaluation honnête : elle règle le prochain rappel.</p>
              <div className="rating">
                {GRADES.map((g) => (
                  <button key={g.v} className={`rating__btn rating__btn--${g.v + 1}`} onClick={() => void grade(g.v)} disabled={busy}>
                    <span className="rating__label">{g.label}</span>
                    <span className="rating__hint">{g.hint}</span>
                  </button>
                ))}
              </div>
              {error && <Notice tone="red" title="Non enregistré">{error}</Notice>}
            </div>
          )}
        </section>
      )}

      {data.attempts.length > 0 && (
        <p className="faint exo__history">
          {data.attempts.length} tentative{data.attempts.length > 1 ? 's' : ''} précédente{data.attempts.length > 1 ? 's' : ''} : {data.attempts.map((a) => GRADES[a.self_grade]?.label).join(' → ')}.
        </p>
      )}
    </div>
  );
}
