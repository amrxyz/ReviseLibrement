/** Géométrie des pages : boîtes, proximité (gomme), sélection au lasso, transformation, découpe d'un trait. Sans DOM : testé sous Node. */
import type { Element, ShapeElement, StrokeElement } from './types.ts';

export interface Box { x: number; y: number; w: number; h: number }

export const boxFromCorners = (x1: number, y1: number, x2: number, y2: number): Box => ({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
export const boxContains = (b: Box, x: number, y: number, pad = 0): boolean => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;
export const boxesTouch = (a: Box, b: Box): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

export function unionBoxes(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const b of boxes) {
    x1 = Math.min(x1, b.x);
    y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w);
    y2 = Math.max(y2, b.y + b.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Les segments qui dessinent le contour d'une forme. */
export function shapeOutline(s: Pick<ShapeElement, 'shape' | 'x1' | 'y1' | 'x2' | 'y2' | 'pts'>): number[] {
  const { x1, y1, x2, y2 } = s;
  switch (s.shape) {
    case 'line':
    case 'arrow':
      return [x1, y1, x2, y2];
    case 'rect':
      return [x1, y1, x2, y1, x2, y2, x1, y2, x1, y1];
    case 'triangle': {
      const p = s.pts ?? [(x1 + x2) / 2, y1, x2, y2, x1, y2];
      return [...p, p[0]!, p[1]!];
    }
    case 'ellipse': {
      const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2;
      const out: number[] = [];
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
      }
      return out;
    }
  }
}

export function bounds(el: Element): Box {
  if (el.type === 'stroke') {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i < el.points.length; i += 3) {
      const x = el.points[i]!, y = el.points[i + 1]!;
      if (x < x1) x1 = x;
      if (x > x2) x2 = x;
      if (y < y1) y1 = y;
      if (y > y2) y2 = y;
    }
    const r = el.width;
    return { x: x1 - r / 2, y: y1 - r / 2, w: x2 - x1 + r, h: y2 - y1 + r };
  }
  if (el.type === 'shape') {
    const o = shapeOutline(el);
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i < o.length; i += 2) {
      x1 = Math.min(x1, o[i]!);
      x2 = Math.max(x2, o[i]!);
      y1 = Math.min(y1, o[i + 1]!);
      y2 = Math.max(y2, o[i + 1]!);
    }
    const r = el.width;
    return { x: x1 - r / 2, y: y1 - r / 2, w: x2 - x1 + r, h: y2 - y1 + r };
  }
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}

/** L'élément est-il sous le point (x, y), à `r` près ? */
export function hitElement(el: Element, x: number, y: number, r: number): boolean {
  if (!boxContains(bounds(el), x, y, r)) return false;
  if (el.type === 'stroke') {
    const p = el.points;
    const reach = r + el.width / 2;
    if (p.length === 3) return Math.hypot(x - p[0]!, y - p[1]!) <= reach;
    for (let i = 3; i < p.length; i += 3) if (distToSegment(x, y, p[i - 3]!, p[i - 2]!, p[i]!, p[i + 1]!) <= reach) return true;
    return false;
  }
  if (el.type === 'shape') {
    const o = shapeOutline(el);
    if (el.fill && boxContains(boxFromCorners(el.x1, el.y1, el.x2, el.y2), x, y)) return true;
    for (let i = 2; i < o.length; i += 2) if (distToSegment(x, y, o[i - 2]!, o[i - 1]!, o[i]!, o[i + 1]!) <= r + el.width / 2) return true;
    return false;
  }
  return true;
}

export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i]!, yi = poly[i + 1]!, xj = poly[j]!, yj = poly[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Au lasso, on prend ce qui est en majorité à l'intérieur de la boucle. */
export function inLasso(el: Element, poly: number[]): boolean {
  let pts: number[];
  if (el.type === 'stroke') {
    pts = [];
    for (let i = 0; i < el.points.length; i += 3) pts.push(el.points[i]!, el.points[i + 1]!);
  } else if (el.type === 'shape') {
    const o = shapeOutline(el);
    pts = [];
    for (let i = 2; i < o.length; i += 2) for (let k = 0; k < 4; k++) pts.push(o[i - 2]! + ((o[i]! - o[i - 2]!) * k) / 4, o[i - 1]! + ((o[i + 1]! - o[i - 1]!) * k) / 4);
  } else {
    const b = bounds(el);
    pts = [];
    for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.1, 0.5, 0.9]) pts.push(b.x + b.w * fx, b.y + b.h * fy);
  }
  let n = 0;
  for (let i = 0; i < pts.length; i += 2) if (pointInPolygon(pts[i]!, pts[i + 1]!, poly)) n++;
  return n * 2 > pts.length / 2;
}

export interface Transform { ox: number; oy: number; sx: number; sy: number; dx: number; dy: number }

/** Agrandit autour de (ox, oy) puis déplace. L'épaisseur des traits suit l'échelle moyenne. */
export function transformElement<T extends Element>(el: T, t: Transform): T {
  const X = (x: number) => round(t.ox + (x - t.ox) * t.sx + t.dx);
  const Y = (y: number) => round(t.oy + (y - t.oy) * t.sy + t.dy);
  const k = Math.sqrt(Math.abs(t.sx * t.sy));
  const e: Element = el;
  if (e.type === 'stroke') {
    const points = e.points.slice();
    for (let i = 0; i < points.length; i += 3) {
      points[i] = X(points[i]!);
      points[i + 1] = Y(points[i + 1]!);
    }
    return { ...el, points, width: round(e.width * k) };
  }
  if (e.type === 'shape') {
    const pts = e.pts?.map((v, i) => (i % 2 ? Y(v) : X(v)));
    return { ...el, x1: X(e.x1), y1: Y(e.y1), x2: X(e.x2), y2: Y(e.y2), width: round(e.width * k), ...(pts ? { pts } : {}) };
  }
  if (e.type === 'text') return { ...el, x: X(e.x), y: Y(e.y), w: round(e.w * t.sx), h: round(e.h * t.sy), size: round(e.size * t.sy) };
  return { ...el, x: X(e.x), y: Y(e.y), w: round(e.w * t.sx), h: round(e.h * t.sy) };
}

export const round = (v: number): number => Math.round(v * 100) / 100;

/**
 * La gomme « précise » : enlève la partie du trait qui passe sous le disque et renvoie les morceaux restants
 * (null si le trait n'est pas touché).
 */
export function splitStroke(el: StrokeElement, cx: number, cy: number, r: number): number[][] | null {
  const reach = r + el.width / 2;
  if (!hitElement(el, cx, cy, r)) return null;
  const p = el.points;
  // Densifie autour de la gomme : un trait rapide a des points très espacés, et la découpe doit tomber au bon endroit.
  const step = Math.max(1, r / 3);
  const dense: number[] = [p[0]!, p[1]!, p[2]!];
  for (let i = 3; i < p.length; i += 3) {
    const ax = p[i - 3]!, ay = p[i - 2]!, bx = p[i]!, by = p[i + 1]!;
    if (distToSegment(cx, cy, ax, ay, bx, by) <= reach) {
      const n = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
      for (let k = 1; k < n; k++) dense.push(round(ax + ((bx - ax) * k) / n), round(ay + ((by - ay) * k) / n), round(p[i - 1]! + ((p[i + 2]! - p[i - 1]!) * k) / n));
    }
    dense.push(bx, by, p[i + 2]!);
  }
  const parts: number[][] = [];
  let cur: number[] = [];
  for (let i = 0; i < dense.length; i += 3) {
    if (Math.hypot(dense[i]! - cx, dense[i + 1]! - cy) <= reach) {
      if (cur.length >= 6) parts.push(cur);
      cur = [];
    } else cur.push(dense[i]!, dense[i + 1]!, dense[i + 2]!);
  }
  if (cur.length >= 6) parts.push(cur);
  return parts;
}
