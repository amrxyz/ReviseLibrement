import { Link } from 'react-router-dom';
import type { SubjectSummary } from '../api';
import { pct, subjStyle } from '../lib';
import { Icon } from './Icon';
import { ExamChip, Ruler, SubjectTag } from './ui';

/**
 * Une tuile carrée par enseignement : sa couleur, son coefficient, son échéance de DS,
 * sa maîtrise mesurée et le travail en attente. Toute la tuile est le lien vers la matière,
 * et son libellé accessible résume ce qu'un lecteur d'écran ne peut pas deviner des couleurs.
 */
/** Ligne de progression : « Cards vues 12/63 » se lit d'un coup d'œil, la barre donne la proportion. */
function ProgressLine({ label, value, total }: { label: string; value: number; total: number }) {
  const ratio = total > 0 ? Math.max(0, Math.min(1, value / total)) : 0;
  return (
    <span className="subject-tile__line">
      <span className="faint">{label}</span>
      <span className="subject-tile__bar" aria-hidden>
        <span style={{ width: `${Math.round(ratio * 100)}%` }} />
      </span>
      <span className="mono">{value}/{total}</span>
    </span>
  );
}

function SubjectTile({ s }: { s: SubjectSummary }) {
  const empty = s.stats.counts.chapters === 0;
  const { chapters, questions, exercises } = s.stats.counts;
  const due = s.stats.due;
  const label =
    `${s.name} — coefficient ${s.coef}, ` +
    (empty ? 'aucun contenu publié' : `maîtrise ${pct(s.stats.readiness)}`) +
    (due > 0 ? `, ${due} à revoir` : '');

  return (
    <Link
      to={`/matieres/${s.id}`}
      className={`subject-tile subj${empty ? ' subject-tile--empty' : ''}`}
      style={subjStyle(s.color)}
      aria-label={label}
    >
      <span className="subject-tile__rail" aria-hidden />
      <span className="subject-tile__head">
        <SubjectTag subject={s} />
        <span className="subject-tile__coef">
          <span className="faint">coef.</span> <span className="mono">{s.coef}</span>
        </span>
      </span>
      <span className="subject-tile__name">
        <strong>{s.short}</strong>
        {s.name !== s.short && <span className="faint">{s.name}</span>}
      </span>
      <span className="subject-tile__meta">
        <ExamChip exam={s.exam} control={s.control} />
      </span>
      <span className="subject-tile__gauge">
        {empty ? (
          <span className="faint">non mesurée</span>
        ) : (
          <>
            <Ruler value={s.stats.readiness} label={`Maîtrise ${s.short}`} />
            <span className="mono subject-tile__pct">{pct(s.stats.readiness)}</span>
          </>
        )}
      </span>
      {!empty && (
        <span className="subject-tile__progress">
          <ProgressLine label="Fiches terminées" value={s.stats.chaptersDone} total={chapters} />
          {exercises > 0 && <ProgressLine label="Exercices faits" value={s.stats.seenExercises} total={exercises} />}
        </span>
      )}
      <span className="subject-tile__foot">
        {empty ? (
          <span className="faint">{s.gap ? `${s.gap.files} PDF reçus, aucun traité` : 'aucun support déposé'}</span>
        ) : (
          <span className="faint">{chapters} chap. · {questions} QCM · {exercises} exos</span>
        )}
        {due > 0 && (
          <span className="subject-tile__due">
            <Icon name="refresh" />
            <span className="mono">{due}</span> exo{due > 1 ? 's' : ''} à refaire
          </span>
        )}
      </span>
    </Link>
  );
}

export function SubjectGrid({ subjects, label }: { subjects: SubjectSummary[]; label: string }) {
  if (!subjects.length) return <p className="muted">Aucune matière dans ce groupe pour l’instant.</p>;
  return (
    <ul className="subject-grid" aria-label={label}>
      {subjects.map((s) => (
        <li key={s.id}>
          <SubjectTile s={s} />
        </li>
      ))}
    </ul>
  );
}
