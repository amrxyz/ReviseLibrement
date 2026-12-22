import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { TOUR, type TourStep } from './tour.ts';

/**
 * L'affichage de la visite guidée : la page s'assombrit autour de l'élément montré (le « projecteur »), et une carte explique l'étape
 * avec Précédent / Suivant / Quitter. Échap quitte, les flèches avancent et reculent. Le projecteur ne bloque pas la page : on peut
 * toucher l'élément montré. Si l'élément n'est pas visible (téléphone, menu replié), la carte s'affiche au centre.
 */

interface Box { top: number; left: number; width: number; height: number }

const PAD = 8;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Le premier élément visible parmi les sélecteurs de l'étape. */
function findTarget(step: TourStep): HTMLElement | null {
  for (const sel of step.targets) {
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if (el.getClientRects().length > 0 && !el.closest('.tour-card')) return el;
    }
  }
  return null;
}

export function TourOverlay({ index, onIndex, onQuit }: { index: number; onIndex: (i: number) => void; onQuit: () => void }) {
  const step = TOUR[index];
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const here = useRef(pathname);
  here.current = pathname;
  const [box, setBox] = useState<Box | null>(null);
  const [card, setCard] = useState<{ top: number; left: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const total = TOUR.length;

  // On va sur la page de l'étape, puis on fait défiler jusqu'à l'élément.
  useEffect(() => {
    if (!step) return;
    let cancelled = false;
    (async () => {
      if (step.path && here.current !== step.path) {
        navigate(step.path);
        for (let i = 0; i < 25 && here.current !== step.path && !cancelled; i++) await sleep(100);
      }
      for (let i = 0; i < 25 && !cancelled; i++) {
        const el = findTarget(step);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        await sleep(120);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [step, navigate]);

  // Le projecteur suit l'élément (défilement, redimensionnement, contenu qui arrive).
  useEffect(() => {
    if (!step) return;
    let raf = 0;
    const tick = () => {
      const el = findTarget(step);
      if (el) {
        const r = el.getBoundingClientRect();
        setBox((b) => (b && Math.abs(b.top - r.top) < 0.5 && Math.abs(b.left - r.left) < 0.5 && Math.abs(b.width - r.width) < 0.5 && Math.abs(b.height - r.height) < 0.5 ? b : { top: r.top, left: r.left, width: r.width, height: r.height }));
      } else setBox(null);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [step]);

  // La carte se pose sous l'élément (ou au-dessus s'il n'y a pas de place), sans sortir de l'écran.
  useLayoutEffect(() => {
    const c = cardRef.current;
    if (!c) return;
    const w = c.offsetWidth;
    const h = c.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!box || vw < 700) return setCard(null);
    let top = box.top + box.height + PAD + 12;
    if (top + h > vh - 12) top = box.top - PAD - 12 - h;
    if (top < 12) top = Math.max(12, Math.min(vh - h - 12, box.top + box.height / 2 - h / 2));
    const left = Math.max(12, Math.min(vw - w - 12, box.left + box.width / 2 - w / 2));
    setCard({ top, left });
  }, [box, index]);

  const next = () => (index >= total - 1 ? onQuit() : onIndex(index + 1));
  const prev = () => index > 0 && onIndex(index - 1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onQuit();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  if (!step) return null;
  const last = index >= total - 1;
  return (
    <>
      {box ? (
        <div className="tour-spot" style={{ top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 }} aria-hidden />
      ) : (
        <div className="tour-dim" aria-hidden />
      )}
      <div
        ref={cardRef}
        className={`tour-card${!box || !card ? ' tour-card--center' : ''}`}
        style={box && card ? { top: card.top, left: card.left } : undefined}
        role="dialog"
        aria-label="Visite guidée"
        aria-live="polite"
      >
        <div className="tour-card__head">
          <span className="tour-card__n mono">{index + 1}/{total}</span>
          <strong>{step.title}</strong>
          <button type="button" className="btn btn--quiet btn--sm" onClick={onQuit} aria-label="Quitter la visite"><Icon name="x" /></button>
        </div>
        <p className="tour-card__text">{step.text}</p>
        <div className="tour-card__dots" aria-hidden>
          {TOUR.map((s, i) => <i key={s.id} className={i === index ? 'on' : i < index ? 'done' : ''} />)}
        </div>
        <div className="tour-card__actions">
          <button type="button" className="btn btn--quiet btn--sm" onClick={prev} disabled={index === 0}>← Précédent</button>
          <button type="button" className="btn btn--sm btn--primary" onClick={next}>{last ? 'Terminer' : 'Suivant →'}</button>
        </div>
      </div>
    </>
  );
}
