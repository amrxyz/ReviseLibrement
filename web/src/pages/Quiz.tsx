import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError, type AnswerResult, type PublicQuestion } from '../api';
import { useRefreshProgress, useSubjects } from '../hooks';
import { subjStyle } from '../lib';
import { Icon } from '../components/Icon';
import { Markdown, Mi } from '../components/Markdown';
import { expectedText, isAnswered, QuestionView, type Response } from '../components/Question';
import { ReportButton } from '../components/ReportButton';
import { emit } from '../agent/signals';
import { SourceChip } from '../components/SourcePanel';
import { AiBadge, Empty, ErrorNote, Notice, OriginBadge, Spinner, SubjectTag } from '../components/ui';

export function Quiz() {
  const [params] = useSearchParams();
  const subject = params.get('subject') ?? undefined;
  const chapter = params.get('chapter') ?? undefined;
  const n = params.get('n') ?? '10';
  const qs = new URLSearchParams({ n, ...(subject ? { subject } : {}), ...(chapter ? { chapter } : {}) }).toString();
  const session = useQuery({ queryKey: ['quiz', qs], queryFn: () => api.get<{ questions: PublicQuestion[]; available: number }>(`/quiz/session?${qs}`), staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, retry: false });
  const subjects = useSubjects();

  if (session.isLoading || subjects.isLoading) return <div className="page page--narrow"><Spinner /></div>;
  if (session.error instanceof ApiError && session.error.code === 'empty') {
    return <div className="page page--narrow"><Empty title="Pas de question pour cette sélection" action={<Link className="btn" to="/matieres">Choisir une matière</Link>}>Aucun QCM n’est encore publié ici.</Empty></div>;
  }
  if (session.error || !session.data || !subjects.data) return <div className="page page--narrow"><ErrorNote error={session.error} /></div>;
  return <QuizRun questions={session.data.questions} />;
}

interface Done { q: PublicQuestion; value: Response; result: AnswerResult }

function QuizRun({ questions }: { questions: PublicQuestion[] }) {
  const nav = useNavigate();
  const subjects = useSubjects().data!;
  const refresh = useRefreshProgress();
  const [i, setI] = useState(0);
  const [value, setValue] = useState<Response>(null);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [done, setDone] = useState<Done[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);

  const q = questions[i];
  const subj = q ? subjects.find((s) => s.id === q.subjectId) : undefined;

  useEffect(() => () => refresh(), [refresh]);
  useEffect(() => { if (result) nextBtn.current?.focus(); }, [result]);

  async function validate() {
    if (!q || busy || result || !isAnswered(q, value)) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<AnswerResult>('/quiz/answer', { questionId: q.id, response: value });
      setResult(r);
      emit({ type: 'answer', chapterId: q.chapterId, correct: r.correct });
      setDone((d) => [...d, { q, value, result: r }]);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Réponse non enregistrée.');
    } finally {
      setBusy(false);
    }
  }
  function next() {
    setI((x) => x + 1);
    setValue(null);
    setResult(null);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('textarea')) return;
      if (e.key === 'Escape') { nav(-1); return; }
      // Entrée valide aussi quand le focus est sur une réponse (bouton d'un groupe de choix) : sinon le
      // navigateur « reclique » la réponse et rien ne se passe, alors que le bouton affiche « Entrée ».
      const btn = (e.target as HTMLElement).closest('button');
      if (e.key === 'Enter' && (!btn || btn.closest('[role=radiogroup],[role=group],[role=listbox]'))) {
        e.preventDefault();
        result ? next() : void validate();
      }
      if (!result && q && (q.type === 'mcq') && /^[1-9]$/.test(e.key) && !(e.target as HTMLElement).closest('input')) {
        const idx = Number(e.key) - 1;
        if (idx < (q.choices?.length ?? 0)) setValue(idx);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!q) {
    const good = done.filter((d) => d.result.correct).length;
    const missed = done.filter((d) => !d.result.correct);
    return (
      <div className="page page--narrow">
        <section className="sheet summary" aria-labelledby="fin">
          <h1 id="fin">QCM terminé</h1>
          <p className="page__lede"><span className="mono">{good}</span> bonne{good > 1 ? 's' : ''} réponse{good > 1 ? 's' : ''} sur <span className="mono">{done.length}</span>.</p>
          {missed.length > 0 ? (
            <>
              <h2 className="summary__h">À reprendre</h2>
              <ul className="missed">
                {missed.map((d) => (
                  <li key={d.q.id}>
                    <Markdown>{d.q.prompt}</Markdown>
                    <p className="muted"><Icon name="check" /> <Mi>{expectedText(d.q, d.result.expected)}</Mi></p>
                  </li>
                ))}
              </ul>
              <p className="faint">Ces questions sont ajoutées à ton carnet d’erreurs et reviendront en priorité.</p>
            </>
          ) : (
            <Notice tone="green" title="Sans faute">Les questions déjà réussies reviendront plus tard, après celles que tu n’as pas encore vues.</Notice>
          )}
          <div className="row-actions">
            <button className="btn btn--primary" onClick={() => window.location.reload()}><Icon name="refresh" /> Nouvelle série</button>
            <Link className="btn" to="/erreurs">Carnet d’erreurs</Link>
            <button className="btn btn--quiet" onClick={() => nav(-1)}>Terminer</button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="page page--narrow quiz study subj" style={subj ? subjStyle(subj.color) : undefined}>
      <header className="study__bar">
        <button className="btn btn--quiet btn--sm" onClick={() => nav(-1)} aria-label="Quitter le QCM"><Icon name="chevronLeft" /> Quitter</button>
        <div className="study__progress" role="progressbar" aria-valuemin={0} aria-valuemax={questions.length} aria-valuenow={i} aria-label="Progression du QCM">
          <div className="study__ticks" style={{ width: `${(i / questions.length) * 100}%` }} />
        </div>
        <span className="mono study__count">{i + 1}<span className="faint"> / {questions.length}</span></span>
      </header>

      <section className="sheet question-sheet">
        <div className="flashcard__meta">
          {subj && <SubjectTag subject={subj} to={`/matieres/${subj.id}`} />}
          <span className="difficulty" aria-label={`Difficulté ${q.difficulty} sur 3`}>{[1, 2, 3].map((n) => <i key={n} className={n <= q.difficulty ? 'on' : ''} />)}</span>
          <AiBadge title="Cette question a été écrite par une IA.">Question rédigée par IA</AiBadge>
        </div>
        <QuestionView q={q} value={value} onChange={setValue} locked={!!result} expected={result?.expected} />

        {!result ? (
          <div className="question__actions">
            <button className="btn btn--primary btn--lg" onClick={() => void validate()} disabled={!isAnswered(q, value) || busy}>Valider <kbd>Entrée</kbd></button>
          </div>
        ) : (
          <div className={`feedback feedback--${result.correct ? 'right' : result.score > 0 ? 'partial' : 'wrong'}`} role="status">
            <p className="feedback__verdict">
              <Icon name={result.correct ? 'check' : 'x'} />
              {result.correct ? 'Correct' : result.score > 0 ? 'Partiellement juste' : 'Incorrect'}
              {!result.correct && <span className="feedback__expected"> — réponse : <strong><Mi>{expectedText(q, result.expected)}</Mi></strong></span>}
            </p>
            <Markdown>{result.explanation}</Markdown>
            <div className="flashcard__src">
              <OriginBadge origin={result.origin} />
              {subj && result.src[0] && <SourceChip subjectId={subj.id} code={subj.code} src={result.src[0]} />}
              <ReportButton itemType="question" itemId={q.id} />
            </div>
            <button ref={nextBtn} className="btn btn--primary" onClick={next}>{i + 1 < questions.length ? 'Question suivante' : 'Voir le résultat'} <kbd>Entrée</kbd></button>
          </div>
        )}
        {error && <Notice tone="red" title="Réponse non enregistrée">{error}</Notice>}
      </section>
    </div>
  );
}
