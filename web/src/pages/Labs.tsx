import { Link, useParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Empty, ErrorNote, Spinner } from '../components/ui';
import { useLabs, useSubjects } from '../hooks';
import { subjStyle } from '../lib';
import { LabEmbed } from '../labs/LabEmbed';

/** Tous les labos, matière par matière : chacun ouvre sa simulation en plein écran. */
export function LabsPage() {
  const labs = useLabs();
  const subjects = useSubjects();
  if (labs.isLoading || subjects.isLoading) return <div className="page"><Spinner /></div>;
  if (labs.error || !labs.data) return <div className="page"><ErrorNote error={labs.error} /></div>;
  const bySubject = (subjects.data ?? [])
    .map((s) => ({ s, list: labs.data.filter((l) => l.subject === s.id) }))
    .filter((x) => x.list.length > 0);

  return (
    <div className="page labs-page">
      <nav className="crumbs" aria-label="Fil d’Ariane"><span>Labos</span></nav>
      <header className="page__head">
        <div>
          <h1>Labos interactifs</h1>
          <p className="page__lede">
            Des simulations à piloter pour voir le cours fonctionner : on règle, on lance, on observe. Chaque labo
            reprend les exemples et les valeurs des CM et des TD, et vit aussi dans la fiche où la notion est expliquée.
          </p>
        </div>
      </header>
      {bySubject.length === 0 && <Empty title="Aucun labo pour l’instant" />}
      {bySubject.map(({ s, list }) => (
        <section key={s.id} className="labs-page__subject subj" style={subjStyle(s.color)} aria-labelledby={`labs-${s.id}`}>
          <h2 id={`labs-${s.id}`} className="labs-page__subject-head"><span className="labs-page__swatch" aria-hidden />{s.name}</h2>
          <ul className="labs-grid">
            {list.map((l) => (
              <li key={l.id}>
                <Link className="lab-card" to={`/labos/${l.id}`}>
                  <span className="lab-card__top">
                    <span className="lab__badge" aria-hidden><Icon name="flask" /></span>
                    <h3 className="lab-card__title">{l.title}</h3>
                  </span>
                  <p className="lab-card__concept">{l.concept}</p>
                  <p className="lab-card__summary">{l.summary}</p>
                  {l.placements.length > 0 && (
                    <span className="lab-card__where">{l.placements.map((p) => <span key={p.chapterId + p.sectionId}>{p.label} · {p.chapterTitle}</span>)}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Un labo seul, en pleine largeur, avec les fiches qui l'utilisent. */
export function LabPage() {
  const { id = '' } = useParams();
  const labs = useLabs();
  const subjects = useSubjects();
  if (labs.isLoading) return <div className="page"><Spinner /></div>;
  const info = labs.data?.find((l) => l.id === id);
  if (!info) return <div className="page"><Empty title="Labo introuvable"><Link to="/labos">Voir tous les labos</Link></Empty></div>;
  const subject = subjects.data?.find((s) => s.id === info.subject);

  return (
    <div className="page labs-page subj" style={subject ? subjStyle(subject.color) : undefined}>
      <nav className="crumbs" aria-label="Fil d’Ariane">
        <Link to="/labos">Labos</Link><Icon name="chevronRight" />
        {subject && <><Link to={`/matieres/${subject.id}`}>{subject.short}</Link><Icon name="chevronRight" /></>}
        <span>{info.title}</span>
      </nav>
      <LabEmbed id={id} standalone />
      {info.placements.length > 0 && (
        <div className="lab-detail__where">
          {info.placements.map((p) => (
            <Link key={p.chapterId + p.sectionId} className="btn btn--sm" to={`/chapitres/${p.chapterId}#${p.sectionId}`}>
              <Icon name="book" />Dans la fiche {p.label} · {p.sectionTitle}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
