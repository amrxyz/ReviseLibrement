import { Mi } from '../components/Markdown';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type SubjectSummary, type Trust } from '../api';
import { useSubjects } from '../hooks';
import { subjStyle } from '../lib';
import { Icon } from '../components/Icon';
import { Empty, ErrorNote, Spinner, TrustBadge } from '../components/ui';

interface TrainingItem {
  id: string; subjectId: string; chapterId: string; chapterTitle: string; chapterLabel: string;
  title: string; difficulty: 1 | 2 | 3; minutes: number; trust: Trust; training: boolean;
  lastGrade: number | null; attempts: number; due: boolean;
}

type Origin = 'tous' | 'entrainement' | 'td';
type State = 'tous' | 'jamais' | 'refaire' | 'rates';
const GRADE = ['Pas su', 'Difficile', 'Bien', 'Facile'];

/**
 * Entraînement : tous les exercices, matière par matière. Les exercices « types » (écrits sur le modèle
 * des TD pour s'entraîner) sont mis en avant ; les exercices des feuilles de TD/TP restent à côté.
 */
/** `subjectId` : la page est l'onglet « S'entraîner » d'une matière (pas d'en-tête, pas de choix de matière). */
export function TrainingPage({ subjectId }: { subjectId?: string } = {}) {
  const embedded = !!subjectId;
  const [params, setParams] = useSearchParams();
  const subject = subjectId ?? params.get('subject') ?? '';
  const [origin, setOrigin] = useState<Origin>('entrainement');
  // `?etat=refaire` : on arrive depuis « Refaire N exercices » de la vue d'ensemble.
  const [state, setState] = useState<State>(() => {
    const e = params.get('etat');
    return e === 'refaire' || e === 'jamais' || e === 'rates' ? e : 'tous';
  });
  const [level, setLevel] = useState(0);
  const subjects = useSubjects();
  const training = useQuery({ queryKey: ['training'], queryFn: async () => (await api.get<{ items: TrainingItem[] }>('/training')).items });

  const filtered = useMemo(() => (training.data ?? []).filter((x) =>
    (!subject || x.subjectId === subject) &&
    (origin === 'tous' || (origin === 'entrainement') === x.training) &&
    (level === 0 || x.difficulty === level) &&
    (state === 'tous' || (state === 'jamais' && x.attempts === 0) || (state === 'refaire' && x.due) || (state === 'rates' && x.lastGrade !== null && x.lastGrade <= 1))
  ), [training.data, subject, origin, state, level]);

  if (training.isLoading || subjects.isLoading) return embedded ? <Spinner /> : <div className="page"><Spinner /></div>;
  if (training.error || subjects.error || !training.data || !subjects.data) return embedded ? <ErrorNote error={training.error ?? subjects.error} /> : <div className="page"><ErrorNote error={training.error ?? subjects.error} /></div>;

  const all = training.data;
  const withExos = subjects.data.filter((s) => all.some((x) => x.subjectId === s.id));
  const count = (pred: (x: TrainingItem) => boolean) => all.filter((x) => (!subject || x.subjectId === subject) && pred(x)).length;
  const groups = withExos
    .map((s) => ({ s, list: filtered.filter((x) => x.subjectId === s.id) }))
    .filter((g) => g.list.length > 0);

  return (
    <div className={embedded ? 'training training--embedded' : 'page training'}>
      {!embedded && (
        <header className="page__head">
          <div>
            <h1>Entraînement</h1>
            <p className="page__lede">Des exercices types, écrits sur le modèle des TD, avec indices et corrigé détaillé — plus tous les exercices des feuilles de TD. Fais-les sans regarder la solution, puis note-toi : ceux que tu rates reviennent plus tôt.</p>
          </div>
        </header>
      )}

      <div className="training__filters sheet">
        {!embedded && (
          <div className="subject-chips" role="group" aria-label="Matière">
            <button className={`chip${!subject ? ' is-on' : ''}`} onClick={() => setParams({})}>Toutes</button>
            {withExos.map((s) => (
              <button key={s.id} className={`chip subj${subject === s.id ? ' is-on' : ''}`} style={subjStyle(s.color)} onClick={() => setParams({ subject: s.id })}>
                <i className="chip__dot" aria-hidden />{s.short}
              </button>
            ))}
          </div>
        )}
        <div className="training__row">
          <Segmented label="Provenance" value={origin} onChange={setOrigin} options={[
            { v: 'entrainement', t: `Exercices types (${count((x) => x.training)})` },
            { v: 'td', t: `Feuilles de TD (${count((x) => !x.training)})` },
            { v: 'tous', t: 'Tous' }
          ]} />
          <Segmented label="Où j’en suis" value={state} onChange={setState} options={[
            { v: 'tous', t: 'Tous' },
            { v: 'jamais', t: 'Jamais faits' },
            { v: 'refaire', t: `À refaire (${count((x) => x.due)})` },
            { v: 'rates', t: 'Ratés' }
          ]} />
          <Segmented label="Difficulté" value={level} onChange={setLevel} options={[
            { v: 0, t: 'Toutes' }, { v: 1, t: '★' }, { v: 2, t: '★★' }, { v: 3, t: '★★★' }
          ]} />
        </div>
      </div>

      {groups.length === 0 ? (
        <Empty title="Aucun exercice pour ces filtres">Élargis la provenance ou l’état pour en retrouver.</Empty>
      ) : (
        groups.map(({ s, list }) => <SubjectBlock key={s.id} s={s} list={list} embedded={embedded} />)
      )}
    </div>
  );
}

function SubjectBlock({ s, list, embedded }: { s: SubjectSummary; list: TrainingItem[]; embedded: boolean }) {
  const chapters = [...new Map(list.map((x) => [x.chapterId, { id: x.chapterId, label: x.chapterLabel, title: x.chapterTitle }])).values()];
  const done = list.filter((x) => x.attempts > 0).length;
  return (
    <section className="sheet training__subject subj" style={subjStyle(s.color)} aria-labelledby={`tr-${s.id}`}>
      <div className="sheet__head">
        {embedded ? <h2 id={`tr-${s.id}`}>Exercices</h2> : <h2 id={`tr-${s.id}`}><span className="training__code mono">{s.code}</span>{s.name}</h2>}
        <span className="muted"><span className="mono">{done}</span> fait{done > 1 ? 's' : ''} sur <span className="mono">{list.length}</span></span>
      </div>
      {chapters.map((ch) => (
        <div key={ch.id} className="training__chapter">
          <h3><span className="training__label mono">{ch.label}</span><Link to={`/chapitres/${ch.id}`}><Mi>{ch.title.replace(/^(TD|TP|SE|CM)\s*\d*\s*[—:-]\s*/i, '') || ch.title}</Mi></Link></h3>
          <ul className="exo-list">
            {list.filter((x) => x.chapterId === ch.id).map((x) => (
              <li key={x.id}>
                <Link to={`/exercices/${x.id}`} className={`exo-row${x.due ? ' is-due' : ''}`}>
                  <span className="exo-row__title">
                    {x.training && <span className="training__tag">Type</span>}
                    <strong><Mi>{x.title}</Mi></strong>
                  </span>
                  <span className="faint mono">{x.minutes} min</span>
                  <span className="difficulty" title={`Difficulté ${x.difficulty} sur 3`} aria-label={`Difficulté ${x.difficulty} sur 3`}>
                    {[1, 2, 3].map((n) => <i key={n} className={n <= x.difficulty ? 'on' : ''} />)}
                  </span>
                  <TrustBadge trust={x.trust} />
                  <span className="exo-row__last">
                    {x.due ? <span className="grade grade--0"><Icon name="refresh" />À refaire</span>
                      : x.lastGrade === null ? <span className="faint">jamais fait</span>
                        : <span className={`grade grade--${x.lastGrade}`}>{GRADE[x.lastGrade]}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Segmented<T extends string | number>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { v: T; t: string }[] }) {
  return (
    <div className="segmented-wrap">
      <span className="segmented-wrap__label">{label}</span>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={String(o.v)} role="radio" aria-checked={value === o.v} className={value === o.v ? 'is-on' : ''} onClick={() => onChange(o.v)}>{o.t}</button>
        ))}
      </div>
    </div>
  );
}
