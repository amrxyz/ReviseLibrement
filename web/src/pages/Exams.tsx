import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type PaperAttempt, type PaperFull, type PaperQuestion, type PaperSummary, type SubjectSummary } from '../api';
import { usePaper, useSubjects } from '../hooks';
import { formatDuration, hoursLabel, shortDate, subjStyle } from '../lib';
import { Icon } from '../components/Icon';
import { Aids } from '../components/Aids';
import { CourseHelp } from '../components/CourseHelp';
import { Markdown } from '../components/Markdown';
import { Solution } from '../components/Solution';
import { Tasks } from '../components/Tasks';
import { gradeTask, meanScore, type TaskAnswer } from '../taskGrade';
import { useSourcePanel } from '../components/SourcePanel';
import { AiBadge, CorrectionBadge, ErrorNote, Notice, Spinner, SubjectTag } from '../components/ui';

const fr = (n: number) => (Math.round(n * 100) / 100).toString().replace('.', ',');

/* ───────────── Carte d'un sujet (listée dans l'onglet Examens d'une matière) ───────────── */

export function PaperCard({ p, s }: { p: PaperSummary; s: SubjectSummary | undefined }) {
  return (
    <li>
      <Link to={`/examens/${p.id}`} className="paper-card subj" style={s ? subjStyle(s.color) : undefined}>
        <span className="paper-card__top">
          {s && <span className="paper-card__code mono">{s.code}</span>}
          <span className="paper-card__subj">{s?.name}</span>
          {p.best !== null && <span className={`paper-card__best mono${p.best >= 10 ? ' is-ok' : ''}`}>{fr(p.best)}/20</span>}
        </span>
        <strong className="paper-card__title">{p.title}</strong>
        <span className="paper-card__summary">{p.summary}</span>
        <span className="paper-card__parts">
          {p.parts.map((part) => <span key={part.title}><span className="mono">{fr(part.points)} pt</span> {part.title}</span>)}
        </span>
        <span className="paper-card__foot faint">
          <span><Icon name="clock" /> {hoursLabel(p.minutes)}</span>
          <span>{p.documents}</span>
          <span>{p.attempts ? `${p.attempts} copie${p.attempts > 1 ? 's' : ''}` : 'jamais composé'}</span>
        </span>
      </Link>
    </li>
  );
}

/* ───────────── Un sujet : lecture, épreuve, correction ───────────── */

type Mode = { k: 'intro' } | { k: 'read' } | { k: 'exam'; attemptId: number; deadline: number } | { k: 'grade'; attemptId: number | null; late: boolean } | { k: 'result'; onTwenty: number };

export function PaperPage() {
  const { id } = useParams();
  const q = usePaper(id);
  const subjects = useSubjects();
  const [mode, setMode] = useState<Mode>({ k: 'intro' });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [scores, setScores] = useState<Record<string, number>>({});
  /** Réponses aux tâches interactives, par question puis par tâche : elles passent de l'épreuve à la correction. */
  const [taskAnswers, setTaskAnswers] = useState<Record<string, TaskAnswer[]>>({});
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();

  useEffect(() => { window.scrollTo({ top: 0 }); }, [mode.k]);

  if (q.isLoading || subjects.isLoading) return <div className="page"><Spinner /></div>;
  if (q.error || !q.data) return <div className="page"><ErrorNote error={q.error} /></div>;
  const p = q.data.paper;
  const history = q.data.history;
  const s = subjects.data?.find((x) => x.id === p.subjectId);
  const style = s ? subjStyle(s.color) : undefined;

  async function start() {
    setError(null);
    try {
      const r = await api.post<{ id: number; startedAt: number; limitMin: number }>(`/papers/${p.id}/start`, {});
      setNotes({});
      setScores({});
      setTaskAnswers({});
      setMode({ k: 'exam', attemptId: r.id, deadline: r.startedAt + r.limitMin * 60_000 });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Impossible de démarrer.');
    }
  }

  async function finish(attemptId: number | null) {
    setError(null);
    if (attemptId === null) {
      setMode({ k: 'result', onTwenty: Math.round((sum(scores) / p.points) * 200) / 10 });
      return;
    }
    try {
      const r = await api.post<{ onTwenty: number }>(`/papers/attempts/${attemptId}/finish`, { scores });
      void qc.invalidateQueries({ queryKey: ['papers'] });
      void qc.invalidateQueries({ queryKey: ['paper', p.id] });
      setMode({ k: 'result', onTwenty: r.onTwenty });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Enregistrement impossible.');
    }
  }

  return (
    <div className="page page--reader paper subj" style={style}>
      {mode.k === 'intro' && (
        <Intro p={p} s={s} history={history} onStart={start} onRead={() => setMode({ k: 'read' })} onGradeOnly={() => setMode({ k: 'grade', attemptId: null, late: false })} />
      )}
      {mode.k === 'read' && <Sheet p={p} showAnswers onBack={() => setMode({ k: 'intro' })} />}
      {mode.k === 'exam' && (
        <Composing p={p} deadline={mode.deadline} notes={notes} setNotes={setNotes} taskAnswers={taskAnswers} setTaskAnswers={setTaskAnswers} onDone={(late) => setMode({ k: 'grade', attemptId: mode.attemptId, late })} />
      )}
      {mode.k === 'grade' && (
        <Grading p={p} notes={notes} taskAnswers={taskAnswers} scores={scores} setScores={setScores} late={mode.late} recorded={mode.attemptId !== null} onFinish={() => void finish(mode.attemptId)} />
      )}
      {mode.k === 'result' && <Result p={p} scores={scores} onTwenty={mode.onTwenty} onAgain={() => setMode({ k: 'intro' })} />}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}

const sum = (scores: Record<string, number>) => Object.values(scores).reduce((n, v) => n + v, 0);

function Intro({ p, s, history, onStart, onRead, onGradeOnly }: {
  p: PaperFull; s: SubjectSummary | undefined;
  history: PaperAttempt[];
  onStart: () => void; onRead: () => void; onGradeOnly: () => void;
}) {
  const done = history.filter((h) => h.finishedAt && h.maxScore);
  return (
    <section className="sheet paper__intro">
      <div className="paper__head">
        {s && <SubjectTag subject={s} />}
        {p.annale ? (
          <>
            <span className="badge badge--cours"><Icon name="file" />Annale {p.annale.year} · {p.annale.session === 'examen' ? 'Examen' : 'Rattrapage'}</span>
            {p.annale.track && <span className="badge badge--kind">{p.annale.track}</span>}
            <CorrectionBadge correction={p.annale.correction} />
            {s && <OriginalPdf subjectId={s.id} code={s.code} file={p.annale.file} />}
            {s && p.annale.correctionFile && <OriginalPdf subjectId={s.id} code={s.code} file={p.annale.correctionFile} label="Corrigé du prof (PDF)" />}
          </>
        ) : (
          <AiBadge title="Sujet d'entraînement, pas un sujet officiel.">Sujet rédigé par IA</AiBadge>
        )}
      </div>
      <h1>{p.title}</h1>
      <p className="page__lede">{p.summary}</p>
      <ul className="paper__facts">
        <li><Icon name="clock" /> Durée : <strong>{hoursLabel(p.minutes)}</strong></li>
        <li><Icon name="file" /> {p.documents}</li>
        <li><Icon name="check" /> Noté sur <strong className="mono">{fr(p.points)}</strong>{p.annale && Math.abs(p.points - 20) > 1e-9 ? <span className="faint"> (ramené sur 20 pour ta note)</span> : null}</li>
      </ul>
      <ol className="paper__toc">
        {p.parts.map((part, i) => (
          <li key={part.title}><span className="paper__toc-n mono">{['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][i] ?? i + 1}</span><span>{part.title}</span><span className="mono faint">{fr(part.points)} pt</span></li>
        ))}
      </ol>
      {p.intro && <div className="paper__consignes"><Markdown>{p.intro}</Markdown></div>}
      <div className="row-actions paper__go">
        <button className="btn btn--primary btn--lg" onClick={onStart}><Icon name="play" />Composer ({hoursLabel(p.minutes)} chronométrées)</button>
        <button className="btn btn--lg" onClick={onRead}><Icon name="eye" />Lire le sujet et le corrigé</button>
        <button className="btn btn--quiet" onClick={onGradeOnly} title="Tu as composé sur papier : saisis tes points question par question, sans chronomètre.">J’ai composé sur papier : me corriger</button>
      </div>
      {done.length > 0 && (
        <div className="paper__history">
          <h2>Mes copies</h2>
          <ul>
            {done.map((h) => (
              <li key={h.id}>
                <span className="mono">{shortDate(new Date(h.startedAt).toISOString())}</span>
                <strong className="mono">{fr((h.score! * 20) / h.maxScore!)}/20</strong>
                <span className="faint">{Math.round((h.finishedAt! - h.startedAt) / 60_000)} min sur {h.limitMin}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Le sujet en entier, avec (lecture) ou sans (épreuve) le corrigé. */
function Sheet({ p, showAnswers, onBack, notes, setNotes, taskAnswers, setTaskAnswers }: {
  p: PaperFull; showAnswers: boolean; onBack?: () => void;
  notes?: Record<string, string>; setNotes?: (f: (n: Record<string, string>) => Record<string, string>) => void;
  taskAnswers?: Record<string, TaskAnswer[]>; setTaskAnswers?: (f: (n: Record<string, TaskAnswer[]>) => Record<string, TaskAnswer[]>) => void;
}) {
  let n = 0;
  const subject = useSubjects().data?.find((x) => x.id === p.subjectId);
  return (
    <div className="paper__sheet">
      {onBack && <button className="btn btn--quiet" onClick={onBack}><Icon name="chevronLeft" />Retour</button>}
      {p.parts.map((part, i) => (
        <section key={part.title} className="sheet paper__part">
          <h2 className="paper__part-title"><span className="mono">{['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][i] ?? i + 1}.</span> {part.title} <span className="paper__pts mono">{fr(part.points)} pt</span></h2>
          {part.intro && <div className="paper__context"><Markdown>{part.intro}</Markdown></div>}
          <ol className="paper__questions">
            {part.questions.map((q) => {
              n++;
              return (
                <li key={q.id} className="paper__q">
                  <div className="paper__q-head"><span className="paper__q-n mono">Q{n}</span><span className="paper__pts mono">{fr(q.points)} pt</span></div>
                  <div className="paper__q-body"><Markdown>{q.prompt}</Markdown></div>
                  {/* En épreuve : pas d'aide, pas de correction ; en lecture : aides et vérification question par question. */}
                  {q.needs.length > 0 && !setNotes && subject && <CourseHelp needs={q.needs} subjectId={subject.id} code={subject.code} what="question" />}
                  {q.aids.length > 0 && !setNotes && <Aids aids={q.aids} />}
                  {q.tasks.length > 0 && (
                    <Tasks
                      tasks={q.tasks}
                      keyPrefix={q.id}
                      mode={setTaskAnswers ? 'exam' : 'practice'}
                      value={taskAnswers?.[q.id]}
                      onValue={setTaskAnswers ? (v) => setTaskAnswers((all) => ({ ...all, [q.id]: v })) : undefined}
                    />
                  )}
                  {setNotes && (
                    <textarea
                      className="input paper__draft"
                      rows={3}
                      placeholder="Brouillon (facultatif, reste sur cet écran) : tes calculs, ta réponse…"
                      value={notes?.[q.id] ?? ''}
                      onChange={(e) => setNotes((x) => ({ ...x, [q.id]: e.target.value }))}
                    />
                  )}
                  {showAnswers && <Answer q={q} />}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** Bouton qui ouvre un PDF d'origine (sujet ou corrigé) dans le panneau latéral. */
function OriginalPdf({ subjectId, code, file, label = 'Sujet d’origine (PDF)' }: { subjectId: string; code: string; file: string; label?: string }) {
  const { open } = useSourcePanel();
  return <button className="btn btn--quiet btn--sm" onClick={() => open(subjectId, code, { file, page: 1 })}><Icon name="file" />{label}</button>;
}

function Answer({ q }: { q: PaperQuestion }) {
  return (
    <div className="paper__answer">
      <p className="paper__answer-label">
        <Icon name="lightbulb" />Corrigé
        {q.answerBy === 'prof' && <span className="badge badge--corrige"><Icon name="shield" />du prof</span>}
        {q.answerBy === 'ia' && <AiBadge title="Corrigé rédigé par une IA.">Rédigé par IA</AiBadge>}
      </p>
      <Solution>{q.answer}</Solution>
      {q.grading.length > 0 && (
        <>
          <p className="paper__answer-label paper__answer-label--grading"><Icon name="check" />Barème</p>
          <ul className="paper__grading">{q.grading.map((g) => <li key={g}><Markdown>{g}</Markdown></li>)}</ul>
        </>
      )}
      {q.refs.length > 0 && (
        <p className="paper__refs">
          <span className="faint">Dans le cours :</span>
          {q.refs.map((r) => (
            <Link key={`${r.chapter}#${r.section ?? ''}`} className="chip-link" to={`/chapitres/${r.chapter}${r.section ? `#${r.section}` : ''}`}>
              <Icon name="book" /><span className="mono">{r.label}</span> {r.title}
            </Link>
          ))}
        </p>
      )}
    </div>
  );
}

function Composing({ p, deadline, notes, setNotes, taskAnswers, setTaskAnswers, onDone }: {
  p: PaperFull; deadline: number; notes: Record<string, string>;
  setNotes: (f: (n: Record<string, string>) => Record<string, string>) => void;
  taskAnswers: Record<string, TaskAnswer[]>; setTaskAnswers: (f: (n: Record<string, TaskAnswer[]>) => Record<string, TaskAnswer[]>) => void;
  onDone: (late: boolean) => void;
}) {
  const [now, setNow] = useState(Date.now());
  const [confirm, setConfirm] = useState(false);
  const fired = useRef(false);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  const left = Math.max(0, Math.round((deadline - now) / 1000));
  useEffect(() => {
    if (left === 0 && !fired.current) {
      fired.current = true;
      onDone(true);
    }
  }, [left, onDone]);

  return (
    <>
      <header className="exam__bar sheet paper__bar">
        <strong>{p.title}</strong>
        <div className={`exam__clock mono${left <= 600 ? ' exam__clock--low' : ''}`} role="timer" aria-label={`Temps restant ${formatDuration(left)}`}>{formatDuration(left)}</div>
        <button className="btn btn--primary" onClick={() => setConfirm(true)}>Rendre la copie</button>
      </header>
      <Notice tone="blue" title="Compose comme le jour J">Sans document ni recherche. Écris sur papier ou dans les brouillons ; à la fin, le corrigé et le barème s’affichent et tu te notes question par question.</Notice>
      <Sheet p={p} showAnswers={false} notes={notes} setNotes={setNotes} taskAnswers={taskAnswers} setTaskAnswers={setTaskAnswers} />
      {confirm && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setConfirm(false)}>
          <div className="dialog sheet" role="alertdialog" aria-modal="true" aria-labelledby="rendre" onClick={(e) => e.stopPropagation()}>
            <h2 id="rendre">Rendre la copie ?</h2>
            <p className="muted">Il reste <span className="mono">{formatDuration(left)}</span>. Le corrigé s’affiche ensuite : on ne revient pas à l’épreuve.</p>
            <div className="row-actions">
              <button className="btn btn--primary" onClick={() => onDone(false)} autoFocus>Rendre et me corriger</button>
              <button className="btn" onClick={() => setConfirm(false)}>Continuer</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Grading({ p, notes, taskAnswers, scores, setScores, late, recorded, onFinish }: {
  p: PaperFull; notes: Record<string, string>; taskAnswers: Record<string, TaskAnswer[]>; scores: Record<string, number>;
  setScores: (f: (s: Record<string, number>) => Record<string, number>) => void; late: boolean; recorded: boolean; onFinish: () => void;
}) {
  const questions = useMemo(() => p.parts.flatMap((part) => part.questions), [p]);
  // Les questions interactives sont corrigées par le site : la note proposée est celle des tâches, arrondie au demi-point.
  // L'étudiant peut la modifier (une question peut aussi comporter une partie rédigée).
  useEffect(() => {
    setScores((prev) => {
      const next = { ...prev };
      for (const q of questions) {
        if (!q.tasks.length || next[q.id] !== undefined || !taskAnswers[q.id]) continue;
        const mean = meanScore(q.tasks.map((t, i) => gradeTask(t, taskAnswers[q.id]?.[i] ?? (t.type === 'choice' ? [] : t.type === 'fill' ? t.blanks.map(() => '') : t.type === 'order' ? [] : t.pairs.map(() => null)))));
        next[q.id] = Math.round(mean * q.points * 2) / 2;
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const graded = questions.filter((q) => scores[q.id] !== undefined).length;
  const total = sum(scores);
  let n = 0;
  return (
    <>
      {late && <Notice tone="amber" title="Temps écoulé">La copie a été ramassée à la fin du temps. Corrige-toi honnêtement : ce qui n’est pas écrit ne rapporte rien.</Notice>}
      <header className="paper__gradebar sheet">
        <strong>Correction</strong>
        <span className="mono paper__running">{fr(total)} / {fr(p.points)}</span>
        <span className="faint">{graded} question{graded > 1 ? 's' : ''} notée{graded > 1 ? 's' : ''} sur {questions.length}</span>
        <button className="btn btn--primary" onClick={onFinish} disabled={graded < questions.length} title={graded < questions.length ? 'Note chaque question (0 si rien de juste)' : undefined}>
          {recorded ? 'Enregistrer ma note' : 'Voir ma note'}
        </button>
      </header>
      {p.parts.map((part, i) => (
        <section key={part.title} className="sheet paper__part">
          <h2 className="paper__part-title"><span className="mono">{['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][i] ?? i + 1}.</span> {part.title}</h2>
          {part.intro && <details className="paper__context-fold"><summary>Rappel de l’énoncé</summary><Markdown>{part.intro}</Markdown></details>}
          <ol className="paper__questions">
            {part.questions.map((q) => {
              n++;
              const v = scores[q.id];
              const steps = Array.from({ length: Math.round(q.points * 2) + 1 }, (_, k) => k / 2);
              return (
                <li key={q.id} className="paper__q">
                  <div className="paper__q-head"><span className="paper__q-n mono">Q{n}</span><span className="paper__pts mono">{fr(q.points)} pt</span></div>
                  <div className="paper__q-body"><Markdown>{q.prompt}</Markdown></div>
                  {q.tasks.length > 0 && (
                    <Tasks tasks={q.tasks} keyPrefix={`${q.id}-review`} mode={taskAnswers[q.id] ? 'review' : 'practice'} value={taskAnswers[q.id]} />
                  )}
                  {notes[q.id] && <div className="paper__mine"><p className="faint">Ton brouillon</p><pre>{notes[q.id]}</pre></div>}
                  <Answer q={q} />
                  <div className="paper__score" role="radiogroup" aria-label={`Points obtenus à la question ${n}`}>
                    <span className="faint">Je m’accorde :</span>
                    {steps.map((x) => (
                      <button key={x} role="radio" aria-checked={v === x} className={`paper__score-btn mono${v === x ? ' is-on' : ''}`} onClick={() => setScores((s) => ({ ...s, [q.id]: x }))}>{fr(x)}</button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </>
  );
}

function Result({ p, scores, onTwenty, onAgain }: { p: PaperFull; scores: Record<string, number>; onTwenty: number; onAgain: () => void }) {
  const nav = useNavigate();
  const weak = p.parts.flatMap((part) => part.questions).filter((q) => (scores[q.id] ?? 0) < q.points / 2);
  const refs = [...new Map(weak.flatMap((q) => q.refs).map((r) => [`${r.chapter}#${r.section ?? ''}`, r])).values()];
  const tone = onTwenty >= 12 ? 'green' : onTwenty >= 6 ? 'amber' : 'red';
  return (
    <section className="sheet summary">
      <h1>Copie corrigée</h1>
      <p className={`grade-line grade-line--${tone}`}>
        <span className="mono grade-line__n">{fr(onTwenty)}</span><span className="faint">/20</span>
      </p>
      {onTwenty < 6 && <Notice tone="red" title="Sous le seuil de 6/20">Ce serait éliminatoire : reprends en priorité les fiches ci-dessous.</Notice>}
      <h2 className="summary__h">{refs.length ? 'À revoir dans le cours' : 'Rien sous la moitié des points : bravo'}</h2>
      {refs.length > 0 && (
        <p className="paper__refs paper__refs--list">
          {refs.map((r) => (
            <Link key={`${r.chapter}#${r.section ?? ''}`} className="chip-link" to={`/chapitres/${r.chapter}${r.section ? `#${r.section}` : ''}`}>
              <Icon name="book" /><span className="mono">{r.label}</span> {r.title}
            </Link>
          ))}
        </p>
      )}
      <div className="row-actions">
        <button className="btn btn--primary" onClick={onAgain}><Icon name="refresh" />Revenir au sujet</button>
        <Link className="btn" to={`/matieres/${p.subjectId}/${p.kind === 'annale' ? 'annales' : 'exos'}`}>Autres sujets</Link>
        <button className="btn btn--quiet" onClick={() => nav('/planning')}>Caser une révision dans le planning</button>
      </div>
    </section>
  );
}
