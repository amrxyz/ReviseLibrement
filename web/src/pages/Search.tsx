import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type SearchHit } from '../api';
import { useSubjects } from '../hooks';
import { Icon } from '../components/Icon';
import { markParts, splitHitTitle, subjStyle } from '../lib';
import { Empty, ErrorNote, SubjectTag } from '../components/ui';

/** Le texte avec les mots cherchés surlignés. */
const Marked = ({ text, q }: { text: string; q: string }) => (
  <>{markParts(text, q).map((p, i) => (p.hit ? <mark key={i} className="hit-mark">{p.text}</mark> : <span key={i}>{p.text}</span>))}</>
);

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const initial = params.get('q') ?? '';
  const [text, setText] = useState(initial);
  const [q, setQ] = useState(initial);
  const subjects = useSubjects();

  useEffect(() => {
    const t = window.setTimeout(() => {
      setQ(text.trim());
      setParams(text.trim() ? { q: text.trim() } : {}, { replace: true });
    }, 220);
    return () => window.clearTimeout(t);
  }, [text, setParams]);

  const res = useQuery({ queryKey: ['search', q], enabled: q.length >= 2, queryFn: async () => (await api.get<{ results: SearchHit[] }>(`/search?q=${encodeURIComponent(q)}`)).results, placeholderData: (p) => p });
  const label = { section: 'Fiche', exercise: 'Exercice' } as const;

  return (
    <div className="page page--narrow">
      <header className="page__head"><div><h1>Recherche</h1><p className="page__lede">Dans toutes les fiches et tous les énoncés d’exercices. Sans accents ni majuscules.</p></div></header>
      <div className="searchbox sheet">
        <Icon name="search" />
        <label htmlFor="q" className="sr-only">Rechercher</label>
        <input id="q" className="searchbox__input" type="search" enterKeyHint="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Pythagore, fraction, loi d’Ohm…" autoFocus autoComplete="off" autoCorrect="off" spellCheck={false} />
        {text && <button type="button" className="searchbox__clear" onClick={() => setText('')} aria-label="Effacer la recherche"><Icon name="x" /></button>}
      </div>
      {q.length >= 2 && res.error && <ErrorNote error={res.error} />}
      {q.length >= 2 && res.data && (
        res.data.length === 0 ? (
          <Empty title={`Aucun résultat pour « ${q} »`}>Vérifie l’orthographe, ou cherche un mot plus court. Seuls les contenus publiés sont indexés.</Empty>
        ) : (
          <>
          <p className="results__count faint">{res.data.length >= 30 ? '30 premiers résultats' : `${res.data.length} résultat${res.data.length > 1 ? 's' : ''}`}</p>
          <ul className="results">
            {res.data.map((h) => {
              const s = subjects.data?.find((x) => x.id === h.subjectId);
              const { title, context } = splitHitTitle(h.title);
              const to = h.type === 'exercise' ? `/exercices/${h.id}` : `/chapitres/${h.chapterId}${h.id.includes('#') ? `#${h.id.split('#')[1]}` : ''}`;
              return (
                <li key={`${h.type}-${h.id}`}>
                  <Link to={to} className="result subj" style={s ? subjStyle(s.color) : undefined}>
                    <span className="result__meta">
                      {s && <SubjectTag subject={s} />}
                      <span className="result__kind"><Icon name={h.type === 'exercise' ? 'exercise' : 'book'} />{label[h.type]}</span>
                      {context && <span className="result__context">{context}</span>}
                    </span>
                    <strong className="result__title"><Marked text={title} q={q} /></strong>
                    <span className="result__snippet"><Marked text={h.snippet} q={q} /></span>
                    <Icon name="chevronRight" className="result__go" />
                  </Link>
                </li>
              );
            })}
          </ul>
          </>
        )
      )}
    </div>
  );
}
