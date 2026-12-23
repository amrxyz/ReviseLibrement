/** « Dessine et maintiens » : reconnaît une ligne, un rectangle, une ellipse ou un triangle tracés à main levée. */
import { distToSegment } from './geometry.ts';
import type { ShapeKind } from './types.ts';

export interface Recognized { shape: ShapeKind; x1: number; y1: number; x2: number; y2: number; pts?: number[] }

/** Simplification de Ramer-Douglas-Peucker sur des couples (x, y). */
function simplify(p: number[], eps: number): number[] {
  const n = p.length / 2;
  if (n < 3) return p;
  let best = 0, at = 0;
  for (let i = 1; i < n - 1; i++) {
    const d = distToSegment(p[i * 2]!, p[i * 2 + 1]!, p[0]!, p[1]!, p[(n - 1) * 2]!, p[(n - 1) * 2 + 1]!);
    if (d > best) {
      best = d;
      at = i;
    }
  }
  if (best <= eps) return [p[0]!, p[1]!, p[(n - 1) * 2]!, p[(n - 1) * 2 + 1]!];
  return [...simplify(p.slice(0, at * 2 + 2), eps), ...simplify(p.slice(at * 2), eps).slice(2)];
}

/** Écart moyen des points à un polygone fermé. */
function polygonError(p: number[], poly: number[]): number {
  let sum = 0;
  for (let i = 0; i < p.length; i += 2) {
    let d = Infinity;
    for (let k = 0; k < poly.length; k += 2) d = Math.min(d, distToSegment(p[i]!, p[i + 1]!, poly[k]!, poly[k + 1]!, poly[(k + 2) % poly.length]!, poly[(k + 3) % poly.length]!));
    sum += d;
  }
  return sum / (p.length / 2);
}

/** `points` : x, y, pression à plat (comme un trait). */
export function recognize(points: number[]): Recognized | null {
  const p: number[] = [];
  for (let i = 0; i < points.length; i += 3) p.push(points[i]!, points[i + 1]!);
  const n = p.length / 2;
  if (n < 4) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, length = 0;
  for (let i = 0; i < p.length; i += 2) {
    x1 = Math.min(x1, p[i]!);
    x2 = Math.max(x2, p[i]!);
    y1 = Math.min(y1, p[i + 1]!);
    y2 = Math.max(y2, p[i + 1]!);
    if (i) length += Math.hypot(p[i]! - p[i - 2]!, p[i + 1]! - p[i - 1]!);
  }
  const diag = Math.hypot(x2 - x1, y2 - y1);
  if (diag < 20) return null;
  const sx = p[0]!, sy = p[1]!, ex = p[p.length - 2]!, ey = p[p.length - 1]!;
  const chord = Math.hypot(ex - sx, ey - sy);

  let off = 0;
  for (let i = 0; i < p.length; i += 2) off = Math.max(off, distToSegment(p[i]!, p[i + 1]!, sx, sy, ex, ey));
  if (chord > length * 0.9 && off < chord * 0.07) {
    // Presque horizontale ou verticale : on la redresse tout à fait.
    const flat = Math.abs(ey - sy) < Math.abs(ex - sx) * 0.07;
    const upright = Math.abs(ex - sx) < Math.abs(ey - sy) * 0.07;
    return { shape: 'line', x1: sx, y1: sy, x2: upright ? sx : ex, y2: flat ? sy : ey };
  }

  if (chord > diag * 0.3) return null; // ni droit ni fermé : on garde le trait

  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = Math.max(1, (x2 - x1) / 2), ry = Math.max(1, (y2 - y1) / 2);
  let ellipse = 0;
  for (let i = 0; i < p.length; i += 2) ellipse += Math.abs(Math.hypot((p[i]! - cx) / rx, (p[i + 1]! - cy) / ry) - 1) * Math.min(rx, ry);
  ellipse /= n;
  const rect = polygonError(p, [x1, y1, x2, y1, x2, y2, x1, y2]);

  // Triangle : après simplification, trois sommets distincts (le premier point peut tomber au milieu d'un côté).
  let corners = simplify([...p, sx, sy], diag * 0.08).slice(0, -2);
  if (corners.length === 8) {
    const k = corners.length;
    if (distToSegment(corners[0]!, corners[1]!, corners[k - 2]!, corners[k - 1]!, corners[2]!, corners[3]!) < diag * 0.08) corners = corners.slice(2);
  }
  const triangle = corners.length === 6 ? polygonError(p, corners) : Infinity;

  const best = Math.min(ellipse, rect, triangle);
  if (best > diag * 0.05) return null;
  if (best === triangle) return { shape: 'triangle', x1, y1, x2, y2, pts: corners };
  return { shape: best === rect ? 'rect' : 'ellipse', x1, y1, x2, y2 };
}
