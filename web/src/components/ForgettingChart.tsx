import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Projection, SubjectSummary } from '../api';
import { hueOf, pct, shortDate } from '../lib';

interface Props {
  projection: Projection;
  subjects: SubjectSummary[];
  focus?: string | null;
  onFocus?: (id: string | null) => void;
}

const DAY = 86_400_000;
const STEPS = [1, 2, 5, 7, 10, 14, 21, 30, 60];

/** Largeur réelle du conteneur : le graphique est dessiné en pixels, sinon le texte devient minuscule sur mobile. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(960);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setW(Math.max(300, Math.min(1100, Math.round(el.clientWidth))));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/**
 * Relevé de mémoire : abscisse = jours à venir, ordonnée = part de ce qui est retenu.
 * Chaque courbe est la mémoire projetée d'une matière SI l'étudiant ne révisait plus ;
 * les traits rouges marquent les DS. Réviser relève la courbe, c'est tout l'enjeu.
 */
export function ForgettingChart({ projection, subjects, focus, onFocus }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const figRef = useRef<HTMLElement>(null);
  const W = useWidth(figRef) - 24;
  const narrow = W < 560;
  const H = narrow ? 300 : Math.round(W * 0.37);
  const M = narrow ? { top: 26, right: 14, bottom: 36, left: 36 } : { top: 28, right: 28, bottom: 40, left: 52 };
  const [hover, setHover] = useState<number | null>(null);
  const byId = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const innerW = W - M.left - M.right;
  const innerH = H - M.top - M.bottom;
  const x = (d: number) => M.left + (d / projection.days) * innerW;
  const y = (v: number) => M.top + (1 - v) * innerH;

  // une graduation tous les ~80 px, sur un pas « rond » en jours
  const dayStep = STEPS.find((s) => (s / projection.days) * innerW >= 80) ?? 60;
  const xTicks: number[] = [];
  for (let d = 0; d <= projection.days; d += dayStep) xTicks.push(d);
  const dateAt = (d: number) => new Date(projection.start + d * DAY);

  const series = projection.series.filter((s) => byId.has(s.subjectId));

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = svgRef.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const d = Math.round(((px - M.left) / innerW) * projection.days);
    setHover(d >= 0 && d <= projection.days ? d : null);
  };

  const hoverRows = hover === null ? [] : series.map((s) => ({ s, v: s.values[hover] ?? 0 })).sort((a, b) => b.v - a.v).slice(0, 6);

  return (
    <figure className="chart" ref={figRef}>
      <svg
        ref={svgRef}
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Mémoire projetée de chaque matière jusqu'aux dates de DS, en l'absence de nouvelles révisions"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <clipPath id="plot-clip"><rect x={M.left} y={M.top} width={innerW} height={innerH} rx="16" /></clipPath>
          <linearGradient id="plot-fade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--blue)" stopOpacity="0.1" />
            <stop offset="100%" stopColor="var(--blue)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* la cuve du relevé : une surface de verre, des filets fins, aucun quadrillage sous le texte */}
        <rect x={M.left} y={M.top} width={innerW} height={innerH} rx="16" fill="var(--glass-well)" stroke="var(--glass-edge)" />
        <rect x={M.left} y={M.top} width={innerW} height={innerH} rx="16" fill="url(#plot-fade)" />
        {[0.25, 0.5, 0.75].map((v) => (
          <line key={v} x1={M.left} x2={M.left + innerW} y1={y(v)} y2={y(v)} stroke="var(--grid-minor)" strokeWidth="1" />
        ))}
        {xTicks.slice(1, -1).map((d) => (
          <line key={`v${d}`} x1={x(d)} x2={x(d)} y1={M.top} y2={M.top + innerH} stroke="var(--grid-minor)" strokeWidth="1" />
        ))}

        {/* ordonnée : 0 à 100 % */}
        {[0, 0.25, 0.5, 0.75, 1].map((v) => (
          <g key={v}>
            <line x1={M.left - 5} x2={M.left} y1={y(v)} y2={y(v)} stroke="var(--ink-3)" />
            <text x={M.left - 10} y={y(v) + 4} textAnchor="end" className="chart__tick">{Math.round(v * 100)}</text>
          </g>
        ))}
        <text x={M.left} y={14} className="chart__axis">mémoire retenue (%)</text>

        {/* seuil de confort : 85 % */}
        <line x1={M.left} x2={M.left + innerW} y1={y(0.85)} y2={y(0.85)} stroke="var(--green)" strokeDasharray="5 4" strokeWidth="1.2" opacity="0.75" />
        <text x={M.left + 6} y={y(0.85) - 5} textAnchor="start" className="chart__note" fill="var(--green)">objectif 85</text>

        {/* abscisse */}
        {xTicks.map((d) => (
          <g key={d}>
            <line x1={x(d)} x2={x(d)} y1={M.top + innerH} y2={M.top + innerH + 5} stroke="var(--ink-3)" />
            <text x={x(d)} y={M.top + innerH + 19} textAnchor="middle" className="chart__tick">{d === 0 ? 'auj.' : shortDate(dateAt(d).toISOString().slice(0, 10))}</text>
          </g>
        ))}
        <path d={`M${M.left} ${M.top + innerH}H${M.left + innerW}`} fill="none" stroke="var(--glass-edge)" strokeWidth="1.4" />

        {/* DS : traits rouges */}
        {[...projection.exams].sort((a, b) => a.daysLeft - b.daysLeft).map((e, i) => {
          const s = byId.get(e.subjectId);
          if (!s) return null;
          return (
            <g key={e.subjectId} className="chart__exam">
              <line x1={x(e.daysLeft)} x2={x(e.daysLeft)} y1={M.top} y2={M.top + innerH} stroke="var(--red)" strokeWidth="1.4" />
              {/* Les étiquettes de DS rapprochés sont décalées en hauteur pour ne pas se chevaucher. */}
              <text x={x(e.daysLeft) - 4} y={M.top + 11 + (i % 3) * 13} textAnchor="end" className="chart__exam-label">{s.code}</text>
            </g>
          );
        })}

        {/* courbes */}
        <g clipPath="url(#plot-clip)">
          {series.map((s, i) => {
            const subj = byId.get(s.subjectId)!;
            const dim = focus && focus !== s.subjectId;
            const d = s.values.map((v, k) => `${k === 0 ? 'M' : 'L'}${x(k).toFixed(1)} ${y(v).toFixed(1)}`).join('');
            return (
              <path
                key={s.subjectId}
                d={d}
                className="chart__trace subj"
                style={{ ['--h' as string]: hueOf(subj.color), ['--i' as string]: i, opacity: dim ? 0.18 : 1 }}
                pathLength={1}
                fill="none"
                strokeWidth={focus === s.subjectId ? 3 : 2.2}
                onPointerEnter={() => onFocus?.(s.subjectId)}
                onPointerLeave={() => onFocus?.(null)}
              />
            );
          })}
        </g>

        {/* repères sur les courbes à la date de leur DS */}
        {projection.exams.map((e) => {
          const s = series.find((q) => q.subjectId === e.subjectId);
          const subj = byId.get(e.subjectId);
          if (!s || !subj) return null;
          const v = s.values[Math.min(e.daysLeft, projection.days)] ?? 0;
          return <circle key={e.subjectId} cx={x(e.daysLeft)} cy={y(v)} r="5" className="chart__dot subj" style={{ ['--h' as string]: hueOf(subj.color) }} />;
        })}

        {/* réticule */}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={M.top + innerH} stroke="var(--ink-3)" strokeDasharray="2 3" />
            {series.map((s) => (
              <circle key={s.subjectId} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r="3" className="chart__dot subj" style={{ ['--h' as string]: hueOf(byId.get(s.subjectId)!.color) }} />
            ))}
          </g>
        )}
      </svg>

      {hover !== null && (
        <div className={`chart__tip${hover / projection.days > 0.6 ? ' chart__tip--flip' : ''}`} style={{ left: `${(x(hover) / W) * 100}%` }} role="presentation">
          <strong className="mono">{shortDate(dateAt(hover).toISOString().slice(0, 10))}</strong>
          {hoverRows.map(({ s, v }) => {
            const subj = byId.get(s.subjectId)!;
            return (
              <div key={s.subjectId} className="subj chart__tip-row" style={{ ['--h' as string]: hueOf(subj.color) }}>
                <span className="chart__swatch" aria-hidden />
                <span>{subj.short}</span>
                <span className="mono">{pct(v)}</span>
              </div>
            );
          })}
        </div>
      )}

      <figcaption className="chart__legend">
        {series.map((s) => {
          const subj = byId.get(s.subjectId)!;
          const now = s.values[0] ?? 0;
          return (
            <button
              key={s.subjectId}
              type="button"
              className={`legend subj${focus === s.subjectId ? ' legend--on' : ''}`}
              style={{ ['--h' as string]: hueOf(subj.color) }}
              onMouseEnter={() => onFocus?.(s.subjectId)}
              onMouseLeave={() => onFocus?.(null)}
              onFocus={() => onFocus?.(s.subjectId)}
              onBlur={() => onFocus?.(null)}
            >
              <span className="chart__swatch" aria-hidden />
              <span className="legend__name">{subj.short}</span>
              <span className="mono faint">{pct(now)}</span>
            </button>
          );
        })}
      </figcaption>
    </figure>
  );
}
