import { useMemo } from 'react';
import type { PublicQuestion } from '../api';
import { choiceOrder } from '../taskGrade';
import { Icon } from './Icon';
import { Markdown } from './Markdown';

export type Response = number | number[] | boolean | string | null;

export function isAnswered(q: PublicQuestion, v: Response): boolean {
  if (v === null || v === undefined) return false;
  if (q.type === 'multi') return Array.isArray(v) && v.length > 0;
  if (q.type === 'numeric' || q.type === 'cloze') return typeof v === 'string' && v.trim().length > 0;
  return true;
}

interface Props {
  q: PublicQuestion;
  value: Response;
  onChange(v: Response): void;
  /** Question corrigée : les choix sont figés et marqués. */
  locked?: boolean;
  expected?: unknown;
}

const LETTERS = 'ABCDEFGH';

/** Ordre d'affichage des choix (mélangé, stable pour une question) : les réponses restent des indices d'origine. */
const orderOf = (q: Pick<PublicQuestion, 'id' | 'choices'>): number[] => choiceOrder(q.choices ?? [], q.id);
/** La lettre qu'affiche le choix d'indice d'origine `i`. */
const letterOf = (q: Pick<PublicQuestion, 'id' | 'choices'>, i: number): string => LETTERS[orderOf(q).indexOf(i)] ?? '?';

export function QuestionView({ q, value, onChange, locked, expected }: Props) {
  const order = useMemo(() => orderOf(q), [q]);
  const mark = (i: number): string => {
    if (!locked) return '';
    const right = Array.isArray(expected) ? (expected as number[]).includes(i) : expected === i;
    const chosen = Array.isArray(value) ? value.includes(i) : value === i;
    if (right) return ' choice--right';
    if (chosen) return ' choice--wrong';
    return ' choice--dim';
  };

  return (
    <div className="question">
      <Markdown className="md--question">{q.prompt}</Markdown>

      {q.type === 'mcq' && (
        <div className="choices" role="radiogroup" aria-label="Réponses possibles">
          {order.map((i, d) => (
            <button key={i} type="button" role="radio" aria-checked={value === i} disabled={locked} className={`choice${value === i ? ' choice--on' : ''}${mark(i)}`} onClick={() => onChange(i)}>
              <span className="choice__key mono">{LETTERS[d]}</span>
              <span className="choice__text"><Markdown>{q.choices![i]!}</Markdown></span>
            </button>
          ))}
        </div>
      )}

      {q.type === 'multi' && (
        <div className="choices" role="group" aria-label={`Réponses possibles, ${q.pick} bonnes réponses`}>
          <p className="faint choices__note">{q.pick} bonne{(q.pick ?? 0) > 1 ? 's' : ''} réponse{(q.pick ?? 0) > 1 ? 's' : ''}</p>
          {order.map((i, d) => {
            const c = q.choices![i]!;
            const on = Array.isArray(value) && value.includes(i);
            return (
              <button key={i} type="button" role="checkbox" aria-checked={on} disabled={locked} className={`choice choice--multi${on ? ' choice--on' : ''}${mark(i)}`}
                onClick={() => onChange(on ? (value as number[]).filter((x) => x !== i) : [...(Array.isArray(value) ? value : []), i])}>
                <span className="choice__key mono">{on ? <Icon name="check" /> : LETTERS[d]}</span>
                <span className="choice__text"><Markdown>{c}</Markdown></span>
              </button>
            );
          })}
        </div>
      )}

      {q.type === 'tf' && (
        <div className="choices choices--row" role="radiogroup" aria-label="Vrai ou faux">
          {[true, false].map((b) => {
            const right = locked && expected === b;
            const wrong = locked && value === b && expected !== b;
            return (
              <button key={String(b)} type="button" role="radio" aria-checked={value === b} disabled={locked} className={`choice${value === b ? ' choice--on' : ''}${right ? ' choice--right' : wrong ? ' choice--wrong' : locked ? ' choice--dim' : ''}`} onClick={() => onChange(b)}>
                <span className="choice__text">{b ? 'Vrai' : 'Faux'}</span>
              </button>
            );
          })}
        </div>
      )}

      {(q.type === 'numeric' || q.type === 'cloze') && (
        <div className="field answer-field">
          <label htmlFor={`ans-${q.id}`}>{q.type === 'numeric' ? `Ta réponse${q.unit ? ` (${q.unit})` : ''}` : 'Ta réponse'}</label>
          <input
            id={`ans-${q.id}`}
            className={`input${q.type === 'numeric' ? ' num' : ''}`}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
            disabled={locked}
            inputMode={q.type === 'numeric' ? 'decimal' : 'text'}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
          />
        </div>
      )}
    </div>
  );
}

/** Texte de la bonne réponse, pour l'affichage après correction. */
export function expectedText(q: PublicQuestion, expected: unknown): string {
  switch (q.type) {
    case 'mcq': return typeof expected === 'number' ? `${letterOf(q, expected)}. ${q.choices?.[expected] ?? ''}` : '';
    case 'multi': return Array.isArray(expected) ? (expected as number[]).slice().sort((a, b) => orderOf(q).indexOf(a) - orderOf(q).indexOf(b)).map((i) => `${letterOf(q, i)}. ${q.choices?.[i] ?? ''}`).join(' · ') : '';
    case 'tf': return expected ? 'Vrai' : 'Faux';
    case 'numeric': return `${String(expected).replace('.', ',')}${q.unit ? ` ${q.unit}` : ''}`;
    case 'cloze': return String(expected);
  }
}
