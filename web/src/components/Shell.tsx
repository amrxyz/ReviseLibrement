import { AgentProvider } from '../agent/AgentProvider';
import { AdviceHost } from '../agent/AdviceHost';
import { TopBar } from './TopBar';
import { Component, Suspense, lazy, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { api, type Settings } from '../api';
import { applyTheme, useAuth } from '../auth';
import { useFocusTrap } from '../focus';
import { useErrors } from '../hooks';
import { DeepFocusRuntime, FocusPanel, FocusTrigger } from './DeepFocus';
import { Icon, type IconName } from './Icon';
import { Palette } from './Palette';
import { SourcePanel, SourcePanelProvider } from './SourcePanel';
import { Spinner } from './ui';
import SITE from '../site.json';

// L'assistante est chargée à part et isolée : si son code échoue (navigateur ancien, mémoire), le reste de l'application reste intact.
const VoiceAssistant = lazy(() => import('./VoiceAssistant').then((m) => ({ default: m.VoiceAssistant })));

/** Une partie facultative de l'écran qui plante disparaît sans emporter la page. */
class Optional extends Component<{ children: ReactNode }, { failed: boolean; message: string }> {
  state = { failed: false, message: '' };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, message: error instanceof Error ? error.message : String(error) };
  }
  componentDidCatch(error: Error) {
    console.error(error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    // Le bouton de l'assistante ne disparaît pas sans rien dire : une pastille explique et propose de recharger.
    return (
      <button type="button" className="va-fab va-fab--error" onClick={() => window.location.reload()} title={this.state.message} aria-label="L'assistante n'a pas pu démarrer : recharger la page">
        <span aria-hidden>!</span>
      </button>
    );
  }
}

/** `short` : libellé de la barre mobile ; `wide` : seulement sur grand écran (sur mobile, l'entrée passe dans « Plus »). */
interface Item { to: string; label: string; icon: IconName; end?: boolean; badge?: number; short?: string; wide?: boolean }

function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden>
      <rect x="1" y="1" width="30" height="30" rx="9" fill="currentColor" opacity=".12" />
      <path d="M6 7v18h20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 13c4 0 5 10 9 10s5-6 10-6" fill="none" stroke="var(--blue)" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M24 6v14" stroke="var(--red)" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Une page qui plante ne doit pas emporter toute l'application (écran blanc, navigation perdue) : la navigation reste,
 * et le message propose de recharger. L'erreur est remise à zéro à chaque changement d'écran (`resetKey`).
 */
class RouteBoundary extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
    // Après une mise en ligne, un onglet resté ouvert réclame des fichiers de l'ancienne version, qui n'existent plus : une page ne peut plus
    // se charger. Recharger règle ça. Une seule fois par minute, pour ne pas boucler si le problème est autre.
    if (/dynamically imported module|importing a module script|module script failed/i.test(error.message)) {
      try {
        const last = Number(sessionStorage.getItem('rv_reloaded_for_chunk') ?? 0);
        if (Date.now() - last > 60_000) {
          sessionStorage.setItem('rv_reloaded_for_chunk', String(Date.now()));
          window.location.reload();
        }
      } catch {
        /* stockage indisponible : le bouton « Recharger » reste proposé */
      }
    }
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page page--narrow">
        <div className="empty">
          <h1>Cette page n'a pas pu s'afficher</h1>
          <p className="muted">Un contenu manque ou la connexion a été coupée. Tu peux recharger, ou revenir aux matières.</p>
          <div className="empty__action">
            <button className="btn btn--primary" onClick={() => window.location.reload()}>Recharger</button>
            <Link className="btn" to="/matieres">Mes matières</Link>
          </div>
        </div>
      </div>
    );
  }
}

/** Le navigateur a-t-il du réseau ? (« online » et « offline » se déclenchent au branchement et à la perte de connexion.) */
function useOnline(): boolean {
  const [on, setOn] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOn(true);
    const down = () => setOn(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return on;
}

/** Capsule sous la navigation quand le réseau manque : on lit la copie téléchargée, en lecture seule. */
function OfflineBar() {
  if (useOnline()) return null;
  return (
    <div className="offline-bar" role="status">
      <Icon name="cloudOff" />
      <span>Hors connexion : tu lis les matières téléchargées. Ta progression ne s'enregistre pas.</span>
      <Link className="btn btn--sm" to="/matieres">Mes matières</Link>
    </div>
  );
}

/** Trois états d'apparence, appliqués tout de suite puis enregistrés. */
function ThemeSwitch() {
  const { settings, refresh } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!settings) return null;
  const modes: { v: Settings['theme']; label: string }[] = [
    { v: 'light', label: 'Clair' },
    { v: 'dark', label: 'Sombre' },
    { v: 'auto', label: 'Système' }
  ];
  async function choose(theme: Settings['theme']) {
    applyTheme(theme);
    setBusy(true);
    try {
      await api.put('/auth/me/settings', {
        dailyMinutes: settings!.daily_minutes,
        newPerDay: settings!.new_per_day,
        desiredRetention: settings!.desired_retention,
        theme
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="segmented" role="group" aria-label="Apparence">
      {modes.map((m) => (
        <button key={m.v} aria-pressed={settings.theme === m.v} disabled={busy} onClick={() => void choose(m.v)}>
          {m.label}
        </button>
      ))}
    </div>
  );
}

/**
 * L'écran courant, pour décider quand rejouer l'animation d'arrivée. Tout ce qui appartient à une même matière (ses onglets,
 * ses fiches, exercices, sujets et QCM) est le même écran : rien ne bouge quand on passe de l'un à l'autre.
 */
function screenKey(pathname: string, search: string): string {
  const p = pathname.split('/').filter(Boolean);
  if (p[0] === 'matieres' && p[1]) return `/matieres/${p[1]}`;
  if ((p[0] === 'chapitres' || p[0] === 'exercices' || (p[0] === 'examens' && p[1] !== 'qcm')) && p[1]) return `/matieres/${p[1].split('.')[0]}`;
  if (p[0] === 'quiz' || (p[0] === 'examens' && p[1] === 'qcm')) {
    const subject = new URLSearchParams(search).get('subject');
    if (subject) return `/matieres/${subject}`;
  }
  return pathname.split('/').slice(0, 3).join('/');
}

export function Shell() {
  const { user, logout } = useAuth();
  const errors = useErrors();
  const location = useLocation();
  const [more, setMore] = useState(false);
  const [account, setAccount] = useState(false);
  const [hasBack, setHasBack] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  useFocusTrap(moreRef, more);
  useFocusTrap(accountRef, account);
  const reportCount = errors.data?.length ?? 0;

  /* Un panneau ne survit pas à un changement d'écran ; Échap les referme tous. */
  useEffect(() => {
    setMore(false);
    setAccount(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!more && !account) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMore(false);
        setAccount(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [more, account]);

  const primary: Item[] = [
    { to: '/', label: 'Relevé', icon: 'plot', end: true },
    { to: '/planning', label: 'Planning', icon: 'calendar' },
    { to: '/matieres', label: 'Matières', icon: 'subjects' },
    { to: '/carnets', label: 'Carnets', icon: 'notebook' },
    { to: '/classement', label: 'Classement', icon: 'users' }
  ];
  const secondary: Item[] = [
    { to: '/moyenne', label: 'Calculateur de moyenne', icon: 'calculator' },
    { to: '/recherche', label: 'Recherche', icon: 'search' },
    { to: '/labos', label: 'Labos interactifs', icon: 'flask' },
    { to: '/hors-ligne', label: 'Hors connexion', icon: 'download' },
    { to: '/erreurs', label: 'Carnet d’erreurs', icon: 'errors', badge: reportCount },
    { to: '/ia', label: 'Connecter une IA', icon: 'sparkle' },
    { to: '/programmes', label: 'Programmes officiels', icon: 'book' },
    { to: '/a-propos', label: 'À propos du contenu', icon: 'sparkle' },
    ...(user?.role === 'admin' ? [{ to: '/admin', label: 'Administration', icon: 'shield' as IconName }] : [])
  ];
  const accountLinks: Item[] = [
    { to: '/reglages', label: 'Réglages', icon: 'settings' },
    { to: '/hors-ligne', label: 'Hors connexion', icon: 'download' },
    { to: '/ia', label: 'Connecter une IA', icon: 'sparkle' },
    { to: '/programmes', label: 'Programmes officiels', icon: 'book' },
    { to: '/a-propos', label: 'À propos du contenu', icon: 'sparkle' },
    ...(user?.role === 'admin' ? [{ to: '/admin', label: 'Administration', icon: 'shield' as IconName }] : [])
  ];

  return (
    <SourcePanelProvider>
      <AgentProvider>
      <div className="app" data-route={location.pathname.split('/')[1] || 'releve'} data-back={hasBack}>
        <TopBar onBackVisible={setHasBack} />
        <main className="main" id="contenu">
          <OfflineBar />
          {/* Un nouvel écran se pose en douceur ; passer d'un onglet à l'autre d'une même matière ne rejoue pas l'animation. */}
          <div className="route-view" key={screenKey(location.pathname, location.search)}>
            <RouteBoundary resetKey={location.pathname + location.search}>
              <Suspense fallback={<div className="page"><Spinner /></div>}>
                <Outlet />
              </Suspense>
            </RouteBoundary>
          </div>
        </main>

        {/* L'îlot d'identité : desktop seulement, le compte vit dans « Plus » sur mobile. */}
        <div className="identity">
          <FocusTrigger />
          <button className="identity__btn" onClick={() => setAccount((v) => !v)} aria-expanded={account} aria-haspopup="dialog">
            <span className="identity__face" aria-hidden>{user?.displayName.slice(0, 1).toUpperCase()}</span>
            <span className="identity__name">{user?.displayName}</span>
            <Icon name="chevronDown" />
          </button>
        </div>

        {/* L'îlot de navigation */}
        <nav className="dock" aria-label="Navigation principale">
          <NavLink to="/" className="dock__brand" aria-label={`${SITE.nom}, relevé`}>
            <BrandMark />
          </NavLink>
          {primary.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} title={i.label} className={`dock__item${i.wide ? ' dock__item--wide' : ''}`}>
              <Icon name={i.icon} />
              <span className="dock__label">{i.label}</span>
              {i.short && <span className="dock__label dock__label--short">{i.short}</span>}
              {!!i.badge && <span className="dock__badge" aria-label={`${i.badge} en attente`}>{i.badge > 99 ? '99+' : i.badge}</span>}
            </NavLink>
          ))}
          <span className="dock__sep" aria-hidden />
          <button className="dock__item" title="Plus" onClick={() => setMore((v) => !v)} aria-expanded={more} aria-haspopup="dialog">
            <Icon name="menu" />
            <span className="dock__label">Plus</span>
            {reportCount > 0 && <span className="dock__badge">{reportCount > 99 ? '99+' : reportCount}</span>}
          </button>
        </nav>

        {(more || account) && <div className="veil" onClick={() => { setMore(false); setAccount(false); }} />}

        {more && (
          <div ref={moreRef} className="panel panel--from-dock" role="dialog" aria-modal="true" aria-label="Plus">
            <p className="panel__title">S’entraîner</p>
            <div className="panel__grid">
              {primary.filter((i) => i.wide).map((i) => (
                <NavLink key={i.to} to={i.to} className="panel__link panel__link--narrow">
                  <Icon name={i.icon} />
                  {i.label}
                </NavLink>
              ))}
              {secondary.map((i) => (
                <NavLink key={i.to} to={i.to} className="panel__link">
                  <Icon name={i.icon} />
                  {i.label}
                  {!!i.badge && <span className="panel__hint">{i.badge}</span>}
                </NavLink>
              ))}
            </div>
            <div className="panel__foot">
              <p className="panel__title">Apparence</p>
              <ThemeSwitch />
            </div>
            <div className="panel__foot">
              <div className="panel__account">
                <span className="identity__face" aria-hidden>{user?.displayName.slice(0, 1).toUpperCase()}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="identity__name">{user?.displayName}</div>
                  <div className="identity__sub">{user?.role === 'admin' ? 'Administrateur' : 'Étudiant'} · {user?.username}</div>
                </div>
              </div>
              <div className="panel__row">
                <NavLink to="/reglages" className="panel__link" style={{ paddingInline: 12 }}>
                  <Icon name="settings" /> Réglages
                </NavLink>
                <button className="btn btn--quiet btn--sm" onClick={() => void logout()}>
                  <Icon name="logout" /> Se déconnecter
                </button>
              </div>
            </div>
          </div>
        )}

        {account && (
          <div ref={accountRef} className="panel panel--from-identity" role="dialog" aria-modal="true" aria-label="Compte">
            <div className="panel__account">
              <span className="identity__face" aria-hidden>{user?.displayName.slice(0, 1).toUpperCase()}</span>
              <div style={{ minWidth: 0 }}>
                <div className="identity__name">{user?.displayName}</div>
                <div className="identity__sub">{user?.role === 'admin' ? 'Administrateur' : 'Étudiant'}</div>
              </div>
            </div>
            <div className="panel__grid">
              {accountLinks.map((i) => (
                <NavLink key={i.to} to={i.to} className="panel__link">
                  <Icon name={i.icon} /> {i.label}
                </NavLink>
              ))}
            </div>
            <div className="panel__foot">
              <p className="panel__title">Apparence</p>
              <ThemeSwitch />
            </div>
            <div className="panel__foot">
              <button className="btn btn--quiet btn--sm" onClick={() => void logout()}>
                <Icon name="logout" /> Se déconnecter
              </button>
            </div>
          </div>
        )}

        <Palette />
        <DeepFocusRuntime />
        <FocusPanel />
        <Optional>
          <Suspense fallback={null}>
            <VoiceAssistant />
            <AdviceHost />
          </Suspense>
        </Optional>
      </div>
      <SourcePanel />
      </AgentProvider>
    </SourcePanelProvider>
  );
}
