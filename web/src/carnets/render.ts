/** Le dessin d'une page sur un canvas : papier, fond PDF, traits, formes, texte, images, caches. */
import { bounds } from './geometry';
import { dots, type Dot } from './ink';
import type { Media } from './media';
import { drawPaper } from './papers';
import { isDarkPaper, resolveColor, type Element, type Page, type ShapeElement, type StrokeElement, type TableElement, type TextElement } from './types';

export const TEXT_FONT = "'Source Sans 3 Variable', system-ui, sans-serif";
export const textFont = (size: number, bold?: boolean): string => `${bold ? '700 ' : '400 '}${size}px ${TEXT_FONT}`;
export const LINE_HEIGHT = 1.35;

const paths = new WeakMap<StrokeElement, Path2D>();

/** Le contour d'un trait : des disques reliés par des quadrilatères, tous tournés dans le même sens, remplis d'un seul geste. */
export function inkPath(el: StrokeElement): Path2D {
  const cached = paths.get(el);
  if (cached) return cached;
  const path = new Path2D();
  traceDots(path, dots(el.points, el.tool, el.width));
  paths.set(el, path);
  return path;
}

/** Ajoute à `path` des disques reliés entre eux ; `from` : le disque déjà dessiné auquel se raccorder. */
export function traceDots(path: Path2D, d: Dot[], from?: Dot | null): void {
  const list = from ? [from, ...d] : d;
  for (let i = 0; i < list.length; i++) {
    const a = list[i]!;
    path.moveTo(a.x + a.r, a.y);
    path.arc(a.x, a.y, a.r, 0, Math.PI * 2);
    const b = list[i + 1];
    if (!b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.01) continue;
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    path.moveTo(a.x - nx * a.r, a.y - ny * a.r);
    path.lineTo(b.x - nx * b.r, b.y - ny * b.r);
    path.lineTo(b.x + nx * b.r, b.y + ny * b.r);
    path.lineTo(a.x + nx * a.r, a.y + ny * a.r);
    path.closePath();
  }
}

export function drawStroke(ctx: CanvasRenderingContext2D, el: StrokeElement, page: Pick<Page, 'paperColor'>): void {
  const color = resolveColor(el.color, page.paperColor);
  if (el.tool === 'highlighter') {
    ctx.save();
    // Sur papier clair, le surligneur teinte sans masquer l'encre ; sur papier sombre, il l'éclaircit.
    ctx.globalCompositeOperation = isDarkPaper(page.paperColor) ? 'screen' : 'multiply';
    ctx.globalAlpha = isDarkPaper(page.paperColor) ? 0.32 : 0.5;
    ctx.strokeStyle = color;
    ctx.lineWidth = el.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const p = el.points;
    ctx.moveTo(p[0]!, p[1]!);
    if (p.length === 3) ctx.lineTo(p[0]! + 0.1, p[1]!);
    for (let i = 3; i < p.length - 3; i += 3) ctx.quadraticCurveTo(p[i]!, p[i + 1]!, (p[i]! + p[i + 3]!) / 2, (p[i + 1]! + p[i + 4]!) / 2);
    if (p.length > 3) ctx.lineTo(p[p.length - 3]!, p[p.length - 2]!);
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.fillStyle = color;
  ctx.fill(inkPath(el));
}

export function drawShape(ctx: CanvasRenderingContext2D, el: ShapeElement, page: Pick<Page, 'paperColor'>): void {
  const color = resolveColor(el.color, page.paperColor);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = el.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const { x1, y1, x2, y2 } = el;
  if (el.shape === 'rect') ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  else if (el.shape === 'ellipse') ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
  else if (el.shape === 'triangle') {
    const p = el.pts ?? [(x1 + x2) / 2, y1, x2, y2, x1, y2];
    ctx.moveTo(p[0]!, p[1]!);
    ctx.lineTo(p[2]!, p[3]!);
    ctx.lineTo(p[4]!, p[5]!);
    ctx.closePath();
  } else {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  if (el.fill && el.shape !== 'line' && el.shape !== 'arrow') {
    ctx.globalAlpha = 0.18;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.stroke();
  if (el.shape === 'arrow') {
    const a = Math.atan2(y2 - y1, x2 - x1);
    const len = Math.min(Math.hypot(x2 - x1, y2 - y1) * 0.45, 10 + el.width * 3);
    ctx.beginPath();
    ctx.moveTo(x2 - len * Math.cos(a - 0.45), y2 - len * Math.sin(a - 0.45));
    ctx.lineTo(x2, y2);
    ctx.lineTo(x2 - len * Math.cos(a + 0.45), y2 - len * Math.sin(a + 0.45));
    ctx.stroke();
  }
  ctx.restore();
}

/** Coupe le texte à la largeur de sa zone (les retours à la ligne saisis sont gardés). */
export function wrapText(ctx: CanvasRenderingContext2D, el: Pick<TextElement, 'text' | 'w' | 'size' | 'bold'>): string[] {
  ctx.font = textFont(el.size, el.bold);
  const lines: string[] = [];
  for (const para of el.text.split('\n')) {
    let line = '';
    for (const word of para.split(/(?<=\s)/)) {
      if (ctx.measureText(line + word).width <= el.w || !line.trim()) line += word;
      else {
        lines.push(line);
        line = word;
      }
      // Un mot plus large que la zone : on le coupe.
      while (line.length > 1 && ctx.measureText(line.trimEnd()).width > el.w) {
        let n = line.length - 1;
        while (n > 1 && ctx.measureText(line.slice(0, n)).width > el.w) n--;
        lines.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Taille du texte des cases : elle suit la hauteur des lignes. */
export const cellSize = (el: TableElement): number => Math.max(12, Math.min(28, (el.h / el.rows) * 0.42));

export function drawTable(ctx: CanvasRenderingContext2D, el: TableElement, page: Pick<Page, 'paperColor'>): void {
  const color = resolveColor(el.color, page.paperColor);
  const cw = el.w / el.cols, rh = el.h / el.rows;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  if (el.header) {
    ctx.globalAlpha = 0.1;
    ctx.fillRect(el.x, el.y, el.w, rh);
    ctx.globalAlpha = 1;
  }
  ctx.lineWidth = 1.4;
  ctx.globalAlpha = 0.7;
  ctx.beginPath();
  for (let r = 1; r < el.rows; r++) {
    ctx.moveTo(el.x, el.y + r * rh);
    ctx.lineTo(el.x + el.w, el.y + r * rh);
  }
  for (let c = 1; c < el.cols; c++) {
    ctx.moveTo(el.x + c * cw, el.y);
    ctx.lineTo(el.x + c * cw, el.y + el.h);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(el.x, el.y, el.w, el.h, 6);
  ctx.stroke();
  const size = cellSize(el);
  ctx.textBaseline = 'middle';
  el.cells?.forEach((value, i) => {
    if (!value) return;
    const r = Math.floor(i / el.cols), c = i % el.cols;
    if (r >= el.rows) return;
    const lines = wrapText(ctx, { text: value, w: cw - 16, size, bold: el.header && r === 0 });
    ctx.save();
    ctx.beginPath();
    ctx.rect(el.x + c * cw, el.y + r * rh, cw, rh);
    ctx.clip();
    lines.forEach((line, k) => ctx.fillText(line, el.x + c * cw + 8, el.y + r * rh + rh / 2 + (k - (lines.length - 1) / 2) * size * 1.2));
    ctx.restore();
  });
  ctx.restore();
}

export function drawElement(ctx: CanvasRenderingContext2D, el: Element, page: Page, media: Media, revealed?: Set<string>): void {
  switch (el.type) {
    case 'stroke':
      drawStroke(ctx, el, page);
      break;
    case 'shape':
      drawShape(ctx, el, page);
      break;
    case 'text': {
      ctx.save();
      const lines = wrapText(ctx, el);
      ctx.fillStyle = resolveColor(el.color, page.paperColor);
      ctx.textBaseline = 'top';
      lines.forEach((l, i) => ctx.fillText(l, el.x, el.y + i * el.size * LINE_HEIGHT + el.size * 0.17));
      ctx.restore();
      break;
    }
    case 'table':
      drawTable(ctx, el, page);
      break;
    case 'image': {
      const bitmap = media.image(el.asset);
      if (bitmap) ctx.drawImage(bitmap, el.x, el.y, el.w, el.h);
      else {
        ctx.save();
        ctx.fillStyle = 'rgba(128,128,128,0.18)';
        ctx.fillRect(el.x, el.y, el.w, el.h);
        ctx.restore();
      }
      break;
    }
    case 'tape': {
      ctx.save();
      const open = revealed?.has(el.id);
      ctx.beginPath();
      ctx.roundRect(el.x, el.y, el.w, el.h, Math.min(6, el.h / 4));
      ctx.globalAlpha = open ? 0.16 : 1;
      ctx.fillStyle = el.color;
      ctx.fill();
      if (!open) {
        // Rayures : on voit que c'est un cache, pas un aplat.
        ctx.clip();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 5;
        for (let x = el.x - el.h; x < el.x + el.w; x += 18) {
          ctx.beginPath();
          ctx.moveTo(x, el.y + el.h);
          ctx.lineTo(x + el.h, el.y);
          ctx.stroke();
        }
      } else {
        ctx.globalAlpha = 0.9;
        ctx.setLineDash([8, 6]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = el.color;
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
  }
}

export interface RenderOptions {
  revealed?: Set<string>;
  /** Élément à ne pas dessiner (texte en cours de saisie). */
  hidden?: Set<string>;
  /** Résolution voulue pour le fond PDF, en pixels par unité. */
  scale: number;
  /** Zone visible (unités de page) : ce qui est dehors n'est pas dessiné. */
  clip?: { x: number; y: number; w: number; h: number };
}

/** Dessine la page dans le repère courant (origine = coin haut gauche, unités de page). */
export function renderPage(ctx: CanvasRenderingContext2D, page: Page, elements: Element[], media: Media, opts: RenderOptions): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, page.w, page.h);
  ctx.clip();
  drawPaper(ctx, page);
  if (page.pdf) {
    const bg = media.pdfPage(page.pdf.asset, page.pdf.page, page.w * opts.scale);
    if (bg) ctx.drawImage(bg, 0, 0, page.w, page.h);
  }
  const c = opts.clip;
  const visible = (e: Element) => {
    if (opts.hidden?.has(e.id)) return false;
    if (!c) return true;
    const b = bounds(e);
    return b.x <= c.x + c.w && c.x <= b.x + b.w && b.y <= c.y + c.h && c.y <= b.y + b.h;
  };
  // Les caches passent au-dessus de tout : ils cachent aussi ce qu'on a écrit après les avoir posés.
  for (const e of elements) if (e.type !== 'tape' && visible(e)) drawElement(ctx, e, page, media);
  for (const e of elements) if (e.type === 'tape' && visible(e)) drawElement(ctx, e, page, media, opts.revealed);
  ctx.restore();
}

/** Une page entière sur un canvas neuf (miniatures, export). */
export async function pageToCanvas(page: Page, elements: Element[], media: Media, scale: number, revealed?: Set<string>): Promise<HTMLCanvasElement> {
  await media.ready(page, elements, page.w * scale);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(page.w * scale);
  canvas.height = Math.round(page.h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(canvas.width / page.w, canvas.height / page.h);
  renderPage(ctx, page, elements, media, { scale, revealed });
  return canvas;
}
