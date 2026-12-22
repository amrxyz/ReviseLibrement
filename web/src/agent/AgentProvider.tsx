import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSourcePanel } from '../components/SourcePanel';
import { useAuth } from '../auth';
import { takeWelcomeTour } from './welcome';
import { clearHighlights, clickControl, highlight, pointTo, scrollPage, scrollToHeading } from './dom';
import { getCurrentChapter } from './pageContext';
import { TourOverlay } from './TourOverlay';
import { EdgeLight } from './EdgeLight';
import { edge } from './signals';
import type { Action } from './intents.ts';

/**
 * L'agent dans l'application : il peut y naviguer, surligner, montrer un menu du doigt, fermer des panneaux et choisir sa place à l'écran.
 * Ce fournisseur est tenu par la coquille de l'application (Shell) : l'assistante (chargée à part) l'utilise pour exécuter ses actions.
 */

export type Layout = 'dock' | 'float';
const LAYOUT_KEY = 'revise.assistantLayout';

interface AgentCtx {
  /** Où vit l'assistante : ancrée sur le côté (grand écran) ou en bulle flottante. */
  layout: Layout;
  setLayout(l: Layout): void;
  /** Exécute des actions dans l'ordre ; rend de courtes remarques quand une action n'a rien trouvé à faire. */
  run(actions: Action[]): Promise<string[]>;
  /** Lance la visite guidée de l'application. */
  startTour(): void;
  /** La visite guidée est en cours : l'agent ne propose rien pendant ce temps. */
  touring: boolean;
}
const Ctx = createContext<AgentCtx | null>(null);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function AgentProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const source = useSourcePanel();
  const [layout, setLayoutState] = useState<Layout>(() => {
    try {
      return window.localStorage.getItem(LAYOUT_KEY) === 'dock' ? 'dock' : 'float';
    } catch {
      return 'float';
    }
  });
  const [tour, setTour] = useState<number | null>(null);
  const here = useRef(pathname);
  here.current = pathname;

  const setLayout = useCallback((l: Layout) => {
    setLayoutState(l);
    try {
      window.localStorage.setItem(LAYOUT_KEY, l);
    } catch {
      /* préférence non retenue : elle vaut pour cette visite */
    }
  }, []);

  // Un surlignage ne survit pas au changement de page.
  useEffect(() => {
    clearHighlights();
  }, [pathname]);

  // Un compte tout juste créé : l'agent lui fait visiter l'application, une seule fois (agent/welcome.ts). Le drapeau est lu une fois, puis
  // la visite part après un court instant, le temps que la page d'arrivée s'affiche.
  const { user } = useAuth();
  const welcome = useRef<boolean | null>(null);
  useEffect(() => {
    if (!user) return;
    if (welcome.current === null) welcome.current = takeWelcomeTour(user.id);
    if (!welcome.current) return;
    const timer = window.setTimeout(() => {
      welcome.current = false;
      setTour(0);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [user]);

  const run = useCallback(
    async (actions: Action[]): Promise<string[]> => {
      const notes: string[] = [];
      // La lumière fait le tour de l'écran : l'agent agit dans l'application.
      if (actions.some((a) => a.type !== 'closeAssistant' && a.type !== 'layout')) edge('act');
      for (const a of actions) {
        switch (a.type) {
          case 'navigate': {
            if (here.current !== a.to) {
              navigate(a.to);
              // la page se charge à la demande : on attend qu'elle soit affichée
              for (let i = 0; i < 20 && here.current !== a.to; i++) await sleep(100);
              await sleep(700);
            }
            break;
          }
          case 'back':
            navigate(-1);
            break;
          case 'highlight': {
            // le contenu d'une fiche arrive avec la page : on réessaie un peu avant de conclure qu'il n'y en a pas
            let n = 0;
            for (let i = 0; i < 10 && n === 0; i++) {
              n = highlight(a.what);
              if (n === 0) await sleep(300);
            }
            if (n === 0) notes.push("Je n'ai rien trouvé à surligner sur cette page : ouvre une fiche de cours.");
            else notes.push(`${n} élément${n > 1 ? 's' : ''} surligné${n > 1 ? 's' : ''}, numéroté${n > 1 ? 's' : ''} dans la page.`);
            break;
          }
          case 'clearHighlight':
            clearHighlights();
            break;
          case 'scroll':
            if (a.to === 'top' || a.to === 'bottom') scrollPage(a.to);
            else if (!scrollToHeading(a.to.heading)) notes.push(`Je ne trouve pas de section « ${a.to.heading} » sur cette page.`);
            break;
          case 'pointTo':
            if (!pointTo(a.path)) {
              // le menu n'est pas visible (téléphone, menu replié) : on y emmène
              navigate(a.path);
              notes.push('Ce menu est replié ici : je t’y emmène directement.');
            }
            break;
          case 'click': {
            const r = clickControl(a.label);
            if (r.status === 'none') notes.push(`Je ne vois pas « ${a.label} » sur cette page. Dis-moi un autre nom, ou « où est… ? » pour un menu.`);
            else if (r.status === 'many') notes.push(`Il y en a ${r.count} sur cette page : précise lequel (par exemple « ouvre la fiche du TD 0 »).`);
            break;
          }
          case 'closeSource':
            source.close();
            break;
          case 'closeAssistant':
            window.dispatchEvent(new Event('agent:close'));
            break;
          case 'layout':
            setLayout(a.mode);
            break;
          case 'startTour':
            setTour(0);
            break;
          case 'startLesson':
            if (getCurrentChapter() || here.current.startsWith('/chapitres/')) window.dispatchEvent(new Event('agent:lesson'));
            else notes.push('Ouvre d’abord une fiche de cours (Matières, puis un CM) : je te la ferai section par section.');
            break;
        }
      }
      return notes;
    },
    [navigate, source, setLayout]
  );

  const startTour = useCallback(() => setTour(0), []);
  const value = useMemo(() => ({ layout, setLayout, run, startTour, touring: tour !== null }), [layout, setLayout, run, startTour, tour]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <EdgeLight />
      {tour !== null && <TourOverlay index={tour} onIndex={setTour} onQuit={() => setTour(null)} />}
    </Ctx.Provider>
  );
}

export function useAgent(): AgentCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAgent hors AgentProvider');
  return v;
}
