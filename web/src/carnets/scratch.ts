/**
 * « Gribouiller pour effacer » : reconnaître un aller-retour serré tracé par-dessus quelque chose, et dire quoi enlever.
 * Sans DOM. Deux garde-fous pour ne jamais effacer en écrivant : le tracé doit revenir plusieurs fois sur lui-même, **et**
 * recouvrir une bonne partie de ce qu'il croise (un « mmm » écrit sur un long soulignement ne l'efface pas).
 */
import { bounds, boxesTouch, distToSegment, shapeOutline, type Box } from './geometry.ts';
import type { Element } from './types.ts';

/** Nombre de demi-tours le long d'une direction ; les tremblements sous `slack` ne comptent pas. */
function reversals(values: number[], slack: number): number {
  let dir = 0, extreme = values[0]!, count = 0;
  for (const v of values) {
    if (dir >= 0 && v > extreme) extreme = v;
    else if (dir <= 0 && v < extreme) extreme = v;
    if (dir === 0) {
      if (Math.abs(v - values[0]!) > slack) {
        dir = v > values[0]! ? 1 : -1;
        extreme = v;
      }
    } else if ((dir === 1 && extreme - v > slack) || (dir === -1 && v - extreme > slack)) {
      dir = -dir;
      extreme = v;
      count++;
    }
  }
  return count;
}

/** `points` : x, y, pression à plat. */
export function isScribble(points: number[]): boolean {
  const n = points.length / 3;
  if (n < 10) return false;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, length = 0, mx = 0, my = 0;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i]!, y = points[i + 1]!;
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, x);
    y2 = Math.max(y2, y);
    mx += x / n;
    my += y / n;
    if (i) length += Math.hypot(x - points[i - 3]!, y - points[i - 2]!);
  }
  const diag = Math.hypot(x2 - x1, y2 - y1);
  if (diag < 16 || length < diag * 2.4) return false;
  // Axe principal du tracé : les allers-retours se voient le long de cet axe, ou en travers.
  let xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < points.length; i += 3) {
    const dx = points[i]! - mx, dy = points[i + 1]! - my;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const a = 0.5 * Math.atan2(2 * xy, xx - yy);
  let best = 0;
  for (const angle of [a, a + Math.PI / 2]) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const along: number[] = [];
    for (let i = 0; i < points.length; i += 3) along.push(points[i]! * c + points[i + 1]! * s);
    let lo = Infinity, hi = -Infinity;
    for (const v of along) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    best = Math.max(best, reversals(along, Math.max(5, (hi - lo) * 0.3)));
  }
  return best >= 4;
}

const side = (ax: number, ay: number, bx: number, by: number, x: number, y: number) => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));

/** Combien de fois le gribouillage coupe la ligne brisée `line` (x, y à la suite, pas `step`). */
function crossings(scrawl: number[], line: number[], step: number): number {
  let count = 0;
  for (let j = step; j < line.length && count < 2; j += step) {
    const cx = line[j - step]!, cy = line[j - step + 1]!, dx = line[j]!, dy = line[j + 1]!;
    for (let i = 3; i < scrawl.length && count < 2; i += 3) {
      const ax = scrawl[i - 3]!, ay = scrawl[i - 2]!, bx = scrawl[i]!, by = scrawl[i + 1]!;
      if (side(ax, ay, bx, by, cx, cy) !== side(ax, ay, bx, by, dx, dy) && side(cx, cy, dx, dy, ax, ay) !== side(cx, cy, dx, dy, bx, by)) count++;
    }
  }
  return count;
}

function covered(b: Box, over: Box): number {
  const w = Math.max(0, Math.min(b.x + b.w, over.x + over.w) - Math.max(b.x, over.x));
  const h = Math.max(0, Math.min(b.y + b.h, over.y + over.h) - Math.max(b.y, over.y));
  return (w * h) / Math.max(1, b.w * b.h);
}

/** Ce que le gribouillage efface (vide si ce n'en est pas un, ou s'il ne porte sur rien). Images, caches et tableaux ne s'effacent pas ainsi. */
export function scratched(points: number[], elements: Element[]): Element[] {
  if (!isScribble(points)) return [];
  const sb = bounds({ type: 'stroke', width: 16, points } as Element);
  const hits: Element[] = [];
  const inside: Element[] = [];
  for (const el of elements) {
    if (el.type === 'image' || el.type === 'tape' || el.type === 'table') continue;
    const b = bounds(el);
    if (!boxesTouch(b, sb)) continue;
    const part = covered(b, sb);
    if (el.type === 'text') {
      let within = 0;
      for (let i = 0; i < points.length; i += 3) if (points[i]! >= b.x && points[i]! <= b.x + b.w && points[i + 1]! >= b.y && points[i + 1]! <= b.y + b.h) within++;
      // La zone de texte est souvent plus large que ses mots : on juge surtout la hauteur et la part du gribouillage dedans.
      if (within > points.length / 3 / 2 && covered(b, sb) > 0.2) hits.push(el);
      continue;
    }
    const line = el.type === 'stroke' ? el.points : shapeOutline(el);
    const step = el.type === 'stroke' ? 3 : 2;
    let crossed = 0;
    if (line.length <= step) {
      // Un point (sur un i) : il suffit que le gribouillage passe dessus.
      for (let i = 3; i < points.length && !crossed; i += 3) if (distToSegment(line[0]!, line[1]!, points[i - 3]!, points[i - 2]!, points[i]!, points[i + 1]!) < el.width / 2 + 6) crossed = 2;
    } else crossed = crossings(points, line, step);
    if ((crossed >= 2 && part >= 0.4) || (crossed >= 1 && part >= 0.85)) hits.push(el);
    else if (part >= 0.97) inside.push(el);
  }
  // Ce qui est tout entier sous le gribouillage (accent, petit point) part avec le reste.
  return hits.length ? [...hits, ...inside] : [];
}
