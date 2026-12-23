/** Choisir un modèle de feuille et sa teinte : les vignettes sont les vrais dessins, en petit. */
import { useEffect, useRef } from 'react';
import { drawPaper, PAPER_GROUPS } from '../papers';
import { isDarkPaper, PAPER_COLORS, PAGE_H, PAGE_W, type PaperColor, type PaperKind } from '../types';

export function PaperPreview({ paper, paperColor, landscape }: { paper: PaperKind; paperColor: PaperColor; landscape?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const w = landscape ? PAGE_H : PAGE_W, h = landscape ? PAGE_W : PAGE_H;
    const k = ((landscape ? 96 : 68) * Math.min(window.devicePixelRatio || 1, 2)) / w;
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    // Traits épaissis : à cette taille, ceux de la page disparaîtraient.
    drawPaper(ctx, { paper, paperColor, w, h }, 4.5);
  }, [paper, paperColor, landscape]);
  return <canvas ref={ref} className={landscape ? 'nb-paper nb-paper--wide' : 'nb-paper'} aria-hidden />;
}

export function PaperChoice({ paper, paperColor, landscape, onPaper, onColor }: { paper: PaperKind; paperColor: PaperColor; landscape?: boolean; onPaper(p: PaperKind): void; onColor(c: PaperColor): void }) {
  return (
    <>
      <div className="nb-field">
        <span>Teinte du papier</span>
        <div className="nb-swatches" role="group" aria-label="Teinte du papier">
          {PAPER_COLORS.map((c) => (
            <button key={c.id} type="button" className="nb-swatch" style={{ background: c.fill }} data-dark={isDarkPaper(c.id)} aria-pressed={paperColor === c.id} aria-label={c.label} title={c.label} onClick={() => onColor(c.id)} />
          ))}
        </div>
      </div>
      <div className="nb-field">
        <span>Modèle de feuille</span>
        <div className="nb-paperlist" role="group" aria-label="Modèle de feuille">
          {PAPER_GROUPS.map((g) => (
            <div key={g.label}>
              <h3>{g.label}</h3>
              <div className="nb-papers">
                {g.papers.map((p) => (
                  <button key={p.id} type="button" aria-pressed={paper === p.id} onClick={() => onPaper(p.id)}>
                    <PaperPreview paper={p.id} paperColor={paperColor} landscape={landscape} />
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
