import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { ChapterRow, ExamInfo, Origin, SubjectSummary, Trust } from '../api';
import { countdown, originHelp, originLabel, pct, shortDate, subjStyle, trustLabel } from '../lib';
import { Icon, type IconName } from './Icon';

/** Pastille de matière : code de catalogue dans sa couleur de stylo. */
export function SubjectTag({ subject, to }: { subject: Pick<SubjectSummary, 'id' | 'code' | 'color' | 'short'>; to?: string }) {
  const inner = (
    <span className="subj subject-tag" style={subjStyle(subject.color)}>
      <span className="subject-tag__swatch" aria-hidden />
      <span className="mono">{subject.code}</span>
    </span>
  );
  return to ? <Link to={to} className="subject-tag-link" title={subject.short}>{inner}</Link> : inner;
}

/** Règle graduée : 20 graduations, le trait plein s'arrête à la valeur mesurée. */
export function Ruler({ value, label, tone }: { value: number | null; label?: string; tone?: 'auto' | 'blue' }) {
  const v = value === null ? 0 : Math.max(0, Math.min(1, value));
  const cls = tone === 'blue' ? 'blue' : v < 0.4 ? 'red' : v < 0.7 ? 'amber' : 'green';
  return (
    <div className={`ruler ruler--${value === null ? 'none' : cls}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label={label ?? 'Maîtrise'} aria-valuetext={value === null ? 'non mesurée' : pct(v)}>
      <div className="ruler__fill" style={{ width: `${v * 100}%` }} />
    </div>
  );
}

export function Notice({ tone = 'blue', icon, title, children, action }: { tone?: 'blue' | 'amber' | 'red' | 'green'; icon?: IconName; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={`notice notice--${tone}`} role={tone === 'red' ? 'alert' : 'note'}>
      <Icon name={icon ?? (tone === 'green' ? 'check' : tone === 'blue' ? 'info' : 'errors')} />
      <div className="notice__body">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
      </div>
      {action}
    </div>
  );
}

/** Pastille « hors DS » : la partie a été annoncée hors programme du DS. */
export function HorsDsBadge() {
  return <span className="badge badge--todo" title="Annoncé hors programme du DS">hors DS</span>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
      {action && <div className="empty__action">{action}</div>}
    </div>
  );
}

export function OriginBadge({ origin }: { origin: Origin }) {
  return (
    <span className={`badge badge--${origin}`} title={originHelp[origin]}>
      {origin === 'redige' && <Icon name="sparkle" />}
      {originLabel[origin]}
    </span>
  );
}

/** Marque ce que l'IA a écrit en entier (solutions, questions) : pas de nuance, pas d'ambiguïté. */
export function AiBadge({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span className="badge badge--ai" title={title ?? originHelp.redige}>
      <Icon name="sparkle" />
      {children}
    </span>
  );
}

/**
 * D'où vient la correction d'une annale : du prof (officielle), de l'IA, ou des deux selon les questions.
 * Le badge est toujours visible : on doit savoir à qui se fier avant de lire un corrigé.
 */
export function CorrectionBadge({ correction }: { correction: 'officielle' | 'mixte' | 'ia' }) {
  if (correction === 'officielle') {
    return <span className="badge badge--corrige" title="Le corrigé vient d'un fichier de l'enseignant."><Icon name="shield" />Corrigé du prof</span>;
  }
  if (correction === 'mixte') {
    return <span className="badge badge--trust-relu" title="Certaines questions ont un corrigé officiel, les autres ont été rédigées par l'IA (c'est indiqué question par question)."><Icon name="shield" />Corrigé du prof + IA</span>;
  }
  return <span className="badge badge--ai" title="Aucun corrigé officiel : il a été rédigé par une IA."><Icon name="sparkle" />Corrigé rédigé par IA</span>;
}

/** Niveau de confiance d'une solution. « Non vérifié » est volontairement visible. */
export function TrustBadge({ trust }: { trust: Trust }) {
  const icon: IconName = trust === 'non_verifie' ? 'errors' : 'shield';
  return (
    <span className={`badge badge--trust-${trust}`} title={trust === 'non_verifie' ? "Solution rédigée à partir de l'énoncé, jamais confrontée à un corrigé : à relire avec prudence." : undefined}>
      <Icon name={icon} />
      {trustLabel[trust]}
    </span>
  );
}

/** Échéance d'un DS : date, compte à rebours, ou mention franche quand la date est inconnue. */
export function ExamChip({ exam, control }: { exam: ExamInfo; control: 'ET' | 'CC' | 'CCI' }) {
  if (control !== 'ET') return <span className="faint">Contrôle continu</span>;
  if (!exam.date) return <span className="faint">Date non publiée</span>;
  const urgent = exam.daysLeft !== null && exam.daysLeft <= 14;
  return (
    <span className={`exam-chip${urgent ? ' exam-chip--urgent' : ''}`}>
      <span className="mono">{countdown(exam.daysLeft)}</span>
      <span className="faint">{shortDate(exam.date)}</span>
    </span>
  );
}

/** Une case par chapitre : vide = pas commencé, hauteur = maîtrise, coche verte = maîtrisé, point rouge = à revoir. */
export function CoverageCells({ chapters, subjectId, size = 'md' }: { chapters: ChapterRow[]; subjectId?: string; size?: 'sm' | 'md' }) {
  if (!chapters.length) return null;
  return (
    <ul className={`cells cells--${size}`} aria-label="Couverture des chapitres">
      {chapters.map((c) => {
        const mastered = c.status === 'done' && c.mastery >= 0.8;
        const state = mastered ? 'Maîtrisé' : c.due > 0 ? `${c.due} à revoir` : c.mastery > 0 ? `Maîtrise ${pct(c.mastery)}` : 'Pas commencé';
        const body = (
          <span className={`cell${mastered ? ' cell--done' : ''}${c.due > 0 ? ' cell--due' : ''}`} style={{ ['--fill' as string]: `${Math.round(c.mastery * 100)}%` }}>
            {mastered && <Icon name="check" />}
          </span>
        );
        return (
          <li key={c.id}>
            {subjectId ? (
              <Link to={`/chapitres/${c.id}`} title={`${c.title} — ${state}`} aria-label={`${c.title} : ${state}`}>{body}</Link>
            ) : (
              <span title={`${c.title} — ${state}`}>{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Spinner({ label = 'Chargement…' }: { label?: string }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      <span className="loading__bar" aria-hidden />
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (error instanceof Error && 'status' in error && (error as { status: number }).status === 0) {
    return <Notice tone="amber" title="Pas de réseau">Cette page a besoin du serveur : reviens dès que la connexion est rétablie.</Notice>;
  }
  return <Notice tone="red" title="Impossible de charger ces données">{error instanceof Error ? error.message : 'Erreur inconnue.'}</Notice>;
}
