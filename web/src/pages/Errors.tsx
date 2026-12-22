import { Link } from 'react-router-dom';
import { useErrors, useSubjects } from '../hooks';
import { Icon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { Empty, ErrorNote, Spinner, SubjectTag } from '../components/ui';

export function ErrorsPage() {
  const errors = useErrors();
  const subjects = useSubjects();
  if (errors.isLoading || subjects.isLoading) return <div className="page page--narrow"><Spinner /></div>;
  if (errors.error || subjects.error || !errors.data || !subjects.data) return <div className="page"><ErrorNote error={errors.error ?? subjects.error} /></div>;

  const by = new Map<string, typeof errors.data>();
  for (const e of errors.data) by.set(e.subjectId, [...(by.get(e.subjectId) ?? []), e]);
  const groups = [...by.entries()].sort((a, b) => b[1].length - a[1].length);

  return (
    <div className="page page--narrow">
      <header className="page__head">
        <div>
          <h1>Carnet d’erreurs</h1>
          <p className="page__lede">Ce que tu as raté en dernier et pas encore rattrapé. Une question réussie à la tentative suivante sort du carnet ; un exercice auto-évalué « Réussi » aussi.</p>
        </div>
        {errors.data.length > 0 && <div className="page__actions"><Link className="btn btn--primary" to="/quiz?n=15"><Icon name="check" /> Reprendre en QCM</Link></div>}
      </header>

      {groups.length === 0 ? (
        <Empty title="Aucune erreur en attente">Les questions ratées en QCM ou en DS blanc, et les exercices que tu n’as pas su faire, apparaîtront ici.</Empty>
      ) : (
        groups.map(([sid, rows]) => {
          const s = subjects.data!.find((x) => x.id === sid);
          return (
            <section key={sid} className="sheet" aria-label={s?.name}>
              <div className="sheet__head">
                <h2>{s ? <><SubjectTag subject={s} /> {s.name}</> : sid}</h2>
                <div className="row-actions">
                  <span className="muted mono">{rows.length}</span>
                  {s && rows.some((r) => r.type === 'question') && <Link className="btn btn--sm" to={`/quiz?subject=${sid}&n=15`}>Reprendre</Link>}
                </div>
              </div>
              <ul className="error-list">
                {rows.map((r) => (
                  <li key={`${r.type}-${r.id}`}>
                    <Link to={r.type === 'exercise' ? `/exercices/${r.id}` : `/chapitres/${r.chapterId}`} className="error-row">
                      <span className="badge badge--kind">{r.type === 'exercise' ? 'Exercice' : 'QCM'}</span>
                      <span className="error-row__title">{r.type === 'exercise' ? r.title : <Markdown className="md--inline">{r.title}</Markdown>}</span>
                      <span className="faint mono">{new Date(r.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
