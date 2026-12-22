import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError, type MockResult, type MockRow, type PublicQuestion } from '../api';
import { useRefreshProgress, useSubjects } from '../hooks';
import { formatDuration, shortDate, subjStyle } from '../lib';
import { Icon } from '../components/Icon';
import { Markdown, Mi } from '../components/Markdown';
import { expectedText, isAnswered, QuestionView, type Response } from '../components/Question';
import { SourceChip } from '../components/SourcePanel';
import { AiBadge, Empty, ErrorNote, Notice, Spinner, SubjectTag } from '../components/ui';

interface Started { id: number; startedAt: number; limitMin: number; questions: PublicQuestion[] }

export function MockPage() {
  const [params] = useSearchParams();
  const subjects = useSubjects();
  const history = useQuery({ queryKey: ['mocks'], queryFn: async () => (await api.get<{ mocks: MockRow[] }>('/mock')).mocks });
  const [started, setStarted] = useState<Started | null>(null);
  const [result, setResult] = useState<MockResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [subjectId, setSubjectId] = useState(params.get('subject') ?? '');
  const [count, setCount] = useState(20);
  const [minutes, setMinutes] = useState<number | ''>('');

  if (subjects.isLoading) return <div className="page page--narrow"><Spinner /></div>;
  if (subjects.error || !subjects.data) return <div className="page"><ErrorNote error={subjects.error} /></div>;
  const eligible = subjects.data.filter((s) => s.mine && s.stats.counts.questions >= 3);
  const chosen = subjects.data.find((s) => s.id === subjectId);

  async function start() {
    if (!subjectId) return;
    setBusy(true);
    setError(null);
    try {
      const s = await api.post<Started>('/mock/start', { subjectId, count, ...(minutes ? { minutes } : {}) });
      setStarted(s);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Impossible de démarrer le DS blanc.');
    } finally {
      setBusy(false);
    }
  }

  if (started && !result) return <Exam started={started} subjectId={subjectId} onDone={(r) => { setResult(r); setStarted(null); }} />;
  if (result) return <Result result={result} subjectId={subjectId} onAgain={() => setResult(null)} />;

  return (
    <div className="page page--narrow">
      <header className="page__head">
        <div>
          <h1>QCM chronométré</h1>
          <p className="page__lede">Une série de QCM tirée dans tout le programme d’une matière, chronométrée, corrigée d’un bloc à la fin. Pour un sujet rédigé complet, va aux <Link to="/examens">examens blancs</Link>.</p>
        </div>
      </header>

      <section className="sheet" aria-labelledby="new-mock">
        <div className="sheet__head"><h2 id="new-mock">Nouvelle épreuve</h2></div>
        {eligible.length === 0 ? (
          <Empty title="Pas encore assez de questions">Un DS blanc demande au moins 3 questions dans une matière. Les matières à examen reçoivent leurs QCM au fil du traitement des supports.</Empty>
        ) : (
          <form className="mock-form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
            <div className="field">
              <label htmlFor="subj">Matière</label>
              <select id="subj" className="select" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} required>
                <option value="" disabled>Choisir…</option>
                {eligible.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.stats.counts.questions} questions)</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="cnt">Nombre de questions</label>
              <input id="cnt" type="number" min={3} max={60} className="input num" value={count} onChange={(e) => setCount(Number(e.target.value))} />
            </div>
            <div className="field">
              <label htmlFor="min">Durée (min)</label>
              <input id="min" type="number" min={5} max={300} className="input num" placeholder={chosen?.exam.durationMin ? String(chosen.exam.durationMin) : `${Math.round(count * 2.5)} (auto)`} value={minutes} onChange={(e) => setMinutes(e.target.value ? Number(e.target.value) : '')} />
              <span className="hint">Vide : durée réelle du DS si elle est connue, sinon 2,5 min par question.</span>
            </div>
            <button
              className="btn btn--primary btn--lg"
              disabled={!subjectId || busy}
              title={subjectId ? undefined : 'Choisis d’abord une matière'}
            >
              Démarrer le chronomètre
            </button>
            {error && <p className="form-error" role="alert">{error}</p>}
          </form>
        )}
      </section>

      <section className="sheet" aria-labelledby="hist">
        <div className="sheet__head"><h2 id="hist">Historique</h2></div>
        {history.data && history.data.length > 0 ? (
          <table className="sources">
            <thead><tr><th>Date</th><th>Matière</th><th className="num">Note</th><th className="num">Durée</th></tr></thead>
            <tbody>
              {history.data.map((m) => {
                const s = subjects.data!.find((x) => x.id === m.subjectId);
                return (
                  <tr key={m.id}>
                    <td className="mono">{shortDate(new Date(m.startedAt).toISOString())}</td>
                    <td>{s ? <SubjectTag subject={s} to={`/matieres/${s.id}`} /> : m.subjectId}</td>
                    <td className="num mono"><strong>{m.onTwenty.toString().replace('.', ',')}</strong><span className="faint">/20</span></td>
                    <td className="num mono">{m.minutes} / {m.limitMin} min</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <Empty title="Aucun DS blanc passé">Ton premier apparaîtra ici avec sa note sur 20.</Empty>
        )}
      </section>
    </div>
  );
}

function Exam({ started, subjectId, onDone }: { started: Started; subjectId: string; onDone: (r: MockResult) => void }) {
  const subjects = useSubjects().data!;
  const subj = subjects.find((s) => s.id === subjectId);
  const refresh = useRefreshProgress();
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Response>>({});
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(Date.now());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(false);

  const deadline = started.startedAt + started.limitMin * 60_000;
  const left = Math.max(0, Math.round((deadline - now) / 1000));
  const q = started.questions[i]!;
  const unanswered = useMemo(() => started.questions.filter((x) => !isAnswered(x, answers[x.id] ?? null)).length, [started, answers]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  async function finish() {
    if (finished.current) return;
    finished.current = true;
    setBusy(true);
    try {
      const r = await api.post<MockResult>(`/mock/${started.id}/finish`, { answers });
      refresh();
      onDone(r);
    } catch (e) {
      finished.current = false;
      setError(e instanceof ApiError ? e.message : 'Correction impossible.');
      setBusy(false);
    }
  }

  // Temps écoulé : on rend la copie automatiquement.
  useEffect(() => {
    if (left === 0 && !finished.current) void finish();
  });

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const low = left <= 300;
  return (
    <div className="page page--reader exam subj" style={subj ? subjStyle(subj.color) : undefined}>
      <header className="exam__bar sheet">
        <div className="exam__id">
          {subj && <SubjectTag subject={subj} />}
          <strong>DS blanc · {subj?.short}</strong>
        </div>
        <div className={`exam__clock mono${low ? ' exam__clock--low' : ''}`} role="timer" aria-label={`Temps restant ${formatDuration(left)}`}>{formatDuration(left)}</div>
        <button className="btn btn--primary" onClick={() => setConfirm(true)} disabled={busy}>Rendre la copie</button>
      </header>

      <div className="exam__grid">
        <nav className="exam__nav sheet" aria-label="Questions">
          <ol>
            {started.questions.map((x, k) => (
              <li key={x.id}>
                <button className={`qdot${k === i ? ' qdot--cur' : ''}${isAnswered(x, answers[x.id] ?? null) ? ' qdot--done' : ''}${flagged.has(x.id) ? ' qdot--flag' : ''}`} onClick={() => setI(k)} aria-label={`Question ${k + 1}${isAnswered(x, answers[x.id] ?? null) ? ', répondue' : ''}${flagged.has(x.id) ? ', marquée' : ''}`} aria-current={k === i ? 'step' : undefined}>
                  <span className="mono">{k + 1}</span>
                </button>
              </li>
            ))}
          </ol>
          <p className="faint exam__legend">Case pleine = répondue. Point rouge = à revoir.</p>
        </nav>

        <section className="sheet question-sheet">
          <div className="flashcard__meta">
            <span className="mono">Question {i + 1} sur {started.questions.length}</span>
            <AiBadge title="Les questions de ce DS blanc ont été écrites par l'IA (Claude), pas par ton enseignant : elles s'entraînent à la méthode, pas au sujet réel.">Questions rédigées par IA</AiBadge>
          </div>
          <QuestionView key={q.id} q={q} value={answers[q.id] ?? null} onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} />
          <div className="question__actions question__actions--split">
            <button className="btn btn--quiet" onClick={() => setFlagged((f) => { const n = new Set(f); n.has(q.id) ? n.delete(q.id) : n.add(q.id); return n; })} aria-pressed={flagged.has(q.id)}>
              <Icon name="flag" /> {flagged.has(q.id) ? 'Marquée à revoir' : 'Marquer à revoir'}
            </button>
            <div className="row-actions">
              <button className="btn" onClick={() => setI((x) => Math.max(0, x - 1))} disabled={i === 0}><Icon name="chevronLeft" /> Précédente</button>
              <button className="btn btn--primary" onClick={() => setI((x) => Math.min(started.questions.length - 1, x + 1))} disabled={i === started.questions.length - 1}>Suivante <Icon name="chevronRight" /></button>
            </div>
          </div>
        </section>
      </div>

      {confirm && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setConfirm(false)}>
          <div className="dialog sheet" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="dlg-title">Rendre la copie ?</h2>
            <p className="muted">
              {unanswered > 0 ? <><strong className="mono">{unanswered}</strong> question{unanswered > 1 ? 's' : ''} sans réponse. </> : 'Toutes les questions ont une réponse. '}
              Il restera <span className="mono">{formatDuration(left)}</span>. La correction est définitive.
            </p>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="row-actions">
              <button className="btn btn--primary" onClick={() => void finish()} disabled={busy} autoFocus>Rendre et corriger</button>
              <button className="btn" onClick={() => setConfirm(false)}>Continuer l’épreuve</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Result({ result, subjectId, onAgain }: { result: MockResult; subjectId: string; onAgain: () => void }) {
  const nav = useNavigate();
  const subjects = useSubjects().data!;
  const subj = subjects.find((s) => s.id === subjectId);
  const [open, setOpen] = useState<string | null>(null);
  const wrong = result.results.filter((r) => !r.correct);
  const grade = result.onTwenty;
  const tone = grade >= 12 ? 'green' : grade >= 6 ? 'amber' : 'red';

  return (
    <div className="page page--narrow">
      <section className="sheet summary" aria-labelledby="res">
        <h1 id="res">Copie corrigée</h1>
        <p className={`grade-line grade-line--${tone}`}>
          <span className="mono grade-line__n">{grade.toString().replace('.', ',')}</span><span className="faint">/20</span>
          <span className="muted"> — {Math.round(result.score * 10) / 10} sur {result.max} points · {Math.round(result.elapsedMin)} min sur {result.limitMin}</span>
        </p>
        {result.overtime && <Notice tone="amber" title="Dépassement du temps">Tu as rendu après la limite : c’est une raison de plus de s’entraîner à la vitesse.</Notice>}
        {grade < 6 && <Notice tone="red" title="Sous le seuil de 6/20">Ce serait éliminatoire le jour J. Reprends les questions ratées ci-dessous.</Notice>}
        {subj && grade >= 6 && grade < 10 && <p className="faint">Seuil à franchir : <span className="mono">{subj.threshold ?? 6}/20</span> par matière.</p>}

        <h2 className="summary__h">{wrong.length ? `À reprendre (${wrong.length})` : 'Sans faute'}</h2>
        <ul className="missed">
          {wrong.map((r) => (
            <li key={r.id}>
              <button className="missed__toggle" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                <span className="missed__q"><Markdown>{r.prompt}</Markdown></span>
                <Icon name={open === r.id ? 'chevronDown' : 'chevronRight'} />
              </button>
              {open === r.id && (
                <div className="missed__detail">
                  <p><span className="label">Réponse attendue</span> <strong><Mi>{expectedText({ id: r.id, type: r.type, prompt: r.prompt, choices: r.choices, difficulty: 2, tags: [], chapterId: r.chapterId, subjectId } as PublicQuestion, r.expected)}</Mi></strong></p>
                  {!r.answered && <p className="faint">Tu n’avais pas répondu.</p>}
                  <Markdown>{r.explanation}</Markdown>
                  {subj && r.src[0] && <SourceChip subjectId={subj.id} code={subj.code} src={r.src[0]} />}
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="faint">Les erreurs sont ajoutées au carnet et reviendront en priorité.</p>
        <div className="row-actions">
          <button className="btn btn--primary" onClick={onAgain}><Icon name="refresh" /> Un autre DS blanc</button>
          <Link className="btn" to="/erreurs">Carnet d’erreurs</Link>
          <button className="btn btn--quiet" onClick={() => nav('/')}>Terminer</button>
        </div>
      </section>
    </div>
  );
}
