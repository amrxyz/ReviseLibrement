import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Express, type ExpressExercise, type ExpressQuestion, type ExpressResult, type ExpressType, type SubjectSummary } from '../api';
import { useExpress, useRefreshProgress, useSubjects } from '../hooks';
import { subjStyle } from '../lib';
import { Icon } from '../components/Icon';
import { Markdown, Mi } from '../components/Markdown';
import { ExamStatement } from '../components/ExamStatement';
import { AiBadge, Empty, ErrorNote, Notice, Spinner, SubjectTag } from '../components/ui';

/**
 * « Spécial examen » : les sujets des années passées, découpés dans leur PDF. Deux façons de les travailler, sans
 * rédaction : un exercice entier pas à pas (page Walkthrough), ou une série de questions éclair — la bonne formule ou
 * la bonne méthode en un clic.
 */
interface Item { ex: ExpressExercise; q: ExpressQuestion }
interface Session { title: string; items: Item[]; n: number }
interface Answered { item: Item; chosen: number; result: ExpressResult }

const shuffle = <T,>(list: T[]): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
};
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n > 1 ? many : one}`;

export function SpecialExamPage() {
  const { subjectId } = useParams();
  const q = useExpress(subjectId);
  const subjects = useSubjects();
  const [session, setSession] = useState<Session | null>(null);
  const qc = useQueryClient();
  const refresh = useRefreshProgress();

  const leave = useCallback(() => {
    setSession(null);
    void qc.invalidateQueries({ queryKey: ['express', subjectId] });
    window.scrollTo({ top: 0 });
  }, [qc, subjectId]);
  useEffect(() => () => refresh(), [refresh]);

  if (q.isLoading || subjects.isLoading) return <div className="page page--narrow"><Spinner /></div>;
  if (q.error instanceof ApiError && q.error.status === 404) {
    return <div className="page page--narrow"><Empty title="Pas encore de QCM spécial examen" action={<Link className="btn" to={`/matieres/${subjectId}`}>Retour à la matière</Link>}>Il n’existe que pour les matières dont les annales ont été découpées.</Empty></div>;
  }
  const subject = subjects.data?.find((s) => s.id === subjectId);
  if (q.error || !q.data || !subject) return <div className="page page--narrow"><ErrorNote error={q.error} /></div>;

  const start = (title: string, items: Item[]) => {
    if (!items.length) return;
    setSession({ title, items, n: Date.now() });
    window.scrollTo({ top: 0 });
  };
  return session
    ? <Run key={session.n} data={q.data} subject={subject} session={session} onLeave={leave} onStart={start} />
    : <Menu data={q.data} subject={subject} onStart={start} />;
}

/* ───────────── Menu : quoi réviser ───────────── */

function Recipe({ type }: { type: ExpressType }) {
  return (
    <div className="express__recipe">
      <ol>{type.steps.map((s) => <li key={s}><Markdown>{s}</Markdown></li>)}</ol>
      {type.traps.map((t) => (
        <div key={t} className="express__trap"><Icon name="errors" /><span><strong>Piège : </strong><Mi>{t}</Mi></span></div>
      ))}
    </div>
  );
}

/** Les exercices à dérouler pas à pas, sujet par sujet, avec les choix déjà réussis du premier coup. */
function Walkthroughs({ data }: { data: Express }) {
  const exams = [...new Set(data.walkthroughs.map((w) => w.label.split(' · ')[0]!))];
  return (
    <section className="sheet" aria-labelledby="express-pas">
      <div className="sheet__head"><h2 id="express-pas">Exercices pas à pas</h2><span className="muted">méthode → formule → conclusion, sans calcul</span></div>
      {exams.map((exam) => (
        <div key={exam} className="walk__exam">
          <h3>{exam}</h3>
          <ul className="walk__list">
            {data.walkthroughs.filter((w) => w.label.startsWith(`${exam} · `)).map((w) => {
              const steps = w.questions.flatMap((q) => q.steps);
              const ok = steps.filter((s) => s.last === true).length;
              return (
                <li key={w.id}>
                  <Link to={`/special-examen/${data.subjectId}/${w.id}`} className="walk__card">
                    <span className="walk__card-top"><span className="muted">{w.label.slice(exam.length + 3)}</span><span className="mono">{ok}/{steps.length}</span></span>
                    <strong><Mi>{w.title}</Mi></strong>
                    <span className="express__bar" aria-hidden><span style={{ width: `${(ok / steps.length) * 100}%` }} /></span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Menu({ data, subject, onStart }: { data: Express; subject: SubjectSummary; onStart(title: string, items: Item[]): void }) {
  const items = useMemo(() => data.exercises.flatMap((ex) => ex.questions.map((q) => ({ ex, q }))), [data]);
  const wrong = items.filter((i) => i.q.last === false);
  const fresh = items.filter((i) => i.q.last === null);
  const done = items.filter((i) => i.q.last === true).length;
  const exams = [...new Set(data.exercises.map((e) => e.label.split(' · ')[0]!))];

  return (
    <div className="page page--narrow express subj" style={subjStyle(subject.color)}>
      <header className="page__head">
        <div>
          <p className="express__crumb"><SubjectTag subject={subject} to={`/matieres/${subject.id}`} /> <Link to={`/matieres/${subject.id}/annales`}>Annales</Link></p>
          <h1>{data.title}</h1>
          <p className="page__lede">{data.summary}</p>
          <p className="faint ai-note"><Icon name="sparkle" /> Questions et étapes rédigées par IA d’après les sujets et leurs corrigés.</p>
        </div>
      </header>

      {data.walkthroughs.length > 0 && <Walkthroughs data={data} />}

      <section className="sheet" aria-labelledby="express-go">
        <div className="sheet__head">
          <h2 id="express-go">Questions éclair</h2>
          <span className="muted"><span className="mono">{done}</span> / <span className="mono">{items.length}</span> réussies</span>
        </div>
        <div className="express__go">
          <button type="button" className="btn btn--primary" onClick={() => onStart('Tous les sujets', items)}><Icon name="exam" /> Dans l’ordre ({items.length})</button>
          <button type="button" className="btn" onClick={() => onStart('Mélange', shuffle(items).slice(0, 15))}><Icon name="refresh" /> 15 au hasard</button>
          <button type="button" className="btn" disabled={!wrong.length} onClick={() => onStart('Mes erreurs', wrong)}><Icon name="errors" /> Mes erreurs ({wrong.length})</button>
          <button type="button" className="btn btn--quiet" disabled={!fresh.length} onClick={() => onStart('Pas encore vues', fresh)}>Pas encore vues ({fresh.length})</button>
        </div>
      </section>

      <section className="sheet" aria-labelledby="express-types">
        <div className="sheet__head"><h2 id="express-types">Par type d’exercice</h2><span className="muted">on te demande → ce que tu fais</span></div>
        <ul className="express__types">
          {data.types.map((t) => {
            const mine = items.filter((i) => i.q.type === t.id);
            if (!mine.length) return null;
            const ok = mine.filter((i) => i.q.last === true).length;
            return (
              <li key={t.id} className="express__type">
                <button type="button" className="express__type-go" onClick={() => onStart(t.title, mine)}>
                  <span className="express__type-title"><strong>{t.title}</strong><span className="mono">{ok}/{mine.length}</span></span>
                  <span className="express__type-spot"><Mi>{t.spot}</Mi></span>
                  <span className="express__bar" aria-hidden><span style={{ width: `${(ok / mine.length) * 100}%` }} /></span>
                </button>
                <details className="express__essentiel">
                  <summary>La méthode et les formules<Icon name="chevronDown" /></summary>
                  <Recipe type={t} />
                </details>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="sheet" aria-labelledby="express-sujets">
        <div className="sheet__head"><h2 id="express-sujets">Par sujet</h2><span className="muted">comme le jour J</span></div>
        <div className="express__go">
          {exams.map((name) => {
            const mine = items.filter((i) => i.ex.label.startsWith(`${name} · `));
            return (
              <button key={name} type="button" className="btn" onClick={() => onStart(name, mine)}>
                {name} <span className="faint mono">{mine.filter((i) => i.q.last === true).length}/{mine.length}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/* ───────────── Une série ───────────── */

function Run({ data, subject, session, onLeave, onStart }: { data: Express; subject: SubjectSummary; session: Session; onLeave(): void; onStart(title: string, items: Item[]): void }) {
  const nav = useNavigate();
  const [i, setI] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [result, setResult] = useState<ExpressResult | null>(null);
  const [done, setDone] = useState<Answered[]>([]);
  const [help, setHelp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);
  const top = useRef<HTMLDivElement>(null);

  const item = session.items[i];
  const type = item ? data.types.find((t) => t.id === item.q.type) : undefined;
  // L'ordre des réponses change à chaque passage : on ne retient pas une position.
  const order = useMemo(() => (item ? shuffle(item.q.choices.map((_, k) => k)) : []), [item]);

  useEffect(() => { if (result) nextBtn.current?.focus({ preventScroll: true }); }, [result]);

  async function answer(choice: number) {
    if (!item || chosen !== null) return;
    setChosen(choice);
    setError(null);
    try {
      const r = await api.post<ExpressResult>(`/express/${data.subjectId}/answer`, { questionId: item.q.id, choice });
      setResult(r);
      setDone((d) => [...d, { item, chosen: choice, result: r }]);
    } catch (e) {
      setChosen(null);
      setError(e instanceof ApiError ? e.message : 'Réponse non enregistrée.');
    }
  }
  function next() {
    setI((x) => x + 1);
    setChosen(null);
    setResult(null);
    setHelp(false);
    top.current?.scrollIntoView({ block: 'start' });
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, textarea')) return;
      if (e.key === 'Escape') { onLeave(); return; }
      if (e.key === 'Enter' && result && !(e.target as HTMLElement).closest('a, summary')) { e.preventDefault(); next(); return; }
      const d = Number(e.key) - 1;
      if (/^[1-4]$/.test(e.key) && d < order.length) void answer(order[d]!);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!item) return <End data={data} subject={subject} session={session} done={done} onLeave={onLeave} onStart={onStart} />;

  return (
    <div ref={top} className="page page--narrow quiz study express subj" style={subjStyle(subject.color)}>
      <header className="study__bar">
        <button type="button" className="btn btn--quiet btn--sm" onClick={onLeave} aria-label="Quitter la série"><Icon name="chevronLeft" /> Quitter</button>
        <div className="study__progress" role="progressbar" aria-valuemin={0} aria-valuemax={session.items.length} aria-valuenow={i} aria-label="Progression">
          <div className="study__ticks" style={{ width: `${(i / session.items.length) * 100}%` }} />
        </div>
        <span className="mono study__count">{i + 1}<span className="faint"> / {session.items.length}</span></span>
      </header>

      <section className="sheet question-sheet">
        <div className="express__meta">
          <span className="badge badge--kind">{item.ex.label}</span>
          {type && (
            <button type="button" className="express__help" aria-expanded={help} onClick={() => setHelp(!help)}>
              <Icon name="lightbulb" /> {type.title}<span className="faint">{help ? 'masquer' : 'méthode'}</span>
            </button>
          )}
        </div>
        {help && type && <Recipe type={type} />}

        <ExamStatement subject={subject} ex={item.ex} intro={item.q.intro} at={item.q.at} questionKey={item.q.id} />

        <Markdown className="md--question express__q">{item.q.q}</Markdown>
        <div className="choices" role="group" aria-label="Réponses possibles">
          {order.map((k, d) => {
            const state = !result ? (chosen === k ? ' choice--on' : '') : k === result.answer ? ' choice--right' : k === chosen ? ' choice--wrong' : ' choice--dim';
            return (
              <button key={`${item.q.id}-${k}`} type="button" className={`choice${state}`} disabled={chosen !== null} onClick={() => void answer(k)}>
                <span className="choice__key mono">{d + 1}</span>
                <span className="choice__text"><Markdown>{item.q.choices[k]!}</Markdown></span>
              </button>
            );
          })}
        </div>

        {result && (
          <div className={`feedback feedback--${result.correct ? 'right' : 'wrong'}`} role="status">
            <p className="feedback__verdict"><Icon name={result.correct ? 'check' : 'x'} /> {result.correct ? 'Juste' : 'Raté'}</p>
            <Markdown>{result.why}</Markdown>
            <div className="express__after">
              <button ref={nextBtn} type="button" className="btn btn--primary" onClick={next}>{i + 1 < session.items.length ? 'Suivante' : 'Voir le bilan'} <kbd>Entrée</kbd></button>
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => nav(`/examens/${item.ex.paper}`)}>Corrigé complet</button>
            </div>
          </div>
        )}
        {error && <Notice tone="red" title="Réponse non enregistrée">{error}</Notice>}
        <p className="faint express__keys">Au clavier : <kbd>1</kbd> à <kbd>{order.length}</kbd> pour répondre, <kbd>Entrée</kbd> pour la suite.</p>
      </section>
    </div>
  );
}

/* ───────────── Bilan ───────────── */

function End({ data, subject, session, done, onLeave, onStart }: { data: Express; subject: SubjectSummary; session: Session; done: Answered[]; onLeave(): void; onStart(title: string, items: Item[]): void }) {
  const good = done.filter((d) => d.result.correct).length;
  const missed = done.filter((d) => !d.result.correct);
  const byType = data.types
    .map((t) => ({ t, all: done.filter((d) => d.item.q.type === t.id) }))
    .filter((x) => x.all.length > 0);
  return (
    <div className="page page--narrow express subj" style={subjStyle(subject.color)}>
      <section className="sheet summary" aria-labelledby="express-fin">
        <h1 id="express-fin">{session.title} : <span className="mono">{good}</span> / <span className="mono">{done.length}</span></h1>
        <ul className="tally">
          {byType.map(({ t, all }) => {
            const ok = all.filter((d) => d.result.correct).length;
            return <li key={t.id} className={ok === all.length ? 'tally__good' : 'tally__again'}><span className="mono">{ok}/{all.length}</span>{t.title}</li>;
          })}
        </ul>
        {missed.length > 0 ? (
          <>
            <h2 className="summary__h">À retenir de tes erreurs</h2>
            <ul className="missed">
              {missed.map((d) => (
                <li key={d.item.q.id}>
                  <p className="faint express__missed-from">{d.item.ex.label}</p>
                  <Markdown>{d.item.q.q}</Markdown>
                  <p className="express__missed-ok"><Icon name="check" /> <Mi>{d.item.q.choices[d.result.answer]!}</Mi></p>
                  <p className="muted"><Mi>{d.result.why}</Mi></p>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <Notice tone="green" title="Sans faute">Passe à un autre type d’exercice, ou reviens plus tard.</Notice>
        )}
        <div className="row-actions">
          {missed.length > 0 && <button type="button" className="btn btn--primary" onClick={() => onStart('Mes erreurs', missed.map((d) => d.item))}><Icon name="refresh" /> Refaire mes erreurs</button>}
          <button type="button" className="btn" onClick={onLeave}>Choisir une autre série</button>
          <Link className="btn btn--quiet" to={`/matieres/${subject.id}`}>Retour à la matière</Link>
        </div>
      </section>
    </div>
  );
}
