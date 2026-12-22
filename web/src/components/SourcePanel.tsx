import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { SourceRef } from '../api';
import { catalogCode, fileLabel, needsOwnPdfViewer, sourceUrl, trappedInInstalledApp } from '../lib';
import { PANEL_MIN as MIN_W, clampPanelWidth, defaultPanelWidth, maxPanelWidth } from '../panelWidth';
import { Icon } from './Icon';

interface Opened { subjectId: string; code: string; ref: SourceRef }
interface Ctx {
  opened: Opened | null;
  open(subjectId: string, code: string, ref: SourceRef): void;
  close(): void;
}
const SourceCtx = createContext<Ctx | null>(null);
// pdf.js pèse lourd : il n'est chargé que si un écran tactile ouvre un PDF.
const PdfViewer = lazy(() => import('./PdfViewer').then((m) => ({ default: m.PdfViewer })));

export function SourcePanelProvider({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  // Téléphone et tablette : le panneau couvre l'écran. Il prend une entrée d'historique pour que le geste « retour » du
  // système le ferme (au lieu de quitter la page) ; la croix la défait pour que l'historique reste propre.
  const pushed = useRef(false);
  const open = useCallback((subjectId: string, code: string, ref: SourceRef) => {
    // Écran étroit ou tactile (iPad en paysage compris) : le geste « retour » du système doit fermer le panneau.
    if (!pushed.current && window.matchMedia('(max-width: 999px), (pointer: coarse)').matches) {
      window.history.pushState({ ...(window.history.state as object | null), sourcePanel: true }, '');
      pushed.current = true;
    }
    setOpened({ subjectId, code, ref });
  }, []);
  const close = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    }
    setOpened(null);
  }, []);
  const value = useMemo(() => ({ opened, open, close }), [opened, open, close]);

  useEffect(() => {
    document.body.classList.toggle('has-source-panel', opened !== null);
    if (!opened) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const onPop = () => {
      pushed.current = false;
      setOpened(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('popstate', onPop);
    };
  }, [opened, close]);

  return <SourceCtx.Provider value={value}>{children}</SourceCtx.Provider>;
}

export const useSourcePanel = (): Ctx => {
  const v = useContext(SourceCtx);
  if (!v) throw new Error('useSourcePanel hors SourcePanelProvider');
  return v;
};

// ─── largeur réglable ────────────────────────────────────────────────────────

const WIDTH_KEY = 'revise.sourcePanelWidth';
const defaultWidth = () => defaultPanelWidth(window.innerWidth);
const maxWidth = () => maxPanelWidth(window.innerWidth);
const clampWidth = (w: number) => clampPanelWidth(w, window.innerWidth);
function storedWidth(): number | null {
  try {
    const v = Number(window.localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** Poignée sur le bord gauche du panneau : on tire pour agrandir le PDF, la fiche à gauche s'adapte. */
function useResizableWidth(active: boolean) {
  const [width, setWidth] = useState<number>(() => clampWidth(storedWidth() ?? defaultWidth()));
  const [dragging, setDragging] = useState(false);
  const custom = useRef(storedWidth() !== null);

  const apply = useCallback((w: number, save = false) => {
    const next = clampWidth(w);
    setWidth(next);
    if (save) {
      custom.current = true;
      try { window.localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* stockage indisponible : la largeur ne sera pas retenue */ }
    }
  }, []);

  // La variable CSS pilote à la fois le panneau et la marge de la page.
  useEffect(() => {
    if (!active) return;
    document.documentElement.style.setProperty('--source-panel-w', `${width}px`);
    return () => { document.documentElement.style.removeProperty('--source-panel-w'); };
  }, [active, width]);

  // Fenêtre redimensionnée (rotation de la tablette…) : on reste dans les bornes, ou on suit la largeur d'origine.
  useEffect(() => {
    if (!active) return;
    const onResize = () => setWidth((w) => clampWidth(custom.current ? w : defaultWidth()));
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [active]);

  useEffect(() => {
    document.body.classList.toggle('source-resizing', dragging);
    return () => document.body.classList.remove('source-resizing');
  }, [dragging]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  // Le panneau est collé au bord droit : sa largeur est la distance entre le pointeur et ce bord.
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging) apply(window.innerWidth - e.clientX);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    apply(window.innerWidth - e.clientX, true);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 80 : 24;
    if (e.key === 'ArrowLeft') { e.preventDefault(); apply(width + step, true); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); apply(width - step, true); }
    else if (e.key === 'Home') { e.preventDefault(); apply(MIN_W, true); }
    else if (e.key === 'End') { e.preventDefault(); apply(maxWidth(), true); }
  };
  const reset = () => {
    custom.current = false;
    try { window.localStorage.removeItem(WIDTH_KEY); } catch { /* sans effet */ }
    setWidth(clampWidth(defaultWidth()));
  };

  return { width, dragging, handle: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onKeyDown, onDoubleClick: reset } };
}

/** Panneau latéral qui affiche le PDF d'origine à la page citée. */
export function SourcePanel() {
  const { opened, close } = useSourcePanel();
  const { width, handle } = useResizableWidth(opened !== null);
  if (!opened) return null;
  const { subjectId, code, ref } = opened;
  const url = sourceUrl(subjectId, ref);
  const own = needsOwnPdfViewer();
  const trapped = trappedInInstalledApp();
  return (
    <aside className="source-panel" aria-label="Support d'origine">
      <div
        className="source-panel__grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="Largeur du panneau (tirer, ou flèches du clavier ; double-clic pour rétablir)"
        aria-valuemin={MIN_W}
        aria-valuemax={maxWidth()}
        aria-valuenow={width}
        tabIndex={0}
        title="Tirer pour élargir ou rétrécir · double-clic : largeur d'origine"
        {...handle}
      />
      <div className="source-panel__head">
        <Icon name="file" />
        <div className="source-panel__title">
          <strong>{fileLabel(ref.file)} · page {ref.page}</strong>
          <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{catalogCode(code, ref)}</span>
        </div>
        {!trapped && (
          <a className="btn btn--quiet btn--sm" href={url} target="_blank" rel="noreferrer" title="Ouvrir dans un nouvel onglet">
            <Icon name="external" />
            <span className="source-panel__ext">Ouvrir le PDF</span>
          </a>
        )}
        <button className="btn btn--quiet btn--sm" onClick={close} aria-label="Fermer le panneau">
          <Icon name="x" />
        </button>
      </div>
      {/* key = fichier : changer de page dans le même PDF ne recharge pas le lecteur */}
      {own ? (
        <Suspense fallback={<p className="pdfv__note">Chargement du PDF…</p>}>
          <PdfViewer key={`${subjectId}/${ref.file}`} url={url} page={ref.page} title={`${ref.file}, page ${ref.page}`} />
        </Suspense>
      ) : (
        <iframe key={`${subjectId}/${ref.file}`} src={url} title={`${ref.file}, page ${ref.page}`} />
      )}
    </aside>
  );
}

/** Code de catalogue cliquable (OPT·CM1·p.12) : ouvre le PDF à la page. */
export function SourceChip({ subjectId, code, src, origin }: { subjectId: string; code: string; src: SourceRef; origin?: string }) {
  const { open } = useSourcePanel();
  return (
    <button type="button" className="code-ref" onClick={() => open(subjectId, code, src)} title={`Ouvrir le support d'origine${origin ? ` (${origin})` : ''}`}>
      <Icon name="file" />
      <span className="mono">{catalogCode(code, src)}</span>
    </button>
  );
}
