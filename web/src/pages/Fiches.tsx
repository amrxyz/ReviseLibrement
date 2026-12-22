import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type FicheRow, type FichesResponse } from '../api';
import { subjStyle } from '../lib';
import { Icon, type IconName } from '../components/Icon';
import { Markdown, Mi } from '../components/Markdown';
import { Empty, ErrorNote, Spinner, SubjectTag } from '../components/ui';

/**
 * L'espace « Fiches » : tout ce qu'il faut savoir par cœur, séance par séance.
 *
 * La page ouvre sur les fiches de TD — c'est ce qu'on vient y chercher avant une
 * séance — et laisse basculer sur les TP, les cours ou l'ensemble. Le récap de
 * chaque fiche vient du même contenu que la fiche elle-même : rien n'est saisi
 * deux fois, donc rien ne peut diverger.
 */
type KindFilter = 'td' | 'tp' | 'cours' | 'tout';

const FILTERS: { id: KindFilter; label: string }[] = [
  { id: 'td', label: 'Fiches de TD' },
  { id: 'tp', label: 'TP' },
  { id: 'cours', label: 'Cours' },
  { id: 'tout', label: 'Tout' }
];

const KIND_NAME: Record<FicheRow['kind'], string> = { cours: 'Cours', td: 'TD', tp: 'TP' };

/** Comparaison sans casse ni accents, comme la recherche du site. */
const norm = (s: string): string => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** `subjectId` : la page est l'onglet « Apprendre » d'une matière (pas d'en-tête, pas de choix de matière). */
export function FichesPage({ subjectId }: { subjectId?: string } = {}) {
  const embedded = !!subjectId;
  const q = useQuery({ queryKey: ['fiches'], queryFn: () => api.get<FichesResponse>('/fiches') });
  const [kind, setKind] = useState<KindFilter>(embedded ? 'tout' : 'td');
  const [subject, setSubject] = useState(subjectId ?? 'tout');
  const [needle, setNeedle] = useState('');

  const all = q.data?.fiches ?? [];

  const subjects = useMemo(() => {
    const m = new Map<string, { id: string; name: string; color: string }>();
    for (const f of all) if (!m.has(f.subjectId)) m.set(f.subjectId, { id: f.subjectId, name: f.subject, color: f.color });
    return [...m.values()];
  }, [all]);

  const shown = useMemo(() => {
    const text = norm(needle.trim());
    return all
      .filter((f) => kind === 'tout' || f.kind === kind)
      .filter((f) => subject === 'tout' || f.subjectId === subject)
      .filter((f) => {
        if (!text) return true;
        if (norm(`${f.label} ${f.title} ${f.abstract} ${f.part} ${f.subject}`).includes(text)) return true;
        return f.recap.formulas.some((x) => norm(`${x.title} ${x.body}`).includes(text));
      });
  }, [all, kind, subject, needle]);

  /** Les fiches gardent l'ordre du catalogue : matières par rang, puis fiches par ordre. */
  const groups = useMemo(() => {
    const m = new Map<string, FicheRow[]>();
    for (const f of shown) m.set(f.subjectId, [...(m.get(f.subjectId) ?? []), f]);
    return [...m.values()];
  }, [shown]);

  if (q.isLoading) return embedded ? <Spinner /> : <div className="page"><Spinner /></div>;
  if (q.error || !q.data) return embedded ? <ErrorNote error={q.error} /> : <div className="page"><ErrorNote error={q.error} /></div>;

  const formulaTotal = (list: FicheRow[]) => list.reduce((n, f) => n + f.recap.formulas.length, 0);
  const kindLabel = FILTERS.find((f) => f.id === kind)!.label.toLowerCase();

  return (
    <div className={embedded ? 'fiches fiches--embedded' : 'page fiches'}>
      {!embedded && (
        <>
          <nav className="crumbs" aria-label="Fil d’Ariane"><span>Fiches</span></nav>
          <header className="page__head">
            <div>
              <h1>Fiches de révision</h1>
              <p className="page__lede">
                Le récap de chaque séance : les points clés à maîtriser, les formules à connaître par cœur,
                les méthodes à appliquer et les pièges à éviter. La fiche complète reste à un clic, avec sa page de PDF d’origine.
              </p>
            </div>
            <div className="page__actions">
              <Link className="btn" to="/ia"><Icon name="sparkle" />Donner les fiches à une IA</Link>
            </div>
          </header>
        </>
      )}

      <div className="fiches__filters">
        <div className="segmented" role="group" aria-label="Type de fiche">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={kind === f.id} onClick={() => setKind(f.id)}>{f.label}</button>
          ))}
        </div>
        <label className="fiches__search">
          <Icon name="search" />
          <span className="sr-only">Filtrer les fiches</span>
          <input
            type="search"
            className="input"
            placeholder="Filtrer par titre ou par formule…"
            value={needle}
            onChange={(e) => setNeedle(e.target.value)}
          />
        </label>
        {!embedded && (
          <label className="fiches__subject">
            <span className="sr-only">Matière</span>
            <select className="select" value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option value="tout">Toutes les matières</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      <p className="fiches__count muted" role="status">
        <span className="mono">{shown.length}</span> fiche{shown.length > 1 ? 's' : ''} · <span className="mono">{formulaTotal(shown)}</span> formule{formulaTotal(shown) > 1 ? 's' : ''}
        {kind !== 'tout' && ` (${kindLabel})`}
      </p>

      {groups.length === 0 ? (
        <Empty title="Aucune fiche pour ce filtre">
          Essaie « Tout », ou efface le filtre de recherche.
        </Empty>
      ) : (
        groups.map((list) => {
          const s = list[0]!;
          if (embedded) return <KindSections key={s.subjectId} list={list} split={kind === 'tout'} />;
          return (
            <section key={s.subjectId} className="sheet fiches__group subj" style={subjStyle(s.color)} aria-labelledby={`grp-${s.subjectId}`}>
              <div className="sheet__head">
                <h2 id={`grp-${s.subjectId}`}>
                  <SubjectTag subject={{ id: s.subjectId, code: s.code, color: s.color, short: s.subject }} />
                  {s.subject}
                </h2>
                <span className="muted">
                  <span className="mono">{list.length}</span> fiche{list.length > 1 ? 's' : ''} · <span className="mono">{formulaTotal(list)}</span> formule{formulaTotal(list) > 1 ? 's' : ''}
                </span>
              </div>
              <ul className="recap-cards">
                {list.map((f) => <li key={f.id}><RecapCard f={f} /></li>)}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}

const KIND_SECTIONS: { kind: FicheRow['kind']; title: string; hint: string; icon: IconName }[] = [
  { kind: 'cours', title: 'Cours', hint: 'Les notions à comprendre et les formules à connaître', icon: 'book' },
  { kind: 'td', title: 'Fiches de TD', hint: 'Les méthodes et les pièges des séances d’exercices', icon: 'exercise' },
  { kind: 'tp', title: 'TP', hint: 'Les manipulations à savoir refaire', icon: 'flask' }
];

/** Dans l'espace d'une matière, les fiches sont rangées par type, chacun sous son titre : on voit tout d'un coup d'œil. */
function KindSections({ list, split }: { list: FicheRow[]; split: boolean }) {
  if (!split) return <ul className="recap-cards">{list.map((f) => <li key={f.id}><RecapCard f={f} /></li>)}</ul>;
  return (
    <>
      {KIND_SECTIONS.map((sec) => {
        const items = list.filter((f) => f.kind === sec.kind);
        if (items.length === 0) return null;
        return (
          <section key={sec.kind} className="kind-section" aria-labelledby={`kind-${sec.kind}`}>
            <header className="kind-section__head">
              <span className="kind-section__icon"><Icon name={sec.icon} /></span>
              <div>
                <h2 id={`kind-${sec.kind}`}>{sec.title} <span className="kind-section__n mono">{items.length}</span></h2>
                <p>{sec.hint}</p>
              </div>
            </header>
            <ul className="recap-cards">{items.map((f) => <li key={f.id}><RecapCard f={f} /></li>)}</ul>
          </section>
        );
      })}
    </>
  );
}

/** Une fiche : une carte compacte, toujours de la même hauteur. Le détail (formules, points clés) se déplie. */
function RecapCard({ f }: { f: FicheRow }) {
  const { formulas, keys, methodes, pieges } = f.recap;
  const stats: { icon: IconName; n: number; one: string; many: string }[] = [
    { icon: 'plot', n: formulas.length, one: 'formule', many: 'formules' },
    { icon: 'check', n: keys.length, one: 'savoir-faire', many: 'savoir-faire' },
    { icon: 'lightbulb', n: methodes.length + pieges.length, one: 'méthode / piège', many: 'méthodes / pièges' },
    { icon: 'cards', n: f.counts.questions, one: 'QCM', many: 'QCM' },
    { icon: 'exercise', n: f.counts.exercises, one: 'exercice', many: 'exercices' },
    { icon: 'play', n: f.counts.videos, one: 'vidéo', many: 'vidéos' }
  ].filter((x) => x.n > 0);
  const hasDetail = formulas.length > 0 || keys.length > 0;

  return (
    <article className={`recap-card recap-card--${f.kind}`}>
      <header className="recap-card__head">
        <span className="recap-card__code mono">{f.label}</span>
        <span className="recap-card__kind">{KIND_NAME[f.kind]}</span>
      </header>

      <h3 className="recap-card__title"><Link to={`/chapitres/${f.id}`}>{f.title}</Link></h3>
      <div className="recap-card__abstract">{f.abstract && <Markdown>{f.abstract}</Markdown>}</div>

      {stats.length > 0 && (
        <ul className="recap-card__stats" aria-label="Contenu de la fiche">
          {stats.map((x) => (
            <li key={x.icon}><Icon name={x.icon} /><b className="mono">{x.n}</b> {x.n > 1 ? x.many : x.one}</li>
          ))}
        </ul>
      )}

      {hasDetail && (
        <details className="recap-card__more">
          <summary><Icon name="chevronRight" />Aperçu : formules et points clés</summary>
          <div className="recap-card__detail">
            {formulas.length > 0 && (
              <>
                <p className="recap-card__label"><Icon name="plot" />À connaître par cœur</p>
                <ul className="recap-card__formulas">
                  {formulas.map((x) => (
                    <li key={x.id}>
                      <span className="recap-card__fname"><Mi>{x.title}</Mi></span>
                      <div className="recap-card__fbody"><Markdown>{x.body}</Markdown></div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {keys.length > 0 && (
              <>
                <p className="recap-card__label"><Icon name="check" />À savoir faire</p>
                <ul className="recap-card__keys">
                  {keys.map((k, i) => <li key={i}><Markdown>{k}</Markdown></li>)}
                </ul>
              </>
            )}
          </div>
        </details>
      )}

      <Link className="recap-card__cta" to={`/chapitres/${f.id}`}>
        Ouvrir la fiche <Icon name="arrowRight" />
      </Link>
    </article>
  );
}
