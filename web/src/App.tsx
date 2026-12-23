import { lazy, Suspense } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { Shell } from './components/Shell';
import { Spinner } from './components/ui';
import { Home } from './pages/Home';
import { Login } from './pages/Login';

/* Chaque écran est un fichier à part, chargé à la première visite (et gardé en cache par le service worker). */
const AboutPage = lazy(() => import('./pages/About').then((m) => ({ default: m.AboutPage })));
const ProgrammesPage = lazy(() => import('./pages/Programmes').then((m) => ({ default: m.ProgrammesPage })));
const CarnetsPage = lazy(() => import('./pages/Carnets').then((m) => ({ default: m.CarnetsPage })));
const CarnetEditorPage = lazy(() => import('./pages/CarnetEditor').then((m) => ({ default: m.CarnetEditorPage })));
const AdminPage = lazy(() => import('./pages/Admin').then((m) => ({ default: m.AdminPage })));
const ChapterPage = lazy(() => import('./pages/Chapter').then((m) => ({ default: m.ChapterPage })));
const ConnectPage = lazy(() => import('./pages/Connect').then((m) => ({ default: m.ConnectPage })));
const AuthorizePage = lazy(() => import('./pages/Authorize').then((m) => ({ default: m.AuthorizePage })));
const ErrorsPage = lazy(() => import('./pages/Errors').then((m) => ({ default: m.ErrorsPage })));
const ExercisePage = lazy(() => import('./pages/Exercise').then((m) => ({ default: m.ExercisePage })));
const GradesPage = lazy(() => import('./pages/Grades').then((m) => ({ default: m.GradesPage })));
const LabsPage = lazy(() => import('./pages/Labs').then((m) => ({ default: m.LabsPage })));
const LabPage = lazy(() => import('./pages/Labs').then((m) => ({ default: m.LabPage })));
const LeaderboardPage = lazy(() => import('./pages/Classement').then((m) => ({ default: m.LeaderboardPage })));
const OfflinePage = lazy(() => import('./pages/Offline').then((m) => ({ default: m.OfflinePage })));
const MockPage = lazy(() => import('./pages/Mock').then((m) => ({ default: m.MockPage })));
const PlanningPage = lazy(() => import('./pages/Planning').then((m) => ({ default: m.PlanningPage })));
const PaperPage = lazy(() => import('./pages/Exams').then((m) => ({ default: m.PaperPage })));
const Quiz = lazy(() => import('./pages/Quiz').then((m) => ({ default: m.Quiz })));
const SpecialExamPage = lazy(() => import('./pages/SpecialExam').then((m) => ({ default: m.SpecialExamPage })));
const WalkthroughPage = lazy(() => import('./pages/Walkthrough').then((m) => ({ default: m.WalkthroughPage })));
const SearchPage = lazy(() => import('./pages/Search').then((m) => ({ default: m.SearchPage })));
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })));
const SubjectShell = lazy(() => import('./pages/SubjectHub').then((m) => ({ default: m.SubjectShell })));
const SubjectOverview = lazy(() => import('./pages/SubjectHub').then((m) => ({ default: m.SubjectOverview })));
const SubjectCm = lazy(() => import('./pages/SubjectHub').then((m) => ({ default: m.SubjectCm })));
const SubjectTd = lazy(() => import('./pages/SubjectHub').then((m) => ({ default: m.SubjectTd })));
const SubjectAnnales = lazy(() => import('./pages/SubjectHub').then((m) => ({ default: m.SubjectAnnales })));
const SubjectExtras = lazy(() => import('./pages/SubjectHub').then((m) => ({ default: m.SubjectExtras })));
const SubjectRevision = lazy(() => import('./pages/SubjectHub').then((m) => ({ default: m.SubjectRevision })));
const LegacyRedirect = lazy(() => import('./pages/SubjectHub').then((m) => ({ default: m.LegacyRedirect })));
const OldTabRedirect = lazy(() => import('./pages/SubjectHub').then((m) => ({ default: m.OldTabRedirect })));
const UmlWorkshopPage = lazy(() => import('./pages/UmlWorkshop').then((m) => ({ default: m.UmlWorkshopPage })));
const UmlNotionPage = lazy(() => import('./pages/UmlWorkshop').then((m) => ({ default: m.UmlNotionPage })));
const UmlPatternPage = lazy(() => import('./pages/UmlPattern').then((m) => ({ default: m.UmlPatternPage })));
const SubjectsPage = lazy(() => import('./pages/Subjects').then((m) => ({ default: m.SubjectsPage })));

/** `bare` : sans la coque (dock, assistante), pour un écran qui prend toute la place. */
function RequireAuth({ admin, bare }: { admin?: boolean; bare?: boolean }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="page"><Spinner label="Connexion…" /></div>;
  if (!user) return <Navigate to="/connexion" replace state={{ from: location.pathname + location.search }} />;
  if (admin && user.role !== 'admin') return <Navigate to="/" replace />;
  if (bare) return <Suspense fallback={<div className="page"><Spinner /></div>}><Outlet /></Suspense>;
  return <Shell />;
}

function NotFound() {
  return (
    <div className="page page--narrow">
      <div className="empty">
        <h1>Page introuvable</h1>
        <p className="muted">Ce lien ne mène à rien, ou le contenu a été déplacé.</p>
        <div className="empty__action"><Link className="btn btn--primary" to="/">Retour au relevé</Link></div>
      </div>
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/connexion" element={<Login />} />
      <Route element={<RequireAuth />}>
        <Route index element={<Home />} />
        <Route path="planning" element={<PlanningPage />} />
        <Route path="aujourdhui" element={<Navigate to="/planning" replace />} />
        <Route path="matieres" element={<SubjectsPage />} />
        <Route path="classement" element={<LeaderboardPage />} />
        <Route path="carnets" element={<CarnetsPage />} />
        <Route path="moyenne" element={<GradesPage />} />

        {/* Tout ce qui touche à une matière (ses onglets comme ses fiches, exercices, sujets et QCM) vit dans la même
            enveloppe : l'en-tête et les onglets ne bougent pas d'une page à l'autre. */}
        <Route element={<SubjectShell />}>
          <Route path="matieres/:subjectId">
            <Route index element={<SubjectOverview />} />
            <Route path="cm" element={<SubjectCm />} />
            <Route path="td" element={<SubjectTd />} />
            <Route path="annales" element={<SubjectAnnales />} />
            <Route path="exos" element={<SubjectExtras />} />
            <Route path="reviser" element={<SubjectRevision />} />
            <Route path="uml" element={<UmlWorkshopPage />} />
            <Route path="uml/notions/:notionId" element={<UmlNotionPage />} />
            <Route path="uml/:patternId" element={<UmlPatternPage />} />
            {/* Les onglets d'avant mènent à leur nouvelle place. */}
            <Route path="fiches" element={<OldTabRedirect tab="cm" />} />
            <Route path="supports" element={<OldTabRedirect tab="cm" />} />
            <Route path="exercices" element={<OldTabRedirect tab="exos" />} />
            <Route path="examens" element={<OldTabRedirect tab="annales" />} />
            <Route path="parcours" element={<OldTabRedirect tab="" />} />
          </Route>
          <Route path="chapitres/:id" element={<ChapterPage />} />
          <Route path="exercices/:id" element={<ExercisePage />} />
          <Route path="examens/:id" element={<PaperPage />} />
          <Route path="quiz" element={<Quiz />} />
          <Route path="examens/qcm" element={<MockPage />} />
        </Route>

        {/* Anciennes rubriques : elles vivent désormais dans l'espace de la matière. */}
        <Route path="fiches" element={<LegacyRedirect tab="cm" />} />
        <Route path="entrainement" element={<LegacyRedirect tab="exos" />} />
        <Route path="examens" element={<LegacyRedirect tab="annales" />} />
        <Route path="ds-blanc" element={<Navigate to="/examens/qcm" replace />} />
        <Route path="special-examen/:subjectId" element={<SpecialExamPage />} />
        <Route path="special-examen/:subjectId/:walkId" element={<WalkthroughPage />} />
        <Route path="labos" element={<LabsPage />} />
        <Route path="labos/:id" element={<LabPage />} />
        <Route path="erreurs" element={<ErrorsPage />} />
        <Route path="recherche" element={<SearchPage />} />
        <Route path="reglages" element={<SettingsPage />} />
        <Route path="hors-ligne" element={<OfflinePage />} />
        <Route path="ia" element={<ConnectPage />} />
        <Route path="programmes" element={<ProgrammesPage />} />
        <Route path="autoriser" element={<AuthorizePage />} />
        <Route path="a-propos" element={<AboutPage />} />
      </Route>
      <Route element={<RequireAuth bare />}>
        <Route path="carnets/:id" element={<CarnetEditorPage />} />
      </Route>
      <Route element={<RequireAuth admin />}>
        <Route path="admin" element={<AdminPage />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
