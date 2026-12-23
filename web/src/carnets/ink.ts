/** La forme d'un trait d'encre : points lissés et rayon en chaque point selon la pression (ou la vitesse, à la souris). Sans DOM. */
import type { PenTool } from './types.ts';

export interface Dot { x: number; y: number; r: number }

/** Rayon selon la plume : le stylo bille varie peu, la plume davantage, le pinceau beaucoup. */
export function radius(tool: PenTool, width: number, pressure: number): number {
  const p = Math.max(0, Math.min(1, pressure));
  const k = tool === 'fountain' ? 0.45 + 1.1 * p : tool === 'brush' ? 0.15 + 3 * p * p + 0.3 * p : 0.85 + 0.3 * p;
  return Math.max(0.35, (width * k) / 2);
}

/** Les points intermédiaires du segment `i` → `i + 1` (courbe de Catmull-Rom), ajoutés à `out`. */
function segment(p: number[], i: number, out: number[], maxStep: number): void {
  const n = p.length / 3;
  const i0 = Math.max(0, i - 1) * 3, i1 = i * 3, i2 = (i + 1) * 3, i3 = Math.min(n - 1, i + 2) * 3;
  const steps = Math.min(16, Math.ceil(Math.hypot(p[i2]! - p[i1]!, p[i2 + 1]! - p[i1 + 1]!) / maxStep));
  for (let k = 1; k <= steps; k++) {
    const t = k / steps, t2 = t * t, t3 = t2 * t;
    const at = (c: number) =>
      0.5 * (2 * p[i1 + c]! + (-p[i0 + c]! + p[i2 + c]!) * t + (2 * p[i0 + c]! - 5 * p[i1 + c]! + 4 * p[i2 + c]! - p[i3 + c]!) * t2 + (-p[i0 + c]! + 3 * p[i1 + c]! - 3 * p[i2 + c]! + p[i3 + c]!) * t3);
    out.push(at(0), at(1), p[i1 + 2]! + (p[i2 + 2]! - p[i1 + 2]!) * t);
  }
}

/** Courbe de Catmull-Rom entre les points éloignés : un geste rapide reste rond. Renvoie x, y, pression à plat. */
export function resample(p: number[], maxStep = 3): number[] {
  if (p.length < 9) return p;
  const out: number[] = [p[0]!, p[1]!, p[2]!];
  for (let i = 0; i < p.length / 3 - 1; i++) segment(p, i, out, maxStep);
  return out;
}

/**
 * L'encre d'un trait qui s'écrit : `advance` rend seulement ce qui vient de devenir définitif (un segment l'est dès que le
 * point d'après est connu), `rest` la queue provisoire. Mis bout à bout, c'est exactement le trait enregistré : on peut donc
 * dessiner au fur et à mesure sans tout refaire à chaque mouvement du stylet.
 */
export class InkStream {
  private done = 0;
  private r = -1;
  private travelled = 0;
  private last: Dot | null = null;
  private tool: PenTool;
  private width: number;

  constructor(tool: PenTool, width: number) {
    this.tool = tool;
    this.width = width;
  }

  /** Le dernier disque définitif, pour raccorder la suite. */
  get tip(): Dot | null {
    return this.last;
  }

  private feed(flat: number[], out: Dot[]): void {
    for (let i = 0; i < flat.length; i += 3) {
      const target = radius(this.tool, this.width, flat[i + 2]!);
      // L'épaisseur suit la pression sans à-coups.
      this.r = this.r < 0 ? target : this.r + (target - this.r) * 0.35;
      const x = flat[i]!, y = flat[i + 1]!;
      if (this.last) this.travelled += Math.hypot(x - this.last.x, y - this.last.y);
      // Le pinceau s'affine à l'attaque.
      const k = this.tool === 'brush' ? Math.min(1, 0.3 + this.travelled / (this.width * 4)) : 1;
      this.last = { x, y, r: this.r * k };
      out.push(this.last);
    }
  }

  advance(points: number[]): Dot[] {
    const n = points.length / 3;
    const out: Dot[] = [];
    if (n < 3) return out;
    const flat: number[] = [];
    if (!this.done) flat.push(points[0]!, points[1]!, points[2]!);
    for (; this.done < n - 2; this.done++) segment(points, this.done, flat, 3);
    this.feed(flat, out);
    return out;
  }

  rest(points: number[]): Dot[] {
    const n = points.length / 3;
    const out: Dot[] = [];
    const copy = new InkStream(this.tool, this.width);
    copy.done = this.done;
    copy.r = this.r;
    copy.travelled = this.travelled;
    copy.last = this.last;
    if (n < 3) copy.feed(points, out);
    else {
      const flat: number[] = [];
      if (!copy.done) flat.push(points[0]!, points[1]!, points[2]!);
      for (let i = copy.done; i < n - 1; i++) segment(points, i, flat, 3);
      copy.feed(flat, out);
    }
    return out;
  }
}

export function dots(points: number[], tool: PenTool, width: number): Dot[] {
  const stream = new InkStream(tool, width);
  const out = [...stream.advance(points), ...stream.rest(points)];
  if (tool === 'brush') {
    // …et s'effile à la levée.
    let back = 0;
    for (let i = out.length - 1; i >= 0; i--) {
      const k = 0.35 + back / (width * 4);
      if (k >= 1) break;
      const d = out[i]!;
      out[i] = { ...d, r: d.r * k };
      if (i) back += Math.hypot(d.x - out[i - 1]!.x, d.y - out[i - 1]!.y);
    }
  }
  return out;
}

/**
 * La pression à enregistrer. Le stylet la donne ; la souris et le doigt non : on la déduit de la vitesse (un trait rapide
 * s'affine, comme à la plume).
 */
export function pressureFor(pointerType: string, pressure: number, speed: number, previous: number): number {
  // À l'Apple Pencil, écrire normalement ne donne que 0,1 à 0,4 : sans redresser la courbe, l'encre reste filiforme.
  if (pointerType === 'pen' && pressure > 0) return Math.round(Math.min(1, pressure ** 0.65 * 1.1) * 100) / 100;
  const target = Math.max(0.2, Math.min(0.75, 0.75 - speed * 0.18));
  return Math.round((previous + (target - previous) * 0.3) * 100) / 100;
}
