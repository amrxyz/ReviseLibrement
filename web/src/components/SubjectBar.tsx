import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { usePapers, useSubjectSpace } from '../hooks';
import { Icon, type IconName } from './Icon';

/**
 * Les onglets d'une matière (Aperçu · CM · TD · Annales · Exos supp), partagés par l'espace de la matière
 * et par les pages de contenu (fiche, exercice, sujet, QCM), qui s'affichent sous le même en-tête.
 */
export type SubjectTab = 'apercu' | 'cm' | 'td' | 'annales' | 'exos' | 'revision' | 'uml';

/** `short` : libellé de la rangée à cinq colonnes sur téléphone. */
const TABS: { id: SubjectTab; label: string; short: string; path: string; icon: IconName }[] = [
  { id: 'apercu', label: 'Aperçu', short: 'Aperçu', path: '', icon: 'subjects' },
  { id: 'cm', label: 'Cours', short: 'Cours', path: 'cm', icon: 'book' },
  { id: 'td', label: 'Devoirs', short: 'Devoirs', path: 'td', icon: 'exercise' },
  { id: 'annales', label: 'Annales', short: 'Annales', path: 'annales', icon: 'exam' },
  { id: 'exos', label: 'Exos supp', short: 'Exos supp', path: 'exos', icon: 'lightbulb' },
  // Seulement pour une matière qui a des fiches « Réviser » (IA) : voir useTabCounts.
  { id: 'revision', label: 'Réviser', short: 'Réviser', path: 'reviser', icon: 'flag' },
  // Seulement pour une matière qui a un atelier UML (diagrammes de référence) : voir useTabCounts.
  { id: 'uml', label: 'Atelier UML', short: 'UML', path: 'uml', icon: 'diagram' }
];

/**
 * L'onglet actif d'après l'adresse. Une fiche de cours appartient à « CM », une fiche de TD ou de TP à « TD »,
 * un exercice du prof à « TD », un exercice d'examen d'une fiche « Réviser » à « Réviser », un exercice en plus, un QCM ou un examen blanc à « Exos supp », une annale à « Annales ».
 */
export function useActiveTab(subjectId: string | undefined): SubjectTab {
  const { pathname } = useLocation();
  const space = useSubjectSpace(subjectId);
  const papers = usePapers();
  const p = pathname.split('/').filter(Boolean);
  if (p[0] === 'matieres') return TABS.find((t) => t.path && t.path === p[2])?.id ?? 'apercu';
  const id = p[1];
  if (p[0] === 'chapitres') return space.data?.revision?.some((r) => r.id === id) ? 'revision' : space.data?.td.some((t) => t.id === id) ? 'td' : 'cm';
  if (p[0] === 'exercices') return space.data?.revision?.some((r) => r.exams?.some((x) => x.id === id)) ? 'revision' : space.data?.extras.some((g) => g.exercises.some((x) => x.id === id)) ? 'exos' : 'td';
  if (p[0] === 'quiz') return 'exos';
  if (p[0] === 'examens') return papers.data?.find((x) => x.id === id)?.kind === 'annale' ? 'annales' : 'exos';
  return 'apercu';
}

export function SubjectTabs({ subjectId, active, counts }: { subjectId: string; active: SubjectTab; counts?: Partial<Record<SubjectTab, number>> }) {
  return (
    <nav className="shub__tabs" aria-label="Espace de la matière">
      {TABS.filter((t) => (t.id !== 'uml' || !!counts?.uml || active === 'uml') && (t.id !== 'revision' || !!counts?.revision || active === 'revision')).map((t) => (
        <Link
          key={t.id}
          to={`/matieres/${subjectId}${t.path ? `/${t.path}` : ''}`}
          className="shub__tab"
          aria-current={active === t.id ? 'page' : undefined}
        >
          <Icon name={t.icon} />
          <span className="shub__label">{t.label}</span>
          <span className="shub__label shub__label--short">{t.short}</span>
          {!!counts?.[t.id] && <span className="shub__count mono">{counts[t.id]}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** Les pastilles des onglets : combien de CM, de TD, d'annales, d'exos supp. */
export function useTabCounts(subjectId: string | undefined): Partial<Record<SubjectTab, number>> {
  const space = useSubjectSpace(subjectId);
  const papers = usePapers();
  const mine = (papers.data ?? []).filter((p) => p.subjectId === subjectId);
  const extras = (space.data?.extras ?? []).reduce((n, g) => n + g.exercises.length, 0);
  return { cm: space.data?.cm.length, td: space.data?.td.length, annales: mine.filter((p) => p.kind === 'annale').length, exos: extras + mine.filter((p) => p.kind !== 'annale').length, revision: space.data?.revision?.length, uml: space.data?.uml?.patterns };
}

/**
 * La matière de la page affichée : `/matieres/:subjectId/…`, ou le préfixe de l'identifiant (« nsi.td3 » → dp) pour une
 * fiche, un exercice ou un sujet, ou `?subject=` pour un QCM.
 */
export function useRouteSubjectId(): string | undefined {
  const params = useParams();
  const [search] = useSearchParams();
  return params.subjectId ?? params.id?.split('.')[0] ?? search.get('subject') ?? undefined;
}
