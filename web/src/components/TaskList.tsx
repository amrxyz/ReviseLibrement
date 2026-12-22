import { Link } from 'react-router-dom';
import type { Plan, SubjectSummary } from '../api';
import { hueOf } from '../lib';
import { Icon } from './Icon';
import { SubjectTag } from './ui';

/**
 * « Aujourd'hui » : une ligne par matière prioritaire, avec sa durée suggérée.
 * Les durées se partagent le budget quotidien de l'étudiant ; rien n'est affiché pour une matière sans contenu.
 */
export function TaskList({ plan, subjects, limit }: { plan: Plan; subjects: SubjectSummary[]; limit?: number }) {
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const rows = plan.subjects
    .filter((p) => p.minutes > 0 && byId.has(p.subjectId))
    .sort((a, b) => b.priority - a.priority)
    .slice(0, limit ?? 99);
  if (!rows.length) return null;
  const total = rows.reduce((n, r) => n + r.minutes, 0);

  return (
    <div className="tasks">
      <ol className="tasks__list">
        {rows.map((p) => {
          const s = byId.get(p.subjectId)!;
          const mine = plan.tasks.filter((t) => t.subjectId === p.subjectId);
          return (
            <li key={p.subjectId} className="task subj" style={{ ['--h' as string]: hueOf(s.color) }}>
              <span className="task__min mono">{p.minutes}<span className="faint"> min</span></span>
              <div className="task__body">
                <div className="task__title">
                  <SubjectTag subject={s} />
                  <Link to={`/matieres/${s.id}`}><strong>{s.short}</strong></Link>
                </div>
                <div className="task__acts">
                  {mine.map((t) => {
                    if (t.type === 'quiz') return <Link key={`q${t.chapterId}`} className="chip-link" to={`/quiz?subject=${s.id}&chapter=${t.chapterId}`}><Icon name="check" />QCM : {t.title}</Link>;
                    return <Link key={`e${t.exerciseId}`} className="chip-link" to={`/exercices/${t.exerciseId}`}><Icon name="exercise" />{t.title}</Link>;
                  })}
                  {mine.length === 0 && <Link className="chip-link" to={`/matieres/${s.id}`}><Icon name="book" />Lire les chapitres</Link>}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="tasks__total muted">
        Total suggéré <span className="mono">{total} min</span> sur un budget de <span className="mono">{plan.budgetMinutes} min</span>.{' '}
        <Link to="/reglages">Ajuster</Link>
      </p>
    </div>
  );
}
