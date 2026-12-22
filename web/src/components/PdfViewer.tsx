import { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { loadLib } from '../pdfjs';
import { Icon } from './Icon';

/**
 * Le PDF d'origine, dessiné par l'application : sur iPad et téléphone, l'aperçu PDF intégré à une page n'affiche que la première page et ne défile pas.
 * Ici chaque page est un canvas dans une colonne qui défile au doigt ; seules les pages proches de l'écran sont dessinées (la mémoire d'un iPad est
 * comptée). Charger ce fichier charge aussi pdf.js (voir SourcePanel : chargement à la demande).
 */

const ZOOMS = [1, 1.35, 1.8, 2.5];
/** Rapport hauteur / largeur supposé avant qu'une page soit dessinée (une diapositive 4:3). */
const GUESS = 0.75;

function Page({ doc, n, width, root, aspect, onAspect }: { doc: PDFDocumentProxy; n: number; width: number; root: HTMLElement | null; aspect: number; onAspect(n: number, a: number): void }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);

  // Une page n'est dessinée que lorsqu'elle est proche de la zone visible ; loin de l'écran, son canvas est vidé.
  useEffect(() => {
    if (!box.current || !root) return;
    const io = new IntersectionObserver(([e]) => setNear(!!e?.isIntersecting), { root, rootMargin: '1400px 0px' });
    io.observe(box.current);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    if (!near) {
      cv.width = 0;
      cv.height = 0;
      return;
    }
    let task: { cancel(): void; promise: Promise<unknown> } | null = null;
    let dead = false;
    void doc.getPage(n).then((page) => {
      if (dead) return;
      const base = page.getViewport({ scale: 1 });
      onAspect(n, base.height / base.width);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: (width / base.width) * dpr });
      cv.width = Math.floor(viewport.width);
      cv.height = Math.floor(viewport.height);
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      task = page.render({ canvasContext: ctx, viewport });
      task.promise.catch(() => undefined);
    });
    return () => {
      dead = true;
      task?.cancel();
    };
  }, [doc, n, width, near, onAspect]);

  return (
    <div ref={box} className="pdfv__page" data-page={n} style={{ width, height: Math.round(width * aspect) }}>
      <canvas ref={canvas} />
    </div>
  );
}

export function PdfViewer({ url, page, title }: { url: string; page: number; title: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [fit, setFit] = useState(0);
  const [zoom, setZoom] = useState(0);
  const [aspects, setAspects] = useState<Record<number, number>>({});
  const [current, setCurrent] = useState(page);

  // Le document.
  useEffect(() => {
    let dead = false;
    let loaded: PDFDocumentProxy | null = null;
    setState('loading');
    setDoc(null);
    void loadLib()
      .then((pdfjs) => pdfjs.getDocument({ url: url.split('#')[0]!, withCredentials: true }).promise)
      .then((d) => {
        loaded = d;
        if (dead) return void d.destroy();
        setDoc(d);
        setState('ready');
      })
      .catch(() => !dead && setState('error'));
    return () => {
      dead = true;
      void loaded?.destroy();
    };
  }, [url, attempt]);

  // La largeur d'une page suit la place disponible (rotation de l'iPad, panneau redimensionné).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    setRoot(el);
    const measure = () => setFit(Math.max(240, el.clientWidth - 20));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ready = fit > 0;
  const width = Math.round(fit * (ZOOMS[zoom] ?? 1));
  const count = doc?.numPages ?? 0;
  const aspectOf = (n: number) => aspects[n] ?? aspects[1] ?? GUESS;
  const onAspect = useCallback((n: number, a: number) => setAspects((all) => (all[n] === a ? all : { ...all, [n]: a })), []);

  const goTo = useCallback((n: number, smooth = false) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - 10, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  // À l'ouverture, et chaque fois qu'on demande une autre page du même PDF, on va à la page citée.
  useEffect(() => {
    if (state !== 'ready' || !ready) return;
    const t = window.setTimeout(() => goTo(Math.min(page, Math.max(1, count))), 60);
    return () => window.clearTimeout(t);
  }, [state, page, ready, count, goTo]);

  // La page en cours, d'après le défilement.
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const mid = el.scrollTop + el.clientHeight / 3;
    let best = 1;
    el.querySelectorAll<HTMLElement>('[data-page]').forEach((p) => {
      if (p.offsetTop <= mid) best = Number(p.dataset.page);
    });
    setCurrent(best);
  }, []);

  return (
    <div className="pdfv" role="document" aria-label={title}>
      <div className="pdfv__scroll" ref={scroller} onScroll={onScroll}>
        {state === 'loading' && <p className="pdfv__note">Chargement du PDF…</p>}
        {state === 'error' && (
          <div className="pdfv__note">
            <p>Je n’ai pas pu charger ce PDF.</p>
            <button type="button" className="btn btn--sm" onClick={() => setAttempt((a) => a + 1)}>Réessayer</button>
          </div>
        )}
        {doc && ready &&
          Array.from({ length: count }, (_, i) => i + 1).map((n) => (
            <Page key={n} doc={doc} n={n} width={width} root={root} aspect={aspectOf(n)} onAspect={onAspect} />
          ))}
      </div>

      {state === 'ready' && (
        <div className="pdfv__bar" role="toolbar" aria-label="Lecteur PDF">
          <button type="button" className="pdfv__btn" onClick={() => goTo(Math.max(1, current - 1), true)} disabled={current <= 1} aria-label="Page précédente"><Icon name="chevronLeft" /></button>
          <span className="pdfv__n mono" aria-live="polite">p. {current} / {count}</span>
          <button type="button" className="pdfv__btn" onClick={() => goTo(Math.min(count, current + 1), true)} disabled={current >= count} aria-label="Page suivante"><Icon name="chevronRight" /></button>
          <span className="pdfv__sep" aria-hidden="true" />
          <button type="button" className="pdfv__btn" onClick={() => setZoom((z) => Math.max(0, z - 1))} disabled={zoom === 0} aria-label="Réduire"><Icon name="minus" /></button>
          <button type="button" className="pdfv__btn" onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoom === ZOOMS.length - 1} aria-label="Agrandir"><Icon name="plus" /></button>
        </div>
      )}
    </div>
  );
}
