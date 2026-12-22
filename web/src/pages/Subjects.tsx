import { Link } from 'react-router-dom';
import { useSubjects } from '../hooks';
import { SubjectGrid } from '../components/SubjectGrid';
import { ErrorNote, Spinner } from '../components/ui';
import { ClassePicker } from '../components/ClassePicker';
import { niveaux } from '../levels';
import SITE from '../site.json';

export function SubjectsPage() {
  const q = useSubjects();
  if (q.isLoading) return <div className="page"><Spinner /></div>;
  if (q.error || !q.data) return <div className="page"><ErrorNote error={q.error} /></div>;

  const all = q.data.filter((s) => s.mine);
  const due = all.reduce((n, s) => n + s.stats.due, 0);

  return (
    <div className="page">
      <header className="page__head">
        <div>
          <h1>Matières</h1>
          <p className="page__lede">{SITE.intro} {SITE.programmes && <Link to="/programmes">Voir les programmes officiels</Link>}</p>
          <p className="meta-line subject-meta">
            <span><span className="mono">{all.length}</span> matière{all.length > 1 ? 's' : ''}</span>
            <span><span className="mono">{due}</span> élément{due > 1 ? 's' : ''} à revoir</span>
          </p>
        </div>
      </header>

      <ClassePicker />

      {niveaux(all).map(([level, name]) => {
        const list = all.filter((s) => s.level === level);
        if (!list.length) return null;
        return (
          <section key={level} className="sheet" aria-labelledby={`niveau-${level}`}>
            <div className="sheet__head"><h2 id={`niveau-${level}`}>{name}</h2></div>
            <SubjectGrid subjects={list} label={`Matières de ${name}`} />
          </section>
        );
      })}
    </div>
  );
}
