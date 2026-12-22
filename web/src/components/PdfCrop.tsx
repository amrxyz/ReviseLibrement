import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Zone } from '../api';
import { loadLib } from '../pdfjs';

/**
 * Un morceau d'énoncé découpé dans le PDF d'origine : la zone [haut, bas] d'une page (fractions de sa hauteur), marges
 * latérales retirées pour que le texte reste lisible sur téléphone. Le PDF passe par l'API (compte connecté).
 */
const SIDES: Zone = [0.105, 0.912];

const docs = new Map<string, Promise<PDFDocumentProxy>>();
function openDoc(url: string): Promise<PDFDocumentProxy> {
  let doc = docs.get(url);
  if (!doc) {
    doc = loadLib().then((pdfjs) => pdfjs.getDocument({ url, withCredentials: true }).promise);
    doc.catch(() => docs.delete(url));
    docs.set(url, doc);
  }
  return doc;
}

export function PdfCrop({ url, page, zone, mark, label }: { url: string; page: number; zone: Zone; mark?: Zone; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [top, bottom] = zone;
  // Hauteur provisoire d'après une page A4/Lettre, pour que rien ne saute quand le dessin arrive.
  const [ratio, setRatio] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!width) return;
    let dead = false;
    let task: { cancel(): void; promise: Promise<unknown> } | null = null;
    setFailed(false);
    openDoc(url)
      .then((d) => d.getPage(page))
      .then(async (p) => {
        if (dead) return;
        const base = p.getViewport({ scale: 1 });
        const cropW = base.width * (SIDES[1] - SIDES[0]);
        const cropH = base.height * (bottom - top);
        setRatio(cropH / cropW);
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const viewport = p.getViewport({ scale: (width / cropW) * dpr });
        // Dessin hors écran puis recopie : deux dessins ne se disputent jamais le même canvas.
        const off = document.createElement('canvas');
        off.width = Math.ceil(width * dpr);
        off.height = Math.ceil(width * (cropH / cropW) * dpr);
        const ctx = off.getContext('2d');
        if (!ctx) return;
        task = p.render({ canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -SIDES[0] * viewport.width, -top * viewport.height] });
        await task.promise;
        const cv = canvas.current;
        if (dead || !cv) return;
        cv.width = off.width;
        cv.height = off.height;
        cv.getContext('2d')?.drawImage(off, 0, 0);
      })
      .catch((e: unknown) => {
        if (!dead && (e as Error)?.name !== 'RenderingCancelledException') setFailed(true);
      });
    return () => {
      dead = true;
      task?.cancel();
    };
  }, [url, page, top, bottom, width]);

  const at = (y: number): string => `${((y - top) / (bottom - top)) * 100}%`;
  return (
    <div ref={box} className="crop" role="img" aria-label={label} style={{ aspectRatio: String(1 / (ratio ?? ((bottom - top) * 1.35) / (SIDES[1] - SIDES[0]))) }}>
      <canvas ref={canvas} />
      {mark && <span className="crop__mark" aria-hidden style={{ top: at(mark[0]), height: `${((mark[1] - mark[0]) / (bottom - top)) * 100}%` }} />}
      {failed && <p className="crop__error">Impossible d’afficher l’énoncé. Ouvre le PDF avec le bouton ci-dessous.</p>}
    </div>
  );
}
