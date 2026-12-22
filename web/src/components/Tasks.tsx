import katex from 'katex';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '../api';
import { formulaLines, isCodeLike, mathSourceLines } from '../mathText';
import { choiceOrder, gradeTask, meanScore, seededShuffle, shuffledOrder, type TaskAnswer } from '../taskGrade';
import { CodeBar, guessLang } from './CodeBlock';
import { Icon } from './Icon';
import { Markdown } from './Markdown';

/** État d'une tâche : la réponse en cours, et si elle a été vérifiée. */
interface State { answer: TaskAnswer; checked: boolean }

const initial = (t: Task): State => {
  switch (t.type) {
    case 'choice': return { answer: [], checked: false };
    case 'fill': return { answer: t.blanks.map(() => ''), checked: false };
    case 'order': return { answer: shuffledOrder(t.items, t.id), checked: false };
    case 'match': return { answer: t.pairs.map(() => null), checked: false };
  }
};

/** practice : on vérifie question par question · exam : on répond sans correction · review : correction affichée d'office. */
export type TasksMode = 'practice' | 'exam' | 'review';

export interface TasksSummary {
  /** Score moyen (0 à 1) des tâches vérifiées ; null tant qu'aucune ne l'est. */
  score: number | null;
  checked: number;
  total: number;
}

/**
 * Série de tâches interactives (QCM, code à trous, puzzle, associations). Chaque tâche se vérifie seule et
 * se corrige à l'écran : le bon en vert, le faux en rouge avec la bonne réponse, puis l'explication.
 */
export function Tasks({ tasks, onChange, keyPrefix, mode = 'practice', value, onValue }: {
  tasks: Task[]; onChange?: (s: TasksSummary) => void; keyPrefix: string;
  mode?: TasksMode;
  /** Réponses déjà données (une par tâche), pour reprendre là où l'on en était ou pour la correction. */
  value?: TaskAnswer[];
  onValue?: (v: TaskAnswer[]) => void;
}) {
  const review = mode === 'review';
  const [states, setStates] = useState<State[]>(() => tasks.map((t, i) => ({ ...initial(t), ...(value?.[i] ? { answer: value[i]! } : {}), checked: review })));
  const [scores, setScores] = useState<(number | null)[]>(() => tasks.map((t, i) => (review ? gradeTask(t, states0(value, t, i)) : null)));

  // En correction, le score est connu dès l'affichage : on le remonte.
  useEffect(() => {
    if (review) emit(scores);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Les réponses remontent au parent (copie d'examen) pour survivre au changement d'écran.
  useEffect(() => {
    if (mode !== 'review') onValue?.(states.map((s) => s.answer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [states]);

  const emit = (nextScores: (number | null)[]) => {
    const done = nextScores.filter((s): s is number => s !== null);
    onChange?.({ score: done.length ? meanScore(done) : null, checked: done.length, total: tasks.length });
  };
  const update = (i: number, patch: Partial<State>) => setStates((all) => all.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const check = (i: number) => {
    const st = states[i]!;
    const sc = gradeTask(tasks[i]!, st.answer);
    const next = scores.map((x, j) => (j === i ? sc : x));
    setScores(next);
    update(i, { checked: true });
    emit(next);
  };
  const retry = (i: number) => {
    const next = scores.map((x, j) => (j === i ? null : x));
    setScores(next);
    update(i, { ...initial(tasks[i]!), checked: false });
    emit(next);
  };
  const checkAll = () => {
    const next = tasks.map((t, i) => (states[i]!.checked ? scores[i]! : gradeTask(t, states[i]!.answer)));
    setScores(next);
    setStates((all) => all.map((s) => ({ ...s, checked: true })));
    emit(next);
  };

  return (
    <div className="qtasks">
      {tasks.map((t, i) => (
        <section key={`${keyPrefix}-${t.id}`} className={`qtask qtask--${t.type}${states[i]!.checked ? ' qtask--checked' : ''}`} aria-label={`Exercice interactif ${i + 1}`}>
          <header className="qtask__head">
            <span className="qtask__n mono">{i + 1}/{tasks.length}</span>
            <span className="qtask__kind">{KIND_LABEL[t.type]}</span>
            {scores[i] !== null && (
              <span className={`qtask__score qtask__score--${scores[i]! >= 0.999 ? 'ok' : scores[i]! > 0 ? 'part' : 'ko'}`}>
                {Math.round(scores[i]! * 100)} %
              </span>
            )}
          </header>
          <Markdown className="md--question">{t.prompt}</Markdown>
          <TaskBody task={t} state={states[i]!} onAnswer={(answer) => update(i, { answer })} tid={`${keyPrefix}-${t.id}`} />
          {states[i]!.checked && t.explain && (
            <div className="qtask__explain"><Icon name="lightbulb" /><Markdown>{t.explain}</Markdown></div>
          )}
          {mode === 'practice' && (
            <div className="qtask__actions">
              {!states[i]!.checked
                ? <button className="btn btn--primary btn--sm" onClick={() => check(i)}><Icon name="check" /> Vérifier</button>
                : <button className="btn btn--quiet btn--sm" onClick={() => retry(i)}>Recommencer</button>}
            </div>
          )}
        </section>
      ))}
      {mode === 'practice' && tasks.length > 1 && states.some((s) => !s.checked) && (
        <div className="row-actions"><button className="btn" onClick={checkAll}>Tout vérifier</button></div>
      )}
    </div>
  );
}

/** Réponse initiale d'une tâche : celle fournie par le parent, sinon une réponse vide. */
function states0(value: TaskAnswer[] | undefined, t: Task, i: number): TaskAnswer {
  return value?.[i] ?? initial(t).answer;
}

const KIND_LABEL: Record<Task['type'], string> = {
  choice: 'QCM',
  fill: 'À compléter',
  order: 'Remets dans l’ordre',
  match: 'Relie'
};

function TaskBody({ task, state, onAnswer, tid }: { task: Task; state: State; onAnswer: (a: TaskAnswer) => void; tid: string }) {
  switch (task.type) {
    case 'choice': return <ChoiceBody task={task} state={state} onAnswer={onAnswer} tid={tid} />;
    case 'fill': return <FillBody task={task} state={state} onAnswer={onAnswer} tid={tid} />;
    case 'order': return <OrderBody task={task} state={state} onAnswer={onAnswer} />;
    case 'match': return <MatchBody task={task} state={state} onAnswer={onAnswer} tid={tid} />;
  }
}

type Body<K extends Task['type']> = { task: Extract<Task, { type: K }>; state: State; onAnswer: (a: TaskAnswer) => void; tid: string };

function ChoiceBody({ task, state, onAnswer, tid }: Body<'choice'>) {
  const picked = state.answer as number[];
  const multiple = task.answers.length > 1;
  const right = new Set(task.answers);
  // Affichés dans un ordre mélangé (la réponse est stockée par indice d'origine : la correction ne change pas).
  const order = useMemo(() => choiceOrder(task.choices, task.id), [task]);
  const toggle = (i: number) => {
    if (state.checked) return;
    onAnswer(multiple ? (picked.includes(i) ? picked.filter((p) => p !== i) : [...picked, i]) : [i]);
  };
  return (
    <fieldset className="qchoices" disabled={state.checked}>
      <legend className="faint">{multiple ? 'Plusieurs réponses sont justes.' : 'Une seule réponse est juste.'}</legend>
      {order.map((i) => {
        const c = task.choices[i]!;
        const on = picked.includes(i);
        const verdict = state.checked ? (right.has(i) ? 'right' : on ? 'wrong' : '') : '';
        return (
          <label key={i} className={`qchoice${on ? ' qchoice--on' : ''}${verdict ? ` qchoice--${verdict}` : ''}`}>
            <input type={multiple ? 'checkbox' : 'radio'} name={tid} checked={on} onChange={() => toggle(i)} />
            <span className="qchoice__mark" aria-hidden="true">{state.checked && right.has(i) ? '✓' : state.checked && on ? '✕' : ''}</span>
            <span className="qchoice__text"><Markdown>{c}</Markdown></span>
          </label>
        );
      })}
    </fieldset>
  );
}

function FillBody({ task, state, onAnswer }: Body<'fill'>) {
  const values = state.answer as string[];
  const set = (i: number, v: string) => onAnswer(values.map((x, j) => (j === i ? v : x)));
  const norm = (s: string) => s.replace(/\s+/g, '');
  const ok = (i: number) => task.blanks[i]!.answers.some((a) => norm(a) === norm(values[i] ?? ''));
  // Ce que copie le bouton : tes réponses du moment (« ___ » pour un trou vide) ; une fois vérifié, les bonnes réponses.
  const filled = () => task.code.replace(/\n$/, '').replace(/\{\{(\d+)\}\}/g, (_, n: string) => {
    const i = Number(n) - 1;
    const v = values[i] ?? '';
    return state.checked ? (ok(i) ? v : task.blanks[i]!.answers[0]!) : v || '___';
  });

  /** Un trou : une liste si les réponses sont proposées, un champ sinon. */
  const hole = (i: number) => {
    const b = task.blanks[i]!;
    const verdict = state.checked ? (ok(i) ? 'right' : 'wrong') : '';
    const common = {
      'aria-label': `Trou ${i + 1}`,
      disabled: state.checked,
      className: `fill__blank${verdict ? ` fill__blank--${verdict}` : ''}`
    };
    return (
      <span className="fill__hole">
        {b.options ? (
          <select {...common} value={values[i] ?? ''} onChange={(e) => set(i, e.target.value)}>
            <option value="">?</option>
            {seededShuffle(b.options, `${task.id}-${i}`).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        ) : (
          <input {...common} value={values[i] ?? ''} size={Math.max(4, Math.min(28, b.answers[0]!.length + 1))} spellCheck={false} autoCapitalize="off" autoComplete="off" onChange={(e) => set(i, e.target.value)} />
        )}
        {state.checked && !ok(i) && <span className="fill__fix">{b.answers[0]}</span>}
      </span>
    );
  };

  // Une formule (ou une phrase à trous) se lit comme une formule : fractions, exposants, indices ; le code et les commandes restent en monospace.
  const typeset = task.language === 'math' || (task.language === 'text' && !isCodeLike(task.code));
  const formula = useMemo(() => {
    if (!typeset) return null;
    const width = (i: number) => {
      const b = task.blanks[i];
      if (!b) return 4;
      const len = Math.max(0, ...(b.options ?? []).map((o) => o.length), ...b.answers.map((a) => a.length));
      return Math.min(14, Math.max(4, len + (b.options ? 3 : 2)));
    };
    return (task.language === 'math' ? mathSourceLines : formulaLines)(task.code, width);
  }, [typeset, task.code, task.language, task.blanks]);

  // « phrase » : un texte à trous ordinaire (langues, histoire…), jamais mis en forme comme une formule.
  if (task.language === 'phrase') {
    return (
      <div className={`fillmath${state.checked ? ' fillmath--checked' : ''}`}>
        {task.code.replace(/\n$/, '').split('\n').map((line, li) => (
          <div key={li} className="fillmath__line fillmath__line--prose">
            {line.split(/(\{\{\d+\}\})/).map((part, pi) => {
              const m = /^\{\{(\d+)\}\}$/.exec(part);
              return <Fragment key={pi}>{m ? hole(Number(m[1]) - 1) : part}</Fragment>;
            })}
          </div>
        ))}
      </div>
    );
  }

  if (formula) {
    return (
      <div className={`fillmath${state.checked ? ' fillmath--checked' : ''}`}>
        {formula.map((ln, li) => (
          <div key={li} className={`fillmath__line${ln.kind === 'prose' ? ' fillmath__line--prose' : ''}`}>
            {ln.kind === 'prose'
              ? ln.parts.map((p, pi) => (typeof p === 'number' ? <Fragment key={pi}>{hole(p)}</Fragment> : <span key={pi}>{p}</span>))
              : ln.chunks.map((c, ci) => <MathChunk key={ci} tex={c} render={hole} />)}
          </div>
        ))}
      </div>
    );
  }

  // Le code est coupé aux trous {{n}} ; chaque trou devient un champ ou une liste.
  const lines = task.code.replace(/\n$/, '').split('\n');
  return (
    <div className="codeblock">
      <CodeBar lang={task.language} text={filled} hint={state.checked ? 'avec les bonnes réponses' : 'avec tes réponses (___ = trou vide)'} />
      <pre className={`fill lang-${task.language}`}>
        <code>
          {lines.map((line, li) => (
            <div key={li} className="fill__line">
              {line.split(/(\{\{\d+\}\})/).map((part, pi) => {
                const m = /^\{\{(\d+)\}\}$/.exec(part);
                if (!m) return <Fragment key={pi}>{part}</Fragment>;
                return <Fragment key={pi}>{hole(Number(m[1]) - 1)}</Fragment>;
              })}
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}

/**
 * Un morceau de formule en LaTeX. Les trous y sont des boîtes vides repérées par leur classe (`fh-n`) :
 * on y pose le champ de réponse par un portail, pour qu'il se loge dans une fraction ou un exposant comme n'importe quel symbole.
 */
function MathChunk({ tex, render }: { tex: string; render: (hole: number) => ReactNode }) {
  const host = useRef<HTMLSpanElement>(null);
  const html = useMemo(
    () => katex.renderToString(tex, { throwOnError: false, strict: 'ignore', trust: (c) => c.command === '\\htmlClass', output: 'htmlAndMathml' }),
    [tex]
  );
  const [slots, setSlots] = useState<[number, Element][]>([]);
  useLayoutEffect(() => {
    const found: [number, Element][] = [];
    host.current?.querySelectorAll('.katex-html .fh').forEach((el) => {
      const n = /(?:^|\s)fh-(\d+)(?:\s|$)/.exec(el.className)?.[1];
      if (n) found.push([Number(n), el]);
    });
    // Les champs se logent dans la partie visuelle : elle ne doit pas être masquée aux lecteurs d'écran.
    if (found.length) host.current?.querySelector('.katex-html')?.removeAttribute('aria-hidden');
    setSlots(found);
  }, [html]);
  return (
    <span className="fillmath__chunk" ref={host}>
      <span dangerouslySetInnerHTML={{ __html: html }} />
      {slots.map(([n, el]) => createPortal(render(n), el, `h${n}`))}
    </span>
  );
}

function OrderBody({ task, state, onAnswer }: Pick<Body<'order'>, 'task' | 'state' | 'onAnswer'>) {
  const order = state.answer as string[];
  const [drag, setDrag] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (state.checked || to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    onAnswer(next);
  };
  const list = (
    <ol className="puzzle">
      {order.map((it, i) => {
        const verdict = state.checked ? (task.items[i] === it ? 'right' : 'wrong') : '';
        return (
          <li
            key={it}
            className={`puzzle__item${verdict ? ` puzzle__item--${verdict}` : ''}${drag === i ? ' puzzle__item--drag' : ''}`}
            draggable={!state.checked}
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (drag !== null) move(drag, i); setDrag(null); }}
            onDragEnd={() => setDrag(null)}
          >
            <span className="puzzle__rank mono">{i + 1}</span>
            {task.code ? <code className="puzzle__text">{it}</code> : <span className="puzzle__text">{it}</span>}
            {!state.checked && (
              <span className="puzzle__ctl">
                <button className="btn btn--quiet btn--sm" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label="Monter">↑</button>
                <button className="btn btn--quiet btn--sm" onClick={() => move(i, i + 1)} disabled={i === order.length - 1} aria-label="Descendre">↓</button>
              </span>
            )}
            {state.checked && verdict === 'wrong' && <span className="puzzle__fix">attendu : {task.code ? <code>{task.items[i]}</code> : task.items[i]}</span>}
          </li>
        );
      })}
    </ol>
  );
  if (!task.code) return list;
  // Un puzzle de code se copie dans l'ordre du moment (dans le bon ordre une fois vérifié).
  const lines = () => (state.checked ? task.items : order).join('\n');
  return (
    <div className="codeblock codeblock--puzzle">
      <CodeBar lang={guessLang(task.items)} text={lines} hint={state.checked ? 'dans le bon ordre' : 'dans l\'ordre où tu l\'as mis'} />
      {list}
    </div>
  );
}

function MatchBody({ task, state, onAnswer, tid }: Body<'match'>) {
  const picked = state.answer as (string | null)[];
  const rights = useMemo(() => seededShuffle([...new Set([...task.pairs.map((p) => p.right), ...task.distractors])], tid), [task, tid]);
  const set = (i: number, v: string) => onAnswer(picked.map((x, j) => (j === i ? v || null : x)));
  return (
    <ul className="match">
      {task.pairs.map((p, i) => {
        const verdict = state.checked ? (picked[i] === p.right ? 'right' : 'wrong') : '';
        return (
          <li key={p.left} className={`match__row${verdict ? ` match__row--${verdict}` : ''}`}>
            <span className="match__left"><Markdown>{p.left}</Markdown></span>
            <span className="match__arrow" aria-hidden="true">→</span>
            <select className="select" aria-label={`Associer « ${p.left} »`} disabled={state.checked} value={picked[i] ?? ''} onChange={(e) => set(i, e.target.value)}>
              <option value="">Choisis…</option>
              {rights.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            {state.checked && verdict === 'wrong' && <span className="match__fix">attendu : {p.right}</span>}
          </li>
        );
      })}
    </ul>
  );
}
