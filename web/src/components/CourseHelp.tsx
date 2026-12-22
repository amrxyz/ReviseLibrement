import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CourseNeed } from '../api';
import { Icon } from './Icon';
import { useSourcePanel } from './SourcePanel';

const pageLabel = (p: { page: number; to?: number }) => (p.to && p.to !== p.page ? `pages ${p.page}–${p.to}` : `page ${p.page}`);

/**
 * « Où est le cours ? » : l'aide d'un exercice de TD ou de TP. Cachée par défaut, elle se déclenche à la demande
 * et indique, pour chaque notion utile, la section de la fiche et la page exacte du PDF du cours.
 */
export function CourseHelp({ needs, subjectId, code, onOpened, what = 'exercice' }: { needs: CourseNeed[]; subjectId: string; code: string; onOpened?: (n: number) => void; what?: 'exercice' | 'question' }) {
  const [on, setOn] = useState(false);
  const { open } = useSourcePanel();
  useEffect(() => { onOpened?.(on ? 1 : 0); }, [on, onOpened]);
  if (needs.length === 0) return null;

  return (
    <section className={`coursehelp${on ? ' coursehelp--on' : ''}`} aria-label="Où est le cours ?">
      <button type="button" className="coursehelp__switch" aria-pressed={on} onClick={() => setOn((v) => !v)}>
        <span className="coursehelp__icon"><Icon name="book" /></span>
        <span className="coursehelp__text">
          <b>Où est le cours pour cette {what} ?</b>
          <small>{on ? 'Aide affichée : les passages du cours à relire' : 'Aide masquée : active-la si tu bloques'}</small>
        </span>
        <span className="coursehelp__toggle" aria-hidden><i /></span>
      </button>

      {on && (
        <ol className="coursehelp__list">
          {needs.map((n) => {
            const first = n.pages[0];
            return (
              <li key={`${n.chapterId ?? n.pages[0]?.file}#${n.sectionId ?? n.pages[0]?.page}`} className="coursehelp__item">
                <span className="coursehelp__label mono">{n.label}</span>
                <div className="coursehelp__body">
                  <p className="coursehelp__title">{n.sectionTitle}</p>
                  <p className="coursehelp__where">{n.chapterId ? 'Chapitre' : 'Cours'} « {n.chapterTitle} »{first ? ` · ${pageLabel(first)} du PDF` : ''}</p>
                </div>
                <div className="coursehelp__actions">
                  {first && (
                    <button type="button" className="btn btn--primary" onClick={() => open(subjectId, code, { file: first.file, page: first.page })}>
                      <Icon name="file" />PDF, {pageLabel(first)}
                    </button>
                  )}
                  {n.chapterId && <Link className="btn" to={`/chapitres/${n.chapterId}#${n.sectionId}`}>Voir la fiche</Link>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
