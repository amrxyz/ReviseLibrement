import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FocusTrigger } from './DeepFocus';
import { Icon } from './Icon';

/** Les écrans racine de la barre du bas : on n'y propose pas de retour. */
const ROOTS = new Set(['/', '/planning', '/matieres', '/classement']);

/**
 * Où mène « retour » quand il n'y a pas d'historique (page ouverte depuis un favori, une notification ou un lien partagé).
 * Un chapitre, un exercice ou une épreuve ne se rangent pas sous /chapitres, /exercices… : ces adresses n'existent pas,
 * on remonte donc à la matière, dont l'identifiant est le début de celui de la page (« optim.td1.ex2 » → optim).
 */
function parentOf(pathname: string): string {
  const [, section, id] = pathname.split('/');
  if (id && (section === 'chapitres' || section === 'exercices' || section === 'examens') && id.includes('.')) return `/matieres/${id.split('.')[0]}`;
  if (section === 'examens') return '/matieres';
  return pathname.split('/').slice(0, -1).join('/') || '/';
}

/** Hauteur de la zone sûre en haut (encoche, heure) : sert à savoir quand le grand titre passe sous la barre. */
function safeTop(): number {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;padding-top:env(safe-area-inset-top)';
  document.body.append(probe);
  const h = probe.offsetHeight;
  probe.remove();
  return h;
}

/** Le titre de la page affichée : celui du premier <h1> du contenu, relu à chaque écran. */
function usePageTitle(pathname: string): { title: string; large: boolean } {
  const [state, setState] = useState({ title: '', large: true });
  useEffect(() => {
    let io: IntersectionObserver | null = null;
    let current: Element | null = null;
    const margin = safeTop() + 8;
    const bind = (): void => {
      const h1 = document.querySelector('#contenu h1');
      if (h1 === current) return;
      io?.disconnect();
      current = h1;
      if (!h1) return setState({ title: '', large: true });
      io = new IntersectionObserver(([e]) => setState({ title: h1.textContent?.trim() ?? '', large: !!e?.isIntersecting }), { rootMargin: `-${margin}px 0px 0px 0px` });
      io.observe(h1);
    };
    setState({ title: '', large: true });
    bind();
    // Les écrans se chargent à la demande : on suit l'arrivée du <h1>.
    const main = document.getElementById('contenu');
    const mo = new MutationObserver(bind);
    if (main) mo.observe(main, { childList: true, subtree: true, characterData: true });
    return () => {
      io?.disconnect();
      mo.disconnect();
    };
  }, [pathname]);
  return state;
}

/**
 * Barre du haut, comme dans une application iOS : le grand titre de la page défile avec le contenu, puis se range
 * dans la barre de verre ; une flèche « retour » apparaît dès qu'on est dans un sous-écran. Téléphone et tablette seulement.
 */
export function TopBar({ onBackVisible }: { onBackVisible: (v: boolean) => void }) {
  const { pathname } = useLocation();
  const nav = useNavigate();
  const { title, large } = usePageTitle(pathname);
  const canGoBack = !ROOTS.has(pathname) && ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;
  const showBack = !ROOTS.has(pathname);
  useEffect(() => onBackVisible(showBack), [showBack, onBackVisible]);

  const back = (): void => {
    if (canGoBack) nav(-1);
    else nav(parentOf(pathname), { replace: true });
  };

  return (
    <header className="topbar" data-scrolled={!large && title !== ''} aria-label="Barre de titre">
      <div className="topbar__bg" aria-hidden />
      <div className="topbar__side">
        {showBack && (
          <button type="button" className="topbar__back" onClick={back} aria-label="Retour">
            <Icon name="chevronLeft" />
            <span>Retour</span>
          </button>
        )}
      </div>
      <p className="topbar__title" aria-hidden>{title}</p>
      <div className="topbar__side topbar__side--end">
        <FocusTrigger className="dfocus-trigger--top" />
      </div>
    </header>
  );
}
