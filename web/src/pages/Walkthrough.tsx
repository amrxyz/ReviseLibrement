import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type SubjectSummary, type Walkthrough, type WalkResult, type WalkStep } from '../api';
import { useExpress, useRefreshProgress, useSubjects } from '../hooks';
import { subjStyle } from '../lib';
import { ExamStatement } from '../components/ExamStatement';
import { Icon } from '../components/Icon';
import { Markdown, Mi } from '../components/Markdown';
import { Empty, ErrorNote, Notice, Spinner } from '../components/ui';

/**
 * Un exercice d'annale pas à pas : à chaque question on choisit la méthode, la formule puis la conclusion. Aucun calcul
 * à faire : le bon choix donne son résultat, et ce qu'on a établi reste sous les yeux pour la suite.
 */
const KIND: Record<WalkStep['kind'], string> = { methode: 'La méthode', formule: 'La formule', resultat: 'Le résultat', conclusion: 'La conclusion' };

/** Où en est une étape : les mauvais choix déjà tentés (et pourquoi), puis le bon. */
interface Progress { wrong: Record<number, string>; ok?: { choice: number; why: string; gives: string | null } }

const shuffle = <T,>(list: T[]): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
};

export function WalkthroughPage() {
  const { subjectId, walkId } = useParams();
  const q = useExpress(subjectId);
  const subjects = useSubjects();
  const qc = useQueryClient();
  const refresh = useRefreshProgress();
  const [run, setRun] = useState(0);
  useEffect(() => () => {
    void qc.invalidateQueries({ queryKey: ['express', subjectId] });
    refresh();
  }, [qc, refresh, subjectId]);

  if (q.isLoading || subjects.isLoading) return <div className="page page--narrow"><Spinner /></div>;
  const subject = subjects.data?.find((s) => s.id === subjectId);
  if (q.error || !q.data || !subject) return <div className="page page--narrow"><ErrorNote error={q.error} /></div>;
  const index = q.data.walkthroughs.findIndex((w) => w.id === walkId);
  const walk = q.data.walkthroughs[index];
  if (!walk) {
    return <div className="page page--narrow"><Empty title="Exercice introuvable" action={<Link className="btn" to={`/special-examen/${subjectId}`}>Voir les exercices</Link>}>Il a peut-être été renommé.</Empty></div>;
  }
  return <Walk key={`${walk.id}-${run}`} subject={subject} walk={walk} next={q.data.walkthroughs[index + 1]} onRestart={() => { setRun(run + 1); window.scrollTo({ top: 0 }); }} />;
}

function Walk({ subject, walk, next, onRestart }: { subject: SubjectSummary; walk: Walkthrough; next: Walkthrough | undefined; onRestart(): void }) {
  const nav = useNavigate();
  const [qi, setQi] = useState(0);
  const [done, setDone] = useState<Record<string, Progress>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLElement | null>(null);
  const setTail = useCallback((el: HTMLElement | null) => { if (el) tail.current = el; }, []);
  // « Exercice suivant » arrive depuis le bas du bilan : on repart du haut.
  useEffect(() => { window.scrollTo({ top: 0 }); }, []);
  // L'ordre des réponses change à chaque passage, et reste le même tant qu'on est dans l'exercice.
  const orders = useMemo(() => Object.fromEntries(walk.questions.flatMap((q) => q.steps.map((s) => [s.id, shuffle(s.choices.map((_, k) => k))]))), [walk]);

  const question = walk.questions[qi];
  const at = question ? question.steps.findIndex((s) => !done[s.id]?.ok) : -1;
  const current = at >= 0 ? question!.steps[at] : undefined;
  const solved = !!question && at < 0;
  const shown = question ? (solved ? question.steps : question.steps.slice(0, at + 1)) : [];
  const isSolved = (i: number): boolean => walk.questions[i]!.steps.every((s) => done[s.id]?.ok);
  const solvedCount = walk.questions.filter((_, i) => isSolved(i)).length;

  const leave = useCallback(() => nav(`/special-examen/${subject.id}`), [nav, subject.id]);
  const go = useCallback((i: number) => {
    setQi(i);
    setError(null);
    top.current?.scrollIntoView({ block: 'start' });
  }, []);

  // Après un bon choix, l'étape suivante (ou la rédaction) arrive sous les yeux.
  const found = shown.filter((s) => done[s.id]?.ok).length;
  const before = useRef({ qi, found });
  useEffect(() => {
    const grew = before.current.qi === qi && found > before.current.found;
    before.current = { qi, found };
    if (!grew) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    tail.current?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  }, [qi, found]);

  async function answer(step: WalkStep, k: number) {
    const state = done[step.id];
    if (pending || state?.ok || state?.wrong[k] !== undefined) return;
    setPending(step.id);
    setError(null);
    try {
      const r = await api.post<WalkResult>(`/express/${subject.id}/step`, { stepId: step.id, choice: k, first: !state });
      setDone((d) => {
        const cur = d[step.id] ?? { wrong: {} };
        return { ...d, [step.id]: r.correct ? { ...cur, ok: { choice: k, why: r.why, gives: r.gives } } : { ...cur, wrong: { ...cur.wrong, [k]: r.why } } };
      });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Réponse non enregistrée.');
    } finally {
      setPending(null);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, textarea')) return;
      if (e.key === 'Escape') { leave(); return; }
      if (e.key === 'Enter' && solved && !(e.target as HTMLElement).closest('a, summary, button')) { e.preventDefault(); go(qi + 1); return; }
      if (current && /^[1-4]$/.test(e.key)) {
        const k = orders[current.id]![Number(e.key) - 1];
        if (k !== undefined) void answer(current, k);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!question) return <End subject={subject} walk={walk} done={done} next={next} onRestart={onRestart} onReview={go} />;

  const keeps = walk.questions.slice(0, qi);
  return (
    <div ref={top} className="page page--narrow quiz study express walk subj" style={subjStyle(subject.color)}>
      <header className="study__bar">
        <button type="button" className="btn btn--quiet btn--sm" onClick={leave} aria-label="Quitter l’exercice"><Icon name="chevronLeft" /> Quitter</button>
        <div className="study__progress" role="progressbar" aria-valuemin={0} aria-valuemax={walk.questions.length} aria-valuenow={solvedCount} aria-label="Questions réussies">
          <div className="study__ticks" style={{ width: `${(solvedCount / walk.questions.length) * 100}%` }} />
        </div>
        <span className="mono study__count">{solvedCount}<span className="faint"> / {walk.questions.length}</span></span>
      </header>

      <section className="sheet question-sheet">
        <div className="walk__head">
          <span className="badge badge--kind">{walk.label}</span>
          <h1><Mi>{walk.title}</Mi></h1>
        </div>
        <nav className="walk__tabs" aria-label="Questions de l’exercice">
          {walk.questions.map((q, i) => (
            <button key={q.id} type="button" className={`walk__tab${isSolved(i) ? ' walk__tab--done' : ''}`} aria-current={i === qi ? 'step' : undefined} onClick={() => go(i)}>
              {q.label}{isSolved(i) && <Icon name="check" />}
            </button>
          ))}
        </nav>

        {keeps.length > 0 && (
          <details className="walk__keeps" open>
            <summary>Ce que tu as déjà<Icon name="chevronDown" /></summary>
            <ul>
              {keeps.map((q) => (
                <li key={q.id}><span className="walk__keeps-n mono">{q.label}</span><Markdown>{q.keep}</Markdown></li>
              ))}
            </ul>
          </details>
        )}

        <ExamStatement subject={subject} ex={walk} intro={question.intro} at={question.at} questionKey={`${walk.id}.${question.id}`} />

        <ol className="walk__steps">
          {shown.map((step, i) => {
            const state = done[step.id];
            const ok = state?.ok;
            return (
              <li key={step.id} ref={!solved && i === shown.length - 1 ? setTail : undefined} className={`walk__step${ok ? ' walk__step--done' : ''}`}>
                <p className="walk__kind"><span>{KIND[step.kind]}</span>{question.steps.length > 1 && <span className="mono faint">{i + 1}/{question.steps.length}</span>}</p>
                <Markdown className="md--question express__q">{step.q}</Markdown>
                {ok ? (
                  <>
                    <div className="walk__chosen"><Icon name="check" /><Markdown>{step.choices[ok.choice]!}</Markdown></div>
                    <div className="walk__why"><Markdown>{ok.why}</Markdown></div>
                    {ok.gives && <div className="walk__gives"><span className="walk__gives-label">Ça donne</span><Markdown>{ok.gives}</Markdown></div>}
                  </>
                ) : (
                  <div className="choices" role="group" aria-label="Propositions">
                    {orders[step.id]!.map((k, d) => {
                      const why = state?.wrong[k];
                      return (
                        <button key={k} type="button" className={`choice${why !== undefined ? ' choice--wrong' : ''}`} disabled={why !== undefined || pending !== null} onClick={() => void answer(step, k)}>
                          <span className="choice__key mono">{why !== undefined ? <Icon name="x" /> : d + 1}</span>
                          <span className="choice__text">
                            <Markdown>{step.choices[k]!}</Markdown>
                            {why !== undefined && <span className="walk__refus" role="status"><Mi>{why}</Mi></span>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        {solved && (
          <div ref={setTail} className="walk__copy" role="status">
            <p className="walk__copy-title"><Icon name="file" /> Sur ta copie</p>
            <Markdown>{question.copy}</Markdown>
            <div className="express__after">
              <button type="button" className="btn btn--primary" onClick={() => go(qi + 1)}>{qi + 1 < walk.questions.length ? 'Question suivante' : 'Voir le bilan'} <kbd>Entrée</kbd></button>
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => nav(`/examens/${walk.paper}`)}>Corrigé complet</button>
            </div>
          </div>
        )}
        {error && <Notice tone="red" title="Réponse non enregistrée">{error}</Notice>}
      </section>
    </div>
  );
}

/* ───────────── Bilan : le score au premier essai, puis toute la copie ───────────── */

function End({ subject, walk, done, next, onRestart, onReview }: { subject: SubjectSummary; walk: Walkthrough; done: Record<string, Progress>; next: Walkthrough | undefined; onRestart(): void; onReview(i: number): void }) {
  const steps = walk.questions.flatMap((q) => q.steps);
  const answered = steps.filter((s) => done[s.id]?.ok);
  const first = answered.filter((s) => Object.keys(done[s.id]!.wrong).length === 0).length;
  const skipped = steps.length - answered.length;
  useEffect(() => { window.scrollTo({ top: 0 }); }, []);
  return (
    <div className="page page--narrow express walk subj" style={subjStyle(subject.color)}>
      <section className="sheet summary" aria-labelledby="walk-fin">
        <span className="badge badge--kind">{walk.label}</span>
        <h1 id="walk-fin"><span className="mono">{first}</span> / <span className="mono">{answered.length}</span> choix justes du premier coup</h1>
        {skipped > 0 && <p className="muted">{skipped} étape{skipped > 1 ? 's' : ''} non faite{skipped > 1 ? 's' : ''}.</p>}
        <h2 className="summary__h">La copie complète</h2>
        <ol className="walk__recap">
          {walk.questions.map((q, i) => {
            const missed = q.steps.some((s) => done[s.id] && Object.keys(done[s.id]!.wrong).length > 0);
            return (
              <li key={q.id}>
                <button type="button" className={`walk__tab${missed ? ' walk__tab--again' : ''}`} onClick={() => onReview(i)} aria-label={`Revoir la question ${q.label}`}>{q.label}</button>
                <Markdown>{q.copy}</Markdown>
              </li>
            );
          })}
        </ol>
        <div className="row-actions">
          {next && <Link className="btn btn--primary" to={`/special-examen/${subject.id}/${next.id}`}>Exercice suivant <Icon name="arrowRight" /></Link>}
          <button type="button" className="btn" onClick={onRestart}><Icon name="refresh" /> Refaire cet exercice</button>
          <Link className="btn btn--quiet" to={`/special-examen/${subject.id}`}>Tous les exercices</Link>
        </div>
      </section>
    </div>
  );
}
