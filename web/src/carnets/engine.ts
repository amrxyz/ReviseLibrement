/**
 * Le moteur de l'éditeur : un carnet, ses pages les unes sous les autres, une caméra, et ce que font le stylet, les doigts et la
 * souris. Volontairement hors de React : rien ne se re-rend pendant qu'on écrit.
 *
 * Deux canvas superposés : celui du dessous montre les pages (chaque page visible est gardée en image tant qu'elle ne change
 * pas), celui du dessus ce qui est en cours (trait, lasso, sélection, gomme, pointeur laser).
 */
import { boxFromCorners, boxesTouch, bounds, hitElement, inLasso, round, splitStroke, transformElement, unionBoxes, type Box, type Transform } from './geometry';
import { newId } from './ids';
import { InkStream, pressureFor } from './ink';
import type { Media } from './media';
import { cellSize, drawElement, drawShape, drawStroke, LINE_HEIGHT, renderPage, textFont, traceDots, wrapText } from './render';
import { scratched } from './scratch';
import { recognize } from './shapes';
import { byOrder, byZ, type Applied, type CarnetStore, type Change, type StoreEvent } from './store';
import { PAPER_COLORS, resolveColor, type Element, type Page, type PaperColor, type PaperKind, type ShapeElement, type ShapeKind, type StrokeElement, type TableElement, type TapeElement, type TextElement } from './types';

export type Tool = 'pen' | 'highlighter' | 'eraser' | 'lasso' | 'shape' | 'table' | 'text' | 'tape' | 'laser' | 'hand';

export interface Settings {
  tool: Tool;
  pen: { style: 'ball' | 'fountain' | 'brush'; color: string; width: number };
  highlighter: { color: string; width: number; straight: boolean };
  eraser: { mode: 'stroke' | 'precise'; size: number; highlighterOnly: boolean };
  shape: { kind: ShapeKind; color: string; width: number; fill: boolean };
  text: { size: number; color: string; bold: boolean };
  tape: { color: string };
  table: { rows: number; cols: number; header: boolean; color: string };
  /** « auto » : le doigt dessine tant qu'aucun stylet n'a servi. */
  finger: 'auto' | 'draw' | 'pan';
  holdShape: boolean;
  /** Gribouiller par-dessus un trait ou un texte l'efface. */
  scribble: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  tool: 'pen',
  pen: { style: 'fountain', color: 'ink', width: 3 },
  highlighter: { color: '#fde047', width: 22, straight: false },
  eraser: { mode: 'stroke', size: 12, highlighterOnly: false },
  shape: { kind: 'rect', color: 'ink', width: 3, fill: false },
  text: { size: 26, color: 'ink', bold: false },
  tape: { color: '#f59e0b' },
  table: { rows: 3, cols: 3, header: true, color: 'ink' },
  finger: 'auto',
  holdShape: true,
  scribble: true
};

export interface EngineState {
  ready: boolean;
  pages: Page[];
  pageIndex: number;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  /** Rectangle de la sélection à l'écran (pixels CSS), pour le menu qui la suit. */
  selection: { x: number; y: number; w: number; h: number; count: number; recolorable: boolean; text: boolean; table: boolean } | null;
  /** Change quand le contenu d'une page change : les miniatures se refont. */
  versions: Record<string, number>;
  penSeen: boolean;
  missing: boolean;
  error: string | null;
}

/** Le presse-papiers des carnets vit tant que l'application est ouverte : on peut coller d'un carnet à l'autre. */
let clipboard: Element[] = [];
export const hasClipboard = (): boolean => clipboard.length > 0;

const GAP = 28;
const ADD_H = 110;
const MAX_PAGE_PIXELS = 4_500_000;
const HOLD_MS = 550;
/** Glissé au-delà de la dernière page : une nouvelle page quand le décalage affiché atteint ce nombre de pixels. */
const PULL_ADD = 112;
const PULL_RESIST = 0.55;
const MAX_ZOOM = 6;

interface Pointer { id: number; type: string; sx: number; sy: number; x0: number; y0: number; t0: number; moved: number; size: number }
interface Cache { canvas: HTMLCanvasElement; scale: number; valid: boolean }
interface Camera { x: number; y: number; z: number }

type Gesture =
  | { kind: 'draw'; id: number; page: number; stroke: StrokeElement; lastT: number; hold: { x: number; y: number } | null; snapped: ShapeElement | null; ink: InkStream | null; tail: number[] }
  | { kind: 'erase'; id: number; page: number; before: Map<string, Element>; after: Map<string, Element | null> }
  | { kind: 'lasso'; id: number; page: number; path: number[] }
  | { kind: 'move'; id: number; x: number; y: number; t: Transform }
  | { kind: 'resize'; id: number; t: Transform; hx: number; hy: number }
  | { kind: 'shape'; id: number; page: number; shape: ShapeElement }
  | { kind: 'tape'; id: number; page: number; x0: number; y0: number; tape: TapeElement }
  | { kind: 'table'; id: number; page: number; x0: number; y0: number; table: TableElement }
  | { kind: 'pan'; id: number; vx: number; vy: number; t: number; settle?: boolean; armed: boolean }
  | { kind: 'pinch'; a: number; b: number; dist: number; start: number; cx: number; cy: number; zooming: boolean; armed: boolean }
  | { kind: 'laser'; id: number }
  | { kind: 'tap'; id: number; page: number; x: number; y: number };

const PEN_KEY = 'rv-carnet-pen';
function readPenSeen(): boolean {
  try {
    return localStorage.getItem(PEN_KEY) === '1';
  } catch {
    return false;
  }
}

export class Engine {
  private host: HTMLElement;
  private store: CarnetStore;
  private media: Media;
  private notebookId: string;
  private onState: (s: EngineState) => void;
  settings: Settings = DEFAULT_SETTINGS;

  private base: HTMLCanvasElement;
  /** L'encre du trait en cours, ajoutée au fur et à mesure (jamais redessinée pendant qu'on écrit). */
  private live: HTMLCanvasElement;
  private over: HTMLCanvasElement;
  private width = 1;
  private height = 1;
  private dpr = 1;
  /** Place laissée en haut et en bas pour les barres d'outils posées sur la page. */
  private inset = { top: 12, bottom: 12 };
  private cam: Camera = { x: -500, y: -20, z: 1 };

  private pages: Page[] = [];
  private tops: number[] = [];
  private elements = new Map<string, Element[]>();
  private loading = new Set<string>();
  private caches = new Map<string, Cache>();
  private versions: Record<string, number> = {};
  private revealed = new Set<string>();

  private pointers = new Map<number, Pointer>();
  private gesture: Gesture | null = null;
  private penDown: number | null = null;
  private lastPen = 0;
  /** Un stylet a déjà servi sur cet appareil : le doigt fait défiler, et une paume ne dessine pas, dès l'ouverture. */
  private penSeen = readPenSeen();
  private fingers = { max: 0, t0: 0, moved: 0 };
  private space = false;
  private hover: { x: number; y: number } | null = null;
  private laser: { x: number; y: number; t: number; start?: boolean }[] = [];

  private selection: { page: string; ids: Set<string> } | null = null;
  private editing: { el: TextElement; area: HTMLTextAreaElement; isNew: boolean; cell?: { table: TableElement; index: number } } | null = null;

  private undoStack: Applied[][] = [];
  private redoStack: Applied[][] = [];
  private chain: Promise<unknown> = Promise.resolve();

  private moving = false;
  private settleTimer = 0;
  private holdTimer = 0;
  private frame = 0;
  private overFrame = 0;
  private stateFrame = 0;
  private fling = 0;
  /** Décalage au-delà de la dernière page : brut (course du doigt) et affiché (avec résistance), en pixels d'écran. */
  private rawPull = 0;
  private pull = 0;
  private rect: { left: number; top: number } = { left: 0, top: 0 };
  private hoverPen = false;
  private lastTap: { t: number; x: number; y: number } | null = null;
  private sent: EngineState | null = null;
  private ready = false;
  private missing = false;
  private error: string | null = null;
  private destroyed = false;
  private cleanup: (() => void)[] = [];
  private desk = '#e9ecf3';
  private accent = '#4f46e5';

  constructor(host: HTMLElement, store: CarnetStore, media: Media, notebookId: string, onState: (s: EngineState) => void) {
    this.host = host;
    this.store = store;
    this.media = media;
    this.notebookId = notebookId;
    this.onState = onState;
    this.base = document.createElement('canvas');
    this.live = document.createElement('canvas');
    this.over = document.createElement('canvas');
    this.base.className = 'nb-canvas';
    this.live.className = 'nb-canvas nb-canvas--over';
    this.over.className = 'nb-canvas nb-canvas--over';
    host.append(this.base, this.live, this.over);
    this.media.onReady = () => {
      for (const c of this.caches.values()) c.valid = false;
      this.bumpPdf();
      this.requestDraw();
    };
    this.bind();
    void this.load();
  }

  /* ───────── chargement et mise en page ───────── */

  private async load(): Promise<void> {
    const nb = await this.store.notebook(this.notebookId);
    this.pages = nb ? await this.store.pages(this.notebookId) : [];
    this.missing = !nb;
    if (this.destroyed) return;
    this.layout();
    this.resize();
    this.fitWidth();
    const last = this.savedPosition();
    if (last && last < this.pages.length) this.goToPage(last);
    this.ready = true;
    this.emit();
    this.requestDraw();
  }

  private savedPosition(): number {
    try {
      return Number(localStorage.getItem(`rv-carnet-page:${this.notebookId}`) ?? 0);
    } catch {
      return 0;
    }
  }

  private layout(): void {
    this.tops = [];
    let y = 0;
    for (const p of this.pages) {
      this.tops.push(y);
      y += p.h + GAP;
    }
  }

  private get maxWidth(): number {
    return this.pages.reduce((m, p) => Math.max(m, p.w), 1000);
  }
  private get totalHeight(): number {
    const n = this.pages.length;
    return n ? this.tops[n - 1]! + this.pages[n - 1]!.h + ADD_H : 0;
  }

  private visiblePages(margin = 0): number[] {
    const top = this.cam.y - margin / this.cam.z;
    const bottom = this.cam.y + (this.height + margin) / this.cam.z;
    const out: number[] = [];
    this.pages.forEach((p, i) => {
      if (this.tops[i]! + p.h >= top && this.tops[i]! <= bottom) out.push(i);
    });
    return out;
  }

  private ensureElements(pageId: string): Element[] | null {
    const hit = this.elements.get(pageId);
    if (hit) return hit;
    if (!this.loading.has(pageId)) {
      this.loading.add(pageId);
      void this.store.elements(pageId).then((list) => {
        this.loading.delete(pageId);
        if (this.destroyed) return;
        this.elements.set(pageId, list);
        this.invalidate(pageId);
      });
    }
    return null;
  }

  private invalidate(pageId: string): void {
    const c = this.caches.get(pageId);
    if (c) c.valid = false;
    this.versions = { ...this.versions, [pageId]: (this.versions[pageId] ?? 0) + 1 };
    this.requestDraw();
    this.emit();
  }

  private pdfVersionTimer = 0;
  private bumpPdf(): void {
    clearTimeout(this.pdfVersionTimer);
    this.pdfVersionTimer = window.setTimeout(() => this.emit(), 200);
  }

  /** Un autre appareil (ou un autre onglet) a changé quelque chose. */
  private onStore = async (e: StoreEvent): Promise<void> => {
    if (e.source === 'local') return;
    if (e.notebooks.has(this.notebookId) || e.source === 'tab') {
      const nb = await this.store.notebook(this.notebookId);
      this.missing = !nb || !!nb.trashedAt;
      await this.readPages(!!nb);
    }
    const changed = e.source === 'tab' ? [...this.elements.keys()] : [...e.pages].filter((id) => this.elements.has(id));
    for (const id of changed) {
      this.elements.set(id, await this.store.elements(id));
      this.invalidate(id);
    }
    for (const id of e.pages) this.invalidate(id);
    if (this.selection) {
      const alive = new Set((this.elements.get(this.selection.page) ?? []).map((x) => x.id));
      this.selection.ids = new Set([...this.selection.ids].filter((id) => alive.has(id)));
      if (!this.selection.ids.size) this.selection = null;
    }
    this.requestDraw();
    this.emit();
  };

  /** Relit la liste des pages en gardant sous les yeux celle qu'on regardait. */
  private async readPages(exists = true): Promise<void> {
    const current = this.pages[this.currentPage()]?.id;
    const offset = current ? this.cam.y - this.tops[this.currentPage()]! : 0;
    this.pages = exists ? await this.store.pages(this.notebookId) : [];
    this.layout();
    const at = this.pages.findIndex((p) => p.id === current);
    if (at >= 0) this.cam.y = this.tops[at]! + offset;
    this.clamp();
  }

  /** Des pages écrites sans passer par le moteur (un PDF inséré) : on les relit et on montre la première nouvelle. */
  async showNewPages(): Promise<void> {
    const known = new Set(this.pages.map((p) => p.id));
    await this.readPages();
    if (this.destroyed) return;
    const first = this.pages.findIndex((p) => !known.has(p.id));
    if (first >= 0) this.goToPage(first);
    this.requestDraw();
    this.emit();
  }

  /* ───────── caméra ───────── */

  private fitZoom(): number {
    const pad = this.width < 700 ? 8 : 48;
    const fit = (this.width - pad * 2) / this.maxWidth;
    return this.width < 900 ? fit : Math.min(fit, 1.25);
  }

  /** La page entière à l'écran. */
  private pageZoom(): number {
    const page = this.pages[this.currentPage()];
    if (!page) return this.fitZoom();
    return Math.min(this.fitZoom(), (this.height - this.inset.top - this.inset.bottom) / page.h);
  }

  private get minZoom(): number {
    return Math.max(0.1, Math.min(0.5 * this.fitZoom(), this.pageZoom()));
  }

  fitWidth(): void {
    this.stopMotion();
    const i = this.currentPage();
    this.cam.z = this.fitZoom();
    this.cam.x = -this.width / 2 / this.cam.z;
    this.cam.y = (this.tops[i] ?? 0) - this.inset.top / this.cam.z;
    this.clamp();
    this.cameraChanged();
  }

  fitPage(): void {
    this.stopMotion();
    const i = this.currentPage();
    const page = this.pages[i];
    if (!page) return;
    const z = this.pageZoom();
    const y = this.tops[i]! + page.h / 2 - (this.inset.top + (this.height - this.inset.top - this.inset.bottom) / 2) / z;
    this.animateTo(this.clamped({ x: -this.width / 2 / z, y, z }));
  }

  /** `z` en pixels d'écran par unité de page : 1 = « 100 % ». */
  zoomTo(z: number, sx = this.width / 2, sy = this.height / 2): void {
    this.stopMotion();
    const next = Math.max(this.minZoom, Math.min(MAX_ZOOM, z));
    const wx = this.cam.x + sx / this.cam.z, wy = this.cam.y + sy / this.cam.z;
    this.animateTo(this.clamped({ x: wx - sx / next, y: wy - sy / next, z: next }));
  }

  /** La caméra ramenée dans les limites (page centrée si elle tient, pas de vide au-dessus ni au-dessous). */
  private clamped(c: Camera): Camera {
    const { z } = c;
    const half = this.maxWidth / 2 + 24 / z;
    const x = half * 2 * z <= this.width ? -this.width / 2 / z : Math.max(-half, Math.min(half - this.width / z, c.x));
    const min = -this.inset.top / z;
    const max = this.totalHeight + this.inset.bottom / z - this.height / z;
    return { x, y: Math.max(min, Math.min(Math.max(min, max), c.y)), z };
  }

  private clamp(): void {
    this.cam = this.clamped(this.cam);
  }

  private stopMotion(): void {
    cancelAnimationFrame(this.fling);
    this.fling = 0;
    this.heading = null;
  }

  /** La page vers laquelle on est en train de glisser. */
  private heading: number | null = null;

  /** Un court glissement vers `target` (puis plus rien ne tourne). */
  private animateTo(target: Camera, ms = 220): void {
    this.stopMotion();
    const from = { ...this.cam }, pull = this.pull;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let start = 0;
    const step = (now: number) => {
      start ||= now;
      const t = still ? 1 : Math.min(1, (now - start) / ms);
      const e = 1 - (1 - t) ** 3;
      // Le zoom avance en proportion, pour que la vitesse paraisse régulière.
      const z = from.z * (target.z / from.z) ** e;
      this.cam = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, z };
      this.pull = pull * (1 - e);
      this.rawPull = this.pull / PULL_RESIST;
      this.cameraChanged();
      this.fling = t < 1 && !this.destroyed ? requestAnimationFrame(step) : 0;
    };
    this.fling = requestAnimationFrame(step);
  }

  private cameraChanged(): void {
    this.moving = true;
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => {
      this.moving = false;
      this.requestDraw();
      this.emit();
    }, 140);
    this.positionEditor();
    this.requestDraw();
    this.redrawLive();
    this.drawOverlaySoon();
    this.emit();
  }

  zoomAt(factor: number, sx = this.width / 2, sy = this.height / 2): void {
    const z = Math.max(this.minZoom, Math.min(MAX_ZOOM, this.cam.z * factor));
    const wx = this.cam.x + sx / this.cam.z, wy = this.cam.y + sy / this.cam.z;
    this.cam = { x: wx - sx / z, y: wy - sy / z, z };
    this.clamp();
    this.cameraChanged();
  }

  private pan(dx: number, dy: number): void {
    this.cam.x -= dx / this.cam.z;
    this.cam.y -= dy / this.cam.z;
    this.clamp();
    this.cameraChanged();
  }

  /** Au bout du carnet : un geste qui part d'ici peut tirer pour ajouter une page. Un long défilement, lui, s'arrête là. */
  private atBottom(): boolean {
    const { y, z } = this.cam;
    const max = Math.max(-this.inset.top / z, this.totalHeight + this.inset.bottom / z - this.height / z);
    return (max - y) * z < 40;
  }

  /** Déplacement au doigt : comme `pan`, mais on peut tirer au-delà de la dernière page pour en ajouter une. */
  private drag(dx: number, dy: number, armed: boolean): void {
    const { z } = this.cam;
    let down = -dy;
    if (this.rawPull > 0) {
      this.rawPull += down;
      down = Math.min(0, this.rawPull);
      this.rawPull = Math.max(0, this.rawPull);
    }
    this.cam.x -= dx / z;
    this.cam.y += down / z;
    const max = Math.max(-this.inset.top / z, this.totalHeight + this.inset.bottom / z - this.height / z);
    if (armed && this.cam.y > max + 0.01 && down > 0) {
      this.rawPull += (this.cam.y - max) * z;
      this.cam.y = max;
    }
    this.pull = Math.min(PULL_ADD * 1.7, this.rawPull * PULL_RESIST);
    this.clamp();
    this.cameraChanged();
  }

  /** Le doigt se lève : la page ajoutée si on a tiré assez, sinon tout revient en place. */
  private releasePull(): boolean {
    if (this.pull <= 0) return false;
    const add = this.pull >= PULL_ADD;
    this.animateTo(this.clamped(this.cam));
    if (add) {
      navigator.vibrate?.(12);
      void this.addPage();
    }
    return true;
  }

  /** Fin d'un pincement : retour en douceur dans les limites, et « ajusté à la largeur » si on en est tout près. */
  private settle(sx: number, sy: number): void {
    const fit = this.fitZoom();
    let z = Math.max(this.pageZoom(), Math.min(MAX_ZOOM, this.cam.z));
    if (Math.abs(z / fit - 1) < 0.09) z = fit;
    const wx = this.cam.x + sx / this.cam.z, wy = this.cam.y + sy / this.cam.z;
    const target = this.clamped({ x: wx - sx / z, y: wy - sy / z, z });
    if (Math.abs(target.z - this.cam.z) > 1e-4 || Math.abs(target.x - this.cam.x) > 0.5 || Math.abs(target.y - this.cam.y) > 0.5 || this.pull) this.animateTo(target);
  }

  /** Double toucher au doigt : grossit à l'endroit touché, puis revient à la largeur. */
  private toggleZoom(sx: number, sy: number): void {
    const fit = this.fitZoom();
    this.zoomTo(this.cam.z > fit * 1.2 ? fit : fit * 2.2, sx, sy);
  }

  currentPage(): number {
    const mid = this.cam.y + this.height / 2.6 / this.cam.z;
    let at = 0;
    for (let i = 0; i < this.tops.length; i++) if (this.tops[i]! <= mid) at = i;
    return at;
  }

  /** `smooth` : on glisse jusqu'à la page (flèches, vignettes) au lieu d'y sauter. */
  goToPage(i: number, smooth = false): void {
    const n = Math.max(0, Math.min(this.pages.length - 1, i));
    if (!this.pages[n]) return;
    this.stopMotion();
    const top = (k: number) => this.tops[k]! - this.inset.top / this.cam.z;
    if (!smooth) {
      this.cam.y = top(n);
      this.clamp();
      this.cameraChanged();
      return;
    }
    // Loin : on saute près du but, puis on glisse sur la dernière page (inutile de dessiner tout ce qu'il y a entre).
    const from = this.currentPage();
    if (Math.abs(n - from) > 2) this.cam.y = top(n + (from < n ? -1 : 1));
    this.animateTo(this.clamped({ ...this.cam, y: top(n) }), 380);
    this.heading = n;
  }

  /** Page précédente ou suivante, même si le glissement précédent n'est pas terminé. */
  stepPage(delta: number): void {
    this.goToPage((this.fling && this.heading !== null ? this.heading : this.currentPage()) + delta, true);
  }

  setInset(top: number, bottom: number): void {
    // En haut du carnet, on y reste quand la barre des réglages change de hauteur.
    const atTop = this.cam.y <= -this.inset.top / this.cam.z + 1;
    this.inset = { top, bottom };
    if (atTop) this.cam.y = -top / this.cam.z;
    this.clamp();
    this.requestDraw();
  }

  setSettings(s: Settings): void {
    const changed = s.tool !== this.settings.tool;
    this.settings = s;
    if (changed) {
      this.finishText();
      if (s.tool !== 'lasso') this.select(null);
      this.drawOverlaySoon();
    }
    this.host.dataset.tool = s.tool;
    if (this.editing) {
      this.editing.el = { ...this.editing.el, size: s.text.size, color: s.text.color, bold: s.text.bold };
      this.positionEditor();
    }
  }

  /* ───────── dessin ───────── */

  private readColors(): void {
    const css = getComputedStyle(this.host);
    this.desk = css.backgroundColor;
    this.accent = css.color;
  }

  requestDraw(): void {
    if (this.frame || this.destroyed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private screenRect(i: number): Box {
    const p = this.pages[i]!;
    const { x, y, z } = this.cam;
    return { x: (-p.w / 2 - x) * z, y: (this.tops[i]! - y) * z - this.pull, w: p.w * z, h: p.h * z };
  }

  private hiddenIds(): Set<string> | undefined {
    const ids = new Set<string>();
    if (this.editing && !this.editing.cell) ids.add(this.editing.el.id);
    const g = this.gesture;
    if ((g?.kind === 'move' || g?.kind === 'resize') && this.selection) for (const id of this.selection.ids) ids.add(id);
    return ids.size ? ids : undefined;
  }

  private draw(): void {
    const ctx = this.base.getContext('2d')!;
    const k = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.desk;
    ctx.fillRect(0, 0, this.base.width, this.base.height);
    const visible = this.visiblePages();
    const near = new Set(this.visiblePages(this.height * 0.5).map((i) => this.pages[i]!.id));
    for (const [id, c] of this.caches) {
      if (near.has(id)) continue;
      c.canvas.width = 0; // rend la mémoire tout de suite (iOS)
      this.caches.delete(id);
    }
    const hidden = this.hiddenIds();
    const need = this.cam.z * k;
    for (const i of visible) {
      const page = this.pages[i]!;
      const r = this.screenRect(i);
      const x = r.x * k, y = r.y * k, w = r.w * k, h = r.h * k;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = 'rgba(15,20,40,0.10)';
      ctx.fillRect(x - 1, y + 2 * k, w + 2, h + 2);
      const elements = this.ensureElements(page.id);
      const cap = Math.sqrt(MAX_PAGE_PIXELS / (page.w * page.h));
      const want = Math.min(need, cap);
      let cache = this.caches.get(page.id);
      const stale = !cache || !cache.valid || (!this.moving && Math.abs(cache.scale - want) > want * 0.02);
      if (elements && stale && (!this.moving || !cache)) {
        cache = this.renderCache(page, elements, want, hidden);
      }
      // Très grossi : une image de page entière ne tiendrait pas en mémoire, on dessine directement ce qui est visible.
      if (elements && need > cap * 1.05 && !this.moving) {
        ctx.setTransform(need, 0, 0, need, x, y);
        const clip = { x: Math.max(0, -r.x / this.cam.z), y: Math.max(0, -r.y / this.cam.z), w: this.width / this.cam.z, h: this.height / this.cam.z };
        renderPage(ctx, page, elements, this.media, { scale: need, clip, revealed: this.revealed, hidden });
      } else if (cache) ctx.drawImage(cache.canvas, x, y, w, h);
      else {
        ctx.fillStyle = PAPER_COLORS.find((c) => c.id === page.paperColor)?.fill ?? '#fff';
        ctx.fillRect(x, y, w, h);
      }
    }
    this.drawAddPage(ctx);
  }

  private renderCache(page: Page, elements: Element[], scale: number, hidden?: Set<string>): Cache {
    let cache = this.caches.get(page.id);
    if (!cache) this.caches.set(page.id, (cache = { canvas: document.createElement('canvas'), scale, valid: false }));
    const w = Math.max(1, Math.round(page.w * scale)), h = Math.max(1, Math.round(page.h * scale));
    if (cache.canvas.width !== w || cache.canvas.height !== h) {
      cache.canvas.width = w;
      cache.canvas.height = h;
    }
    const ctx = cache.canvas.getContext('2d')!;
    ctx.setTransform(w / page.w, 0, 0, h / page.h, 0, 0);
    renderPage(ctx, page, elements, this.media, { scale, revealed: this.revealed, hidden });
    cache.scale = scale;
    cache.valid = true;
    return cache;
  }

  private addPageBox(): Box | null {
    const n = this.pages.length;
    if (!n) return null;
    const { x, y, z } = this.cam;
    const top = this.tops[n - 1]! + this.pages[n - 1]!.h + 22;
    // Jamais plus petit que son libellé, même page très réduite (téléphone).
    const w = Math.max(180, 300 * z), h = Math.max(36, 64 * z);
    return { x: -x * z - w / 2, y: (top - y) * z - this.pull, w, h };
  }

  private drawAddPage(ctx: CanvasRenderingContext2D): void {
    const b = this.addPageBox();
    if (!b || b.y > this.height) return;
    const k = this.dpr;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.save();
    ctx.strokeStyle = this.accent;
    ctx.globalAlpha = 0.75;
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(b.x, b.y, b.w, b.h, 14);
    ctx.stroke();
    ctx.fillStyle = this.accent;
    ctx.font = textFont(Math.max(12, Math.min(18, 22 * this.cam.z)), true);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+ Ajouter une page', b.x + b.w / 2, b.y + b.h / 2);
    ctx.restore();
  }

  private drawOverlaySoon(): void {
    if (this.overFrame || this.destroyed) return;
    this.overFrame = requestAnimationFrame(() => {
      this.overFrame = 0;
      this.drawOverlay();
    });
  }

  /** Place le repère d'une page sur le canvas du dessus. */
  private toPage(ctx: CanvasRenderingContext2D, i: number): void {
    const r = this.screenRect(i);
    const s = this.cam.z * this.dpr;
    ctx.setTransform(s, 0, 0, s, r.x * this.dpr, r.y * this.dpr);
  }

  private drawOverlay(): void {
    const ctx = this.over.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.over.width, this.over.height);
    const g = this.gesture;
    if (g && (g.kind === 'draw' || g.kind === 'shape' || g.kind === 'tape' || g.kind === 'table' || g.kind === 'lasso') && this.pages[g.page]) {
      const page = this.pages[g.page]!;
      ctx.save();
      this.toPage(ctx, g.page);
      if (g.kind !== 'lasso') {
        ctx.beginPath();
        ctx.rect(0, 0, page.w, page.h);
        ctx.clip();
      }
      if (g.kind === 'draw') {
        if (g.snapped) drawShape(ctx, g.snapped, page);
        else if (g.ink) {
          // Seulement la queue : ce qui précède est déjà sur le calque d'encre.
          const path = new Path2D();
          traceDots(path, g.ink.rest(g.tail.length ? [...g.stroke.points, ...g.tail] : g.stroke.points), g.ink.tip);
          ctx.fillStyle = resolveColor(g.stroke.color, page.paperColor);
          ctx.fill(path);
        } else drawStroke(ctx, g.stroke, page);
      } else if (g.kind === 'shape') drawShape(ctx, g.shape, page);
      else if (g.kind === 'tape') drawElement(ctx, g.tape, page, this.media);
      else if (g.kind === 'table') drawElement(ctx, g.table, page, this.media);
      else {
        const lw = 1.6 / this.cam.z;
        ctx.strokeStyle = this.accent;
        ctx.lineWidth = lw;
        ctx.setLineDash([lw * 5, lw * 4]);
        ctx.beginPath();
        for (let i = 0; i < g.path.length; i += 2) {
          if (i) ctx.lineTo(g.path[i]!, g.path[i + 1]!);
          else ctx.moveTo(g.path[i]!, g.path[i + 1]!);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
    this.drawSelection(ctx);
    this.drawEraser(ctx);
    this.drawNib(ctx);
    this.drawLaser(ctx);
    this.drawPull(ctx);
  }

  /** Ajoute au calque d'encre la partie du trait devenue définitive. */
  private inkLive(): void {
    const g = this.gesture;
    if (g?.kind !== 'draw' || !g.ink || g.snapped) return;
    const page = this.pages[g.page];
    if (!page) return;
    const from = g.ink.tip;
    const fresh = g.ink.advance(g.stroke.points);
    if (!fresh.length) return;
    const ctx = this.live.getContext('2d')!;
    const path = new Path2D();
    traceDots(path, fresh, from);
    ctx.save();
    this.toPage(ctx, g.page);
    ctx.beginPath();
    ctx.rect(0, 0, page.w, page.h);
    ctx.clip();
    ctx.fillStyle = resolveColor(g.stroke.color, page.paperColor);
    ctx.fill(path);
    ctx.restore();
  }

  private clearLive(): void {
    const ctx = this.live.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.live.width, this.live.height);
  }

  /** La vue a bougé (ou la forme nette a changé) : le calque d'encre se refait depuis le début. */
  private redrawLive(): void {
    this.clearLive();
    const g = this.gesture;
    if (g?.kind !== 'draw' || !g.ink) return;
    g.ink = new InkStream(g.stroke.tool, g.stroke.width);
    this.inkLive();
  }

  /** Survol à l'Apple Pencil : la pointe qu'on va poser, à sa taille et dans sa couleur. */
  private drawNib(ctx: CanvasRenderingContext2D): void {
    const tool = this.settings.tool;
    if (!this.hover || !this.hoverPen || this.gesture || (tool !== 'pen' && tool !== 'highlighter')) return;
    const page = this.pages[Math.max(0, this.pageAt(this.hover.x, this.hover.y))];
    if (!page) return;
    const set = tool === 'pen' ? this.settings.pen : this.settings.highlighter;
    const k = this.dpr;
    ctx.save();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.globalAlpha = tool === 'pen' ? 0.65 : 0.4;
    ctx.fillStyle = resolveColor(set.color, page.paperColor);
    ctx.beginPath();
    ctx.arc(this.hover.x, this.hover.y, Math.max(2, (set.width * this.cam.z) / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** « Tire pour ajouter une page » : un anneau qui se remplit avec le geste. */
  private drawPull(ctx: CanvasRenderingContext2D): void {
    if (this.pull < 6) return;
    const k = this.dpr;
    const done = this.pull >= PULL_ADD;
    const label = done ? 'Relâche pour ajouter une page' : 'Tire encore pour ajouter une page';
    ctx.save();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.font = textFont(15, true);
    const w = ctx.measureText(label).width + 62, h = 40;
    const x = (this.width - w) / 2, y = this.height - this.inset.bottom - h - 6;
    ctx.fillStyle = done ? this.accent : 'rgba(40,42,54,0.92)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h / 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x + 24, y + h / 2, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x + 24, y + h / 2, 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, this.pull / PULL_ADD));
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 44, y + h / 2 + 1);
    ctx.restore();
  }

  private selected(): { page: number; list: Element[] } | null {
    if (!this.selection) return null;
    const page = this.pages.findIndex((p) => p.id === this.selection!.page);
    if (page < 0) return null;
    const list = (this.elements.get(this.selection.page) ?? []).filter((e) => this.selection!.ids.has(e.id));
    return list.length ? { page, list } : null;
  }

  /** Boîte de la sélection à l'écran, déplacement en cours compris. */
  private selectionBox(): Box | null {
    const s = this.selected();
    if (!s) return null;
    const g = this.gesture;
    const t = g?.kind === 'move' || g?.kind === 'resize' ? g.t : null;
    const u = unionBoxes(s.list.map((e) => bounds(t ? transformElement(e, t) : e)));
    if (!u) return null;
    const r = this.screenRect(s.page);
    const z = this.cam.z;
    return { x: r.x + u.x * z - 6, y: r.y + u.y * z - 6, w: u.w * z + 12, h: u.h * z + 12 };
  }

  private drawSelection(ctx: CanvasRenderingContext2D): void {
    const s = this.selected();
    const box = this.selectionBox();
    if (!s || !box) return;
    const g = this.gesture;
    const page = this.pages[s.page]!;
    if (g?.kind === 'move' || g?.kind === 'resize') {
      ctx.save();
      this.toPage(ctx, s.page);
      for (const e of s.list) drawElement(ctx, transformElement(e, g.t), page, this.media, this.revealed);
      ctx.restore();
    }
    const k = this.dpr;
    ctx.save();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.strokeStyle = this.accent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.setLineDash([]);
    ctx.fillStyle = '#fff';
    for (const [x, y] of this.handles(box)) {
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  private handles(b: Box): [number, number][] {
    return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
  }

  private drawEraser(ctx: CanvasRenderingContext2D): void {
    const erasing = this.gesture?.kind === 'erase';
    if (!this.hover || (!erasing && this.settings.tool !== 'eraser')) return;
    const k = this.dpr;
    ctx.save();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.beginPath();
    ctx.arc(this.hover.x, this.hover.y, this.settings.eraser.size * this.cam.z, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(128,128,140,0.16)';
    ctx.strokeStyle = 'rgba(128,128,140,0.9)';
    ctx.lineWidth = 1;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** Pointeur laser : une traînée qui s'efface en une seconde, puis l'animation s'arrête. */
  private drawLaser(ctx: CanvasRenderingContext2D): void {
    const now = performance.now();
    this.laser = this.laser.filter((p) => now - p.t < 900);
    if (!this.laser.length) return;
    const k = this.dpr;
    ctx.save();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ff2d55';
    ctx.shadowColor = '#ff2d55';
    ctx.shadowBlur = 10;
    for (let i = 1; i < this.laser.length; i++) {
      const a = this.laser[i - 1]!, b = this.laser[i]!;
      if (b.start) continue;
      ctx.globalAlpha = Math.max(0, 1 - (now - b.t) / 900);
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    const last = this.laser[this.laser.length - 1]!;
    ctx.globalAlpha = Math.max(0, 1 - (now - last.t) / 900);
    ctx.fillStyle = '#ff2d55';
    ctx.beginPath();
    ctx.arc(last.x, last.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    this.drawOverlaySoon();
  }

  /* ───────── état envoyé à l'interface ───────── */

  private emit(): void {
    if (this.stateFrame || this.destroyed) return;
    this.stateFrame = requestAnimationFrame(() => {
      this.stateFrame = 0;
      const s = this.selected();
      const box = this.selectionBox();
      const index = this.currentPage();
      const next: EngineState = {
        ready: this.ready,
        pages: this.pages,
        pageIndex: index,
        zoom: Math.round(this.cam.z * 100) / 100,
        canUndo: this.undoStack.length > 0,
        canRedo: this.redoStack.length > 0,
        selection: s && box && !this.gesture ? { ...box, count: s.list.length, recolorable: s.list.some((e) => e.type !== 'image'), text: s.list.length === 1 && s.list[0]!.type === 'text', table: s.list.length === 1 && s.list[0]!.type === 'table' } : null,
        versions: this.versions,
        penSeen: this.penSeen,
        missing: this.missing,
        error: this.error
      };
      // Pendant qu'on fait défiler, rien à refaire dans l'interface tant que rien de visible n'y change.
      const last = this.sent;
      if (last && !next.selection && !last.selection && (Object.keys(next) as (keyof EngineState)[]).every((k) => next[k] === last[k])) return;
      if (this.ready && last?.pageIndex !== index) {
        try {
          localStorage.setItem(`rv-carnet-page:${this.notebookId}`, String(index));
        } catch {
          /* stockage indisponible */
        }
      }
      this.sent = next;
      this.onState(next);
    });
  }

  /* ───────── écritures ───────── */

  /** Met à jour ce qui est affiché tout de suite, puis enregistre ; `record` : annulable. */
  private write(changes: Change[], record = true): Promise<void> {
    for (const c of changes) {
      if (c.kind !== 'elements') continue;
      const list = this.elements.get(c.rec.pageId);
      if (!list) continue;
      const at = list.findIndex((e) => e.id === c.rec.id);
      if (at >= 0) list.splice(at, 1);
      if (!c.rec.deleted) {
        list.push(c.rec);
        list.sort(byZ);
      }
      this.versions = { ...this.versions, [c.rec.pageId]: (this.versions[c.rec.pageId] ?? 0) + 1 };
    }
    const done = this.chain.then(async () => {
      const applied = await this.store.commit(changes);
      if (record) {
        this.undoStack.push(applied);
        if (this.undoStack.length > 200) this.undoStack.shift();
        this.redoStack = [];
      }
      this.error = null;
      this.emit();
    });
    this.chain = done.catch((e: unknown) => {
      console.error(e);
      this.error = "Impossible d'enregistrer sur cet appareil (stockage plein ?). Fais une sauvegarde.";
      this.emit();
    });
    return this.chain as Promise<void>;
  }

  private history(from: Applied[][], to: Applied[][], undo: boolean): Promise<void> {
    this.finishText();
    this.select(null);
    this.chain = this.chain.then(async () => {
      const step = from.pop();
      if (!step) return;
      await this.store.replay(step, undo);
      to.push(step);
      const pages = new Set<string>();
      let layout = false;
      for (const a of step) {
        if (a.kind === 'elements') pages.add((a.after as Element).pageId);
        else if (a.kind === 'pages') layout = true;
      }
      if (layout) await this.reloadPages();
      for (const id of pages) {
        if (this.elements.has(id)) this.elements.set(id, await this.store.elements(id));
        this.invalidate(id);
      }
      // On montre ce qui vient de changer s'il est hors de l'écran.
      const first = [...pages][0];
      const i = this.pages.findIndex((p) => p.id === first);
      if (i >= 0 && !this.visiblePages().includes(i)) this.goToPage(i);
      this.emit();
    });
    return this.chain as Promise<void>;
  }
  undo(): Promise<void> {
    return this.history(this.undoStack, this.redoStack, true);
  }
  redo(): Promise<void> {
    return this.history(this.redoStack, this.undoStack, false);
  }

  private async reloadPages(): Promise<void> {
    this.pages = await this.store.pages(this.notebookId);
    this.layout();
    this.clamp();
    for (const c of this.caches.values()) c.valid = false;
    this.requestDraw();
    this.emit();
  }

  /** Ajoute au canvas d'une page un élément posé par-dessus le reste, sans tout redessiner. */
  private paintOnCache(pageIndex: number, el: Element): void {
    const page = this.pages[pageIndex]!;
    const cache = this.caches.get(page.id);
    const list = this.elements.get(page.id) ?? [];
    if (cache?.valid && el.type !== 'tape' && !list.some((e) => e.type === 'tape')) {
      const ctx = cache.canvas.getContext('2d')!;
      ctx.setTransform(cache.canvas.width / page.w, 0, 0, cache.canvas.height / page.h, 0, 0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, page.w, page.h);
      ctx.clip();
      drawElement(ctx, el, page, this.media);
      ctx.restore();
    } else if (cache) cache.valid = false;
    this.requestDraw();
  }

  private add(pageIndex: number, el: Element): void {
    void this.write([{ kind: 'elements', rec: el }]);
    this.paintOnCache(pageIndex, el);
  }

  /* ───────── sélection, presse-papiers ───────── */

  private select(sel: { page: string; ids: Set<string> } | null): void {
    this.selection = sel && sel.ids.size ? sel : null;
    this.drawOverlaySoon();
    this.emit();
  }

  selectAll(): void {
    const page = this.pages[this.currentPage()];
    if (!page) return;
    this.select({ page: page.id, ids: new Set((this.elements.get(page.id) ?? []).map((e) => e.id)) });
  }
  clearSelection(): void {
    this.select(null);
  }
  get hasSelection(): boolean {
    return !!this.selection;
  }

  copy(): void {
    const s = this.selected();
    if (s) clipboard = s.list.map((e) => structuredClone(e));
    this.emit();
  }
  remove(): void {
    const s = this.selected();
    if (!s) return;
    void this.write(s.list.map((e) => ({ kind: 'elements', rec: { ...e, deleted: true } })));
    this.select(null);
    this.invalidate(this.pages[s.page]!.id);
  }
  cut(): void {
    this.copy();
    this.remove();
  }
  /** Colle au milieu de l'écran (ou décalé, si l'original est déjà là). */
  paste(): boolean {
    const i = this.currentPage();
    const page = this.pages[i];
    if (!page || !clipboard.length) return false;
    const u = unionBoxes(clipboard.map(bounds))!;
    const r = this.screenRect(i);
    const cx = (this.width / 2 - r.x) / this.cam.z, cy = (this.height / 2 - r.y) / this.cam.z;
    let dx = cx - (u.x + u.w / 2), dy = cy - (u.y + u.h / 2);
    if (clipboard[0]!.pageId === page.id && Math.hypot(dx, dy) < 60) {
      dx = 30;
      dy = 30;
    }
    this.insert(page.id, clipboard.map((e) => transformElement(e, { ox: 0, oy: 0, sx: 1, sy: 1, dx, dy })));
    return true;
  }
  duplicate(): void {
    const s = this.selected();
    if (!s) return;
    this.insert(this.pages[s.page]!.id, s.list.map((e) => transformElement(e, { ox: 0, oy: 0, sx: 1, sy: 1, dx: 26, dy: 26 })));
  }
  private insert(pageId: string, list: Element[]): void {
    const now = Date.now();
    const copies = list.map((e, n) => ({ ...e, id: newId(), pageId, z: now + n / 1000, deleted: false }) as Element);
    void this.write(copies.map((rec) => ({ kind: 'elements', rec })));
    this.select({ page: pageId, ids: new Set(copies.map((c) => c.id)) });
    this.invalidate(pageId);
  }
  private change(fn: (e: Element, n: number) => Element): void {
    const s = this.selected();
    if (!s) return;
    void this.write(s.list.map((e, n) => ({ kind: 'elements', rec: fn(e, n) })));
    this.invalidate(this.pages[s.page]!.id);
    this.drawOverlaySoon();
  }
  recolor(color: string): void {
    this.change((e) => (e.type === 'image' ? e : { ...e, color }));
  }
  toFront(): void {
    const now = Date.now();
    this.change((e, n) => ({ ...e, z: now + n / 1000 }));
  }
  nudge(dx: number, dy: number): void {
    this.change((e) => transformElement(e, { ox: 0, oy: 0, sx: 1, sy: 1, dx, dy }));
  }
  editSelectedText(): void {
    const s = this.selected();
    const e = s?.list[0];
    if (!s || e?.type !== 'text') return;
    this.select(null);
    this.openEditor(e, false);
  }

  /* ───────── texte ───────── */

  private openEditor(el: TextElement, isNew: boolean, cell?: { table: TableElement; index: number }): void {
    this.finishText();
    const area = document.createElement('textarea');
    area.className = 'nb-text';
    area.value = el.text;
    area.setAttribute('aria-label', 'Texte de la zone');
    area.placeholder = 'Écris ici…';
    area.addEventListener('input', () => this.positionEditor());
    area.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.finishText();
    });
    area.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.host.append(area);
    this.editing = { el, area, isNew, ...(cell ? { cell } : {}) };
    if (cell) {
      area.classList.add('nb-text--cell');
      area.placeholder = '';
      area.style.background = PAPER_COLORS.find((c) => c.id === this.pages.find((p) => p.id === el.pageId)?.paperColor)?.fill ?? '#fff';
    }
    this.invalidate(el.pageId);
    this.positionEditor();
    area.focus();
  }

  private positionEditor(): void {
    const ed = this.editing;
    if (!ed) return;
    const i = this.pages.findIndex((p) => p.id === ed.el.pageId);
    if (i < 0) return;
    const r = this.screenRect(i);
    const z = this.cam.z;
    const s = ed.area.style;
    s.left = `${r.x + ed.el.x * z}px`;
    s.top = `${r.y + ed.el.y * z}px`;
    s.width = `${ed.el.w * z}px`;
    s.font = textFont(ed.el.size * z, ed.el.bold);
    s.lineHeight = String(LINE_HEIGHT);
    s.color = resolveColor(ed.el.color, this.pages[i]!.paperColor);
    s.height = '0px';
    s.height = `${Math.max(ed.area.scrollHeight, ed.el.size * z * LINE_HEIGHT)}px`;
  }

  finishText(): void {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null;
    const text = ed.area.value.replace(/\s+$/, '');
    ed.area.remove();
    const i = this.pages.findIndex((p) => p.id === ed.el.pageId);
    if (i < 0) return;
    if (ed.cell) {
      const { table, index } = ed.cell;
      if (text !== (table.cells?.[index] ?? '')) {
        const cells = Array.from({ length: table.rows * table.cols }, (_, k) => table.cells?.[k] ?? '');
        cells[index] = text;
        void this.write([{ kind: 'elements', rec: { ...table, cells } }]);
      }
    } else if (!text) {
      if (!ed.isNew) void this.write([{ kind: 'elements', rec: { ...ed.el, deleted: true } }]);
    } else if (ed.isNew || text !== ed.el.text || this.textStyleChanged(ed.el)) {
      const ctx = this.base.getContext('2d')!;
      ctx.save();
      const lines = wrapText(ctx, { ...ed.el, text });
      ctx.restore();
      void this.write([{ kind: 'elements', rec: { ...ed.el, text, h: round(lines.length * ed.el.size * LINE_HEIGHT) } }]);
    }
    this.invalidate(ed.el.pageId);
  }

  private textStyleChanged(el: TextElement): boolean {
    const old = (this.elements.get(el.pageId) ?? []).find((e) => e.id === el.id);
    return old?.type === 'text' && (old.size !== el.size || old.color !== el.color || old.bold !== el.bold);
  }

  /** Toucher une case d'un tableau : on tape son texte. */
  private editCell(page: number, table: TableElement, x: number, y: number): void {
    const cw = table.w / table.cols, rh = table.h / table.rows;
    const c = Math.max(0, Math.min(table.cols - 1, Math.floor((x - table.x) / cw)));
    const r = Math.max(0, Math.min(table.rows - 1, Math.floor((y - table.y) / rh)));
    const index = r * table.cols + c;
    const size = cellSize(table);
    const el: TextElement = { id: table.id, stamp: '', pageId: this.pages[page]!.id, z: table.z, type: 'text', x: table.x + c * cw + 8, y: table.y + r * rh + (rh - size * LINE_HEIGHT) / 2, w: cw - 16, h: size * LINE_HEIGHT, text: table.cells?.[index] ?? '', size, color: table.color, bold: table.header && r === 0 };
    this.openEditor(el, false, { table, index });
  }

  private tableAt(page: number, x: number, y: number): TableElement | undefined {
    const list = this.elements.get(this.pages[page]!.id) ?? [];
    return [...list].reverse().find((el): el is TableElement => el.type === 'table' && x >= el.x && x <= el.x + el.w && y >= el.y && y <= el.y + el.h);
  }

  /** Ajoute ou retire des lignes et des colonnes au tableau sélectionné, sans écraser les cases. */
  tableResize(rows: number, cols: number): void {
    this.change((e) => {
      if (e.type !== 'table') return e;
      const r = Math.max(1, Math.min(30, e.rows + rows)), c = Math.max(1, Math.min(12, e.cols + cols));
      const cells = Array.from({ length: r * c }, (_, k) => (k % c < e.cols && Math.floor(k / c) < e.rows ? (e.cells?.[Math.floor(k / c) * e.cols + (k % c)] ?? '') : ''));
      return { ...e, rows: r, cols: c, h: round((e.h / e.rows) * r), w: round(Math.min((e.w / e.cols) * c, (this.pages.find((p) => p.id === e.pageId)?.w ?? 1000) - e.x - 10)), ...(e.cells ? { cells } : {}) };
    });
  }
  tableHeader(): void {
    this.change((e) => (e.type === 'table' ? { ...e, header: !e.header } : e));
  }

  private newText(page: number, x: number, y: number, text = ''): TextElement {
    const p = this.pages[page]!;
    const s = this.settings.text;
    const left = Math.max(10, Math.min(x, p.w - 220));
    return { id: newId(), stamp: '', pageId: p.id, z: Date.now(), type: 'text', x: round(left), y: round(y - s.size * 0.6), w: Math.round(Math.min(520, p.w - left - 20)), h: round(s.size * LINE_HEIGHT), text, size: s.size, color: s.color, bold: s.bold };
  }

  /** Texte collé depuis une autre application. */
  insertText(text: string): void {
    const i = this.currentPage();
    if (!this.pages[i]) return;
    const r = this.screenRect(i);
    const el = this.newText(i, (this.width / 2 - r.x) / this.cam.z - 260, (this.height / 2 - r.y) / this.cam.z, text);
    const ctx = this.base.getContext('2d')!;
    ctx.save();
    el.h = round(wrapText(ctx, el).length * el.size * LINE_HEIGHT);
    ctx.restore();
    this.add(i, el);
    this.select({ page: el.pageId, ids: new Set([el.id]) });
  }

  /* ───────── images ───────── */

  async insertImage(file: Blob): Promise<void> {
    const i = this.currentPage();
    const page = this.pages[i];
    if (!page) return;
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      this.error = 'Cette image ne peut pas être lue par ce navigateur.';
      this.emit();
      return;
    }
    // Une photo de 12 mégapixels n'apporte rien sur une page : on la réduit avant de la garder.
    const MAX = 2000;
    let data: Blob = file;
    if (Math.max(bitmap.width, bitmap.height) > MAX || file.size > 2_500_000) {
      const k = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bitmap.width * k);
      c.height = Math.round(bitmap.height * k);
      c.getContext('2d')!.drawImage(bitmap, 0, 0, c.width, c.height);
      const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      data = await new Promise<Blob>((resolve) => c.toBlob((b) => resolve(b ?? file), type, 0.88));
    }
    const asset = await this.store.putAsset(await data.arrayBuffer(), data.type || 'image/png');
    const r = this.screenRect(i);
    const w = Math.min(page.w * 0.6, bitmap.width);
    const h = (w * bitmap.height) / bitmap.width;
    const k = Math.min(1, (page.h * 0.8) / h);
    const cx = (this.width / 2 - r.x) / this.cam.z, cy = (this.height / 2 - r.y) / this.cam.z;
    bitmap.close();
    const el: Element = { id: newId(), stamp: '', pageId: page.id, z: Date.now(), type: 'image', asset, x: round(Math.max(0, Math.min(page.w - w * k, cx - (w * k) / 2))), y: round(Math.max(0, Math.min(page.h - h * k, cy - (h * k) / 2))), w: round(w * k), h: round(h * k) };
    this.ensureElements(page.id);
    this.add(i, el);
    this.select({ page: page.id, ids: new Set([el.id]) });
  }

  /* ───────── pages ───────── */

  async addPage(after = this.pages.length - 1, look?: { paper: PaperKind; paperColor: PaperColor }): Promise<void> {
    const nb = await this.store.notebook(this.notebookId);
    if (!nb) return;
    const prev = this.pages[after], next = this.pages[after + 1];
    const order = prev ? (next ? (prev.order + next.order) / 2 : prev.order + 1) : 1;
    const page = this.store.blankPage(nb, order);
    if (prev && !prev.pdf) Object.assign(page, { paper: prev.paper, paperColor: prev.paperColor, w: prev.w, h: prev.h });
    if (look) Object.assign(page, look);
    this.elements.set(page.id, []);
    await this.write([{ kind: 'pages', rec: page }]);
    await this.reloadPages();
    const at = this.pages.findIndex((p) => p.id === page.id);
    if (at >= 0) this.animateTo(this.clamped({ ...this.cam, y: this.tops[at]! - this.inset.top / this.cam.z }), 320);
  }

  async duplicatePage(i: number): Promise<void> {
    const src = this.pages[i];
    if (!src) return;
    const next = this.pages[i + 1];
    const page: Page = { ...src, id: newId(), order: next ? (src.order + next.order) / 2 : src.order + 1, createdAt: Date.now(), bookmarked: false };
    const elements = (await this.store.elements(src.id)).map((e) => ({ ...e, id: newId(), pageId: page.id }) as Element);
    this.elements.set(page.id, []);
    await this.write([{ kind: 'pages', rec: page }, ...elements.map((rec): Change => ({ kind: 'elements', rec }))]);
    await this.reloadPages();
    this.goToPage(i + 1);
  }

  async deletePage(i: number): Promise<void> {
    const page = this.pages[i];
    if (page) await this.deletePages([page.id]);
  }

  /** Supprime plusieurs pages d'un coup (une seule étape d'annulation). Un carnet garde toujours au moins une page. */
  async deletePages(ids: string[]): Promise<void> {
    const gone = this.pages.filter((p) => ids.includes(p.id));
    if (!gone.length) return;
    this.finishText();
    this.select(null);
    const changes: Change[] = gone.map((p): Change => ({ kind: 'pages', rec: { ...p, deleted: true } }));
    if (gone.length === this.pages.length) {
      const nb = await this.store.notebook(this.notebookId);
      if (nb) changes.push({ kind: 'pages', rec: this.store.blankPage(nb, gone[gone.length - 1]!.order + 1) });
    }
    await this.write(changes);
    await this.reloadPages();
  }

  async movePage(from: number, to: number): Promise<void> {
    const page = this.pages[from];
    if (!page || to < 0 || to >= this.pages.length || from === to) return;
    const rest = this.pages.filter((p) => p !== page);
    const before = rest[to - 1], after = rest[to];
    const order = before && after ? (before.order + after.order) / 2 : before ? before.order + 1 : after!.order - 1;
    await this.write([{ kind: 'pages', rec: { ...page, order } }]);
    this.pages = [...this.pages.map((p) => (p.id === page.id ? { ...p, order } : p))].sort(byOrder);
    await this.reloadPages();
  }

  async updatePage(i: number, patch: { paper?: PaperKind; paperColor?: PaperColor; bookmarked?: boolean }): Promise<void> {
    const page = this.pages[i];
    if (!page) return;
    await this.write([{ kind: 'pages', rec: { ...page, ...patch } }]);
    await this.reloadPages();
    this.invalidate(page.id);
  }

  /** Une page et ses traits, pour l'export et les miniatures. */
  async pageContent(i: number): Promise<{ page: Page; elements: Element[]; revealed: Set<string> } | null> {
    const page = this.pages[i];
    if (!page) return null;
    this.finishText();
    await this.chain;
    return { page, elements: await this.store.elements(page.id), revealed: this.revealed };
  }

  /** Attend que tout soit écrit sur l'appareil. */
  flush(): Promise<unknown> {
    this.finishText();
    return this.chain;
  }

  /* ───────── entrées : stylet, doigts, souris ───────── */

  private bind(): void {
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => el.removeEventListener(type, fn as EventListener, opts));
    };
    // Même un toucher de bouton au stylet dit qu'il y en a un : la paume ne doit plus dessiner.
    const seen = (e: PointerEvent) => e.pointerType === 'pen' && this.sawPen();
    window.addEventListener('pointerdown', seen, true);
    this.cleanup.push(() => window.removeEventListener('pointerdown', seen, true));
    on(this.host, 'pointerdown', (e) => this.down(e));
    on(this.host, 'pointermove', (e) => this.move(e));
    on(this.host, 'pointerup', (e) => this.up(e, false));
    on(this.host, 'pointercancel', (e) => this.up(e, true));
    // Un contact dont on n'aurait jamais vu la fin ne doit pas rester compté (le pincement en dépend).
    on(this.host, 'lostpointercapture', (e) => this.pointers.has(e.pointerId) && this.up(e, true));
    on(this.host, 'pointerleave', (e) => {
      if (e.pointerType !== 'touch' && !this.gesture) {
        this.hover = null;
        this.drawOverlaySoon();
      }
    });
    on(this.host, 'wheel', (e) => this.wheel(e), { passive: false });
    // iPad : empêche « Griffonner », la loupe et la sélection pendant qu'on écrit avec l'Apple Pencil.
    for (const t of ['touchstart', 'touchmove'] as const) on(this.host, t, (e) => e.target !== this.editing?.area && e.preventDefault(), { passive: false });
    on(this.host, 'contextmenu', (e) => e.preventDefault());

    const ro = new ResizeObserver(() => {
      const before = this.width;
      this.resize();
      // Rotation de la tablette, panneau des pages ouvert : on garde « ajusté à la largeur » si on y était.
      if (this.ready && before !== this.width && Math.abs(this.cam.z - this.fitZoomFor(before)) < 0.01) this.fitWidth();
    });
    ro.observe(this.host);
    this.cleanup.push(() => ro.disconnect());

    const theme = new MutationObserver(() => {
      this.readColors();
      this.requestDraw();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    this.cleanup.push(() => theme.disconnect());
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => {
      this.readColors();
      this.requestDraw();
    };
    scheme.addEventListener('change', onScheme);
    this.cleanup.push(() => scheme.removeEventListener('change', onScheme));
    this.cleanup.push(this.store.subscribe((e) => void this.onStore(e)));
  }

  private fitZoomFor(width: number): number {
    const w = this.width;
    this.width = width;
    const z = this.fitZoom();
    this.width = w;
    return z;
  }

  private resize(): void {
    const r = this.host.getBoundingClientRect();
    this.width = Math.max(1, r.width);
    this.height = Math.max(1, r.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    for (const c of [this.base, this.live, this.over]) {
      c.width = Math.round(this.width * this.dpr);
      c.height = Math.round(this.height * this.dpr);
    }
    this.rect = r;
    this.readColors();
    this.clamp();
    this.draw();
    this.redrawLive();
    this.drawOverlay();
  }

  setSpace(on: boolean): void {
    this.space = on;
    this.host.dataset.pan = String(on);
  }

  /** Position dans la zone d'écriture (le cadre est mesuré au début de chaque geste, pas à chaque point). */
  private local(e: { clientX: number; clientY: number }): { x: number; y: number } {
    return { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top };
  }

  private pageAt(sx: number, sy: number): number {
    for (const i of this.visiblePages()) {
      const r = this.screenRect(i);
      if (sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h) return i;
    }
    return -1;
  }
  private pagePoint(i: number, sx: number, sy: number): { x: number; y: number } {
    const r = this.screenRect(i);
    return { x: round((sx - r.x) / this.cam.z), y: round((sy - r.y) / this.cam.z) };
  }

  private fingerDraws(): boolean {
    return this.settings.finger === 'draw' || (this.settings.finger === 'auto' && !this.penSeen);
  }

  private down(e: PointerEvent): void {
    if (!this.ready) return;
    this.rect = this.host.getBoundingClientRect();
    const { x, y } = this.local(e);
    this.stopMotion();
    let recentPen = false;
    if (e.pointerType === 'pen') {
      this.sawPen();
      this.lastPen = performance.now();
      // La paume s'est posée avant la pointe : ce qu'elle avait commencé est abandonné.
      if (this.gesture && this.pointers.size) this.cancelGesture();
      this.pointers.clear();
      this.penDown = e.pointerId;
    }
    if (e.pointerType === 'touch') {
      if (this.penDown !== null) return;
      if (e.width > 110 || e.height > 110) return; // paume à plat
      // Premier contact : tout ce qui resterait d'un geste mal terminé est oublié.
      if (e.isPrimary) {
        for (const [id, p] of this.pointers) if (p.type === 'touch') this.pointers.delete(id);
        if (this.gesture?.kind === 'pinch') this.gesture = null;
      }
      recentPen = performance.now() - this.lastPen < 250;
    }
    e.preventDefault();
    if (this.editing) {
      this.finishText();
      if (this.settings.tool === 'text') return;
    }
    this.host.focus({ preventScroll: true });
    try {
      this.host.setPointerCapture(e.pointerId);
    } catch {
      /* pointeur déjà relâché */
    }
    this.pointers.set(e.pointerId, { id: e.pointerId, type: e.pointerType, sx: x, sy: y, x0: x, y0: y, t0: performance.now(), moved: 0, size: Math.max(e.width, e.height) });
    this.hoverPen = false;

    if (e.pointerType === 'touch') {
      const touches = this.touches();
      if (touches.length === 1) this.fingers = { max: 1, t0: performance.now(), moved: 0 };
      else {
        this.fingers.max = Math.max(this.fingers.max, touches.length);
        this.startPinch();
        return;
      }
      // La paume vient souvent se reposer juste après un trait : un contact seul attend ; à deux, on zoome quand même.
      if (recentPen) return;
    }
    if (this.gesture) return;

    const add = this.addPageBox();
    if (add && x >= add.x && x <= add.x + add.w && y >= add.y && y <= add.y + add.h && e.button === 0) {
      this.gesture = { kind: 'tap', id: e.pointerId, page: -1, x, y };
      return;
    }

    const tool = this.settings.tool;
    // Avec l'outil texte, un doigt peut toucher pour écrire même en mode stylet ; s'il glisse, il fait défiler.
    const panning = e.button === 1 || this.space || tool === 'hand' || (e.pointerType === 'touch' && !this.fingerDraws() && tool !== 'text');
    if (panning) {
      // Un doigt qui ne dessine pas peut quand même toucher un cache ou la sélection.
      if (!(e.pointerType === 'touch' && tool === 'lasso' && this.grabSelection(e.pointerId, x, y))) {
        this.gesture = { kind: 'pan', id: e.pointerId, vx: 0, vy: 0, t: performance.now(), armed: this.atBottom() };
      }
      return;
    }
    // Bouton du stylet ou gomme au bout du stylet.
    const barrel = e.pointerType === 'pen' && (e.button === 5 || e.button === 2 || (e.buttons & 32) !== 0 || (e.buttons & 2) !== 0);
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    if (!barrel && tool === 'lasso' && this.grabSelection(e.pointerId, x, y)) return;
    const page = this.pageAt(x, y);
    if (page < 0) {
      this.select(null);
      this.gesture = { kind: 'pan', id: e.pointerId, vx: 0, vy: 0, t: performance.now(), armed: this.atBottom() };
      return;
    }
    const p = this.pagePoint(page, x, y);
    const pageId = this.pages[page]!.id;
    if (!this.elements.has(pageId)) return;
    const base = { id: newId(), stamp: '', pageId, z: Date.now() };
    if (tool !== 'lasso') this.select(null);

    if (barrel || tool === 'eraser') {
      this.hover = { x, y };
      this.gesture = { kind: 'erase', id: e.pointerId, page, before: new Map(), after: new Map() };
      this.erase(p.x, p.y);
    } else if (tool === 'pen' || tool === 'highlighter') {
      const hl = tool === 'highlighter';
      const style = this.settings.pen.style;
      const stroke: StrokeElement = {
        ...base, type: 'stroke', tool: hl ? 'highlighter' : style,
        color: hl ? this.settings.highlighter.color : this.settings.pen.color,
        width: hl ? this.settings.highlighter.width : this.settings.pen.width,
        points: [p.x, p.y, this.pressure(e, 0.6, 0.5, style === 'brush' && !hl)]
      };
      this.gesture = { kind: 'draw', id: e.pointerId, page, stroke, lastT: e.timeStamp, hold: { x, y }, snapped: null, ink: hl ? null : new InkStream(style, stroke.width), tail: [] };
      this.armHold();
      this.drawOverlay();
    } else if (tool === 'shape') {
      const s = this.settings.shape;
      this.gesture = { kind: 'shape', id: e.pointerId, page, shape: { ...base, type: 'shape', shape: s.kind, color: s.color, width: s.width, fill: s.fill, x1: p.x, y1: p.y, x2: p.x, y2: p.y } };
    } else if (tool === 'tape') {
      this.gesture = { kind: 'tape', id: e.pointerId, page, x0: p.x, y0: p.y, tape: { ...base, type: 'tape', color: this.settings.tape.color, x: p.x, y: p.y, w: 0, h: 0 } };
    } else if (tool === 'lasso') {
      this.select(null);
      this.gesture = { kind: 'lasso', id: e.pointerId, page, path: [p.x, p.y] };
    } else if (tool === 'table') {
      if (this.tableAt(page, p.x, p.y)) this.gesture = { kind: 'tap', id: e.pointerId, page, x: p.x, y: p.y };
      else {
        const t = this.settings.table;
        this.gesture = { kind: 'table', id: e.pointerId, page, x0: p.x, y0: p.y, table: { ...base, type: 'table', x: p.x, y: p.y, w: 0, h: 0, rows: t.rows, cols: t.cols, header: t.header, color: t.color } };
      }
    } else if (tool === 'laser') {
      this.gesture = { kind: 'laser', id: e.pointerId };
      this.laser.push({ x, y, t: performance.now(), start: true });
      this.drawOverlaySoon();
    } else if (tool === 'text') {
      this.gesture = { kind: 'tap', id: e.pointerId, page, x: p.x, y: p.y };
    }
  }

  private sawPen(): void {
    if (this.penSeen) return;
    this.penSeen = true;
    try {
      localStorage.setItem(PEN_KEY, '1');
    } catch {
      /* stockage indisponible */
    }
    this.emit();
  }

  private touches(): Pointer[] {
    return [...this.pointers.values()].filter((p) => p.type === 'touch');
  }

  /** Les deux contacts qui pincent : les derniers posés, en écartant ce qui ressemble à une paume (posée, immobile, large). */
  private pinchPair(): Pointer[] {
    const all = this.touches();
    const now = performance.now();
    const fingers = all.filter((p) => p.size <= 48 && !(now - p.t0 > 500 && p.moved < 8));
    return (fingers.length >= 2 ? fingers : all).slice(-2);
  }

  private startPinch(): void {
    const [a, b] = this.pinchPair() as [Pointer, Pointer | undefined];
    if (!a || !b) return;
    const g = this.gesture;
    if (g?.kind === 'pinch' && ((g.a === a.id && g.b === b.id) || (g.a === b.id && g.b === a.id))) return;
    this.cancelGesture();
    this.stopMotion();
    const dist = Math.max(20, Math.hypot(a.sx - b.sx, a.sy - b.sy));
    this.gesture = { kind: 'pinch', a: a.id, b: b.id, dist, start: dist, cx: (a.sx + b.sx) / 2, cy: (a.sy + b.sy) / 2, zooming: false, armed: this.atBottom() };
  }

  /** Pression à enregistrer ; au pinceau, un stylet penché élargit le trait (comme le plat d'un vrai pinceau). */
  private pressure(e: PointerEvent, speed: number, previous: number, brush: boolean): number {
    const p = pressureFor(e.pointerType, e.pressure, speed, previous);
    if (!brush || e.pointerType !== 'pen') return p;
    let altitude = (e as PointerEvent & { altitudeAngle?: number }).altitudeAngle;
    if (altitude === undefined) altitude = Math.PI / 2 - (Math.hypot(e.tiltX || 0, e.tiltY || 0) * Math.PI) / 180;
    return altitude < 1 ? Math.round(Math.min(1, p * (1 + (1 - altitude) * 0.8)) * 100) / 100 : p;
  }

  /** La pointe est sur la sélection (ou une de ses poignées) : on la déplace ou on la redimensionne. */
  private grabSelection(pointerId: number, x: number, y: number): boolean {
    const box = this.selectionBox();
    const s = this.selected();
    if (!box || !s) return false;
    const corners = this.handles(box);
    const hit = corners.findIndex(([hx, hy]) => Math.hypot(x - hx, y - hy) < 22);
    if (hit >= 0) {
      const [ax, ay] = corners[(hit + 2) % 4]!; // le coin opposé ne bouge pas
      const anchor = this.pagePoint(s.page, ax, ay);
      const [hx, hy] = corners[hit]!;
      const h = this.pagePoint(s.page, hx, hy);
      this.gesture = { kind: 'resize', id: pointerId, t: { ox: anchor.x, oy: anchor.y, sx: 1, sy: 1, dx: 0, dy: 0 }, hx: h.x, hy: h.y };
    } else if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
      this.gesture = { kind: 'move', id: pointerId, x, y, t: { ox: 0, oy: 0, sx: 1, sy: 1, dx: 0, dy: 0 } };
    } else return false;
    this.invalidate(this.pages[s.page]!.id);
    this.drawOverlaySoon();
    return true;
  }

  private move(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) this.rect = this.host.getBoundingClientRect();
    const pt = this.local(e);
    // Un stylet qui survole ne compte pas : sinon les doigts seraient ignorés tant qu'on le tient près de l'écran.
    if (e.pointerType === 'pen' && p) this.lastPen = performance.now();
    if (!p) {
      // Survol (souris ou stylet) : l'aperçu de la gomme ou de la pointe.
      const pen = e.pointerType === 'pen';
      if (pen) this.sawPen();
      if (e.pointerType !== 'touch' && (this.settings.tool === 'eraser' || (pen && !e.buttons))) {
        this.hover = pt;
        this.hoverPen = pen;
        this.drawOverlaySoon();
      }
      return;
    }
    const dx = pt.x - p.sx, dy = pt.y - p.sy;
    p.moved += Math.hypot(dx, dy);
    p.sx = pt.x;
    p.sy = pt.y;
    if (p.type === 'touch') this.fingers.moved = Math.max(this.fingers.moved, Math.hypot(pt.x - p.x0, pt.y - p.y0));
    const g = this.gesture;
    if (!g) return;
    if (g.kind === 'pinch') {
      const a = this.pointers.get(g.a), b = this.pointers.get(g.b);
      if (!a || !b) return;
      const dist = Math.max(20, Math.hypot(a.sx - b.sx, a.sy - b.sy));
      const cx = (a.sx + b.sx) / 2, cy = (a.sy + b.sy) / 2;
      // Deux doigts qui glissent sans s'écarter : on fait défiler sans que le zoom tremble. La marge tient compte du fait que
      // le navigateur annonce les deux doigts l'un après l'autre : un instant, l'écart semble changer.
      if (!g.zooming && Math.abs(dist - g.start) > 22) g.zooming = true;
      // Un vrai pincement, même petit, n'est pas un « toucher à deux doigts » (qui annule).
      if (Math.abs(dist - g.start) > 10) this.fingers.moved = Math.max(this.fingers.moved, 100);
      if (!g.zooming) this.drag(cx - g.cx, cy - g.cy, g.armed);
      else {
        const z0 = this.cam.z;
        const wx = this.cam.x + g.cx / z0, wy = this.cam.y + (g.cy + this.pull) / z0;
        const z = Math.max(this.minZoom * 0.8, Math.min(MAX_ZOOM * 1.1, (z0 * dist) / g.dist));
        this.rawPull = 0;
        this.pull = 0;
        // Pendant le geste la page suit les doigts, même un peu hors limites ; elle se replace au lever.
        const slackX = this.width / 2 / z, half = this.maxWidth / 2;
        this.cam = { x: Math.max(-half - slackX, Math.min(half - slackX, wx - cx / z)), y: Math.max(-this.height / 2 / z, Math.min(this.totalHeight - this.height / 2 / z, wy - cy / z)), z };
        this.cameraChanged();
      }
      g.dist = dist;
      g.cx = cx;
      g.cy = cy;
      return;
    }
    if (g.id !== e.pointerId) return;
    if (g.kind === 'tap' && p.moved > 8) {
      this.gesture = { kind: 'pan', id: e.pointerId, vx: 0, vy: 0, t: performance.now(), armed: this.atBottom() };
      return;
    }
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const all = events.length ? events : [e];

    if (g.kind === 'pan') {
      const now = performance.now();
      const dt = Math.max(8, now - g.t);
      g.vx = g.vx * 0.4 + (dx / dt) * 0.6;
      g.vy = g.vy * 0.4 + (dy / dt) * 0.6;
      g.t = now;
      this.drag(dx, dy, g.armed);
    } else if (g.kind === 'draw') this.extend(g, all, e);
    else if (g.kind === 'erase') {
      for (const ev of all) {
        const s = this.local(ev);
        this.hover = s;
        const q = this.pagePoint(g.page, s.x, s.y);
        this.erase(q.x, q.y);
      }
      this.drawOverlaySoon();
    } else if (g.kind === 'lasso') {
      for (const ev of all) {
        const s = this.local(ev);
        const q = this.pagePoint(g.page, s.x, s.y);
        g.path.push(q.x, q.y);
      }
      this.drawOverlaySoon();
    } else if (g.kind === 'shape') {
      const q = this.pagePoint(g.page, pt.x, pt.y);
      let x2 = q.x, y2 = q.y;
      if (e.shiftKey) {
        const w = x2 - g.shape.x1, h = y2 - g.shape.y1;
        if (g.shape.shape === 'line' || g.shape.shape === 'arrow') {
          const a = Math.round(Math.atan2(h, w) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(w, h);
          x2 = round(g.shape.x1 + len * Math.cos(a));
          y2 = round(g.shape.y1 + len * Math.sin(a));
        } else {
          const m = Math.max(Math.abs(w), Math.abs(h));
          x2 = g.shape.x1 + Math.sign(w || 1) * m;
          y2 = g.shape.y1 + Math.sign(h || 1) * m;
        }
      }
      g.shape = { ...g.shape, x2, y2 };
      this.drawOverlaySoon();
    } else if (g.kind === 'tape') {
      const q = this.pagePoint(g.page, pt.x, pt.y);
      const b = boxFromCorners(g.x0, g.y0, q.x, q.y);
      g.tape = { ...g.tape, x: b.x, y: b.y, w: b.w, h: b.h };
      this.drawOverlaySoon();
    } else if (g.kind === 'table') {
      const q = this.pagePoint(g.page, pt.x, pt.y);
      const b = boxFromCorners(g.x0, g.y0, q.x, q.y);
      g.table = { ...g.table, x: b.x, y: b.y, w: b.w, h: b.h };
      this.drawOverlaySoon();
    } else if (g.kind === 'move') {
      g.t = { ...g.t, dx: round((pt.x - g.x) / this.cam.z), dy: round((pt.y - g.y) / this.cam.z) };
      this.drawOverlaySoon();
      this.emit();
    } else if (g.kind === 'resize') {
      const s = this.selected();
      if (!s) return;
      const q = this.pagePoint(s.page, pt.x, pt.y);
      const fx = Math.abs(g.hx - g.t.ox) < 1 ? 1 : (q.x - g.t.ox) / (g.hx - g.t.ox);
      const fy = Math.abs(g.hy - g.t.oy) < 1 ? 1 : (q.y - g.t.oy) / (g.hy - g.t.oy);
      // Proportions gardées, sauf avec Maj.
      const u = Math.max(0.1, (fx + fy) / 2);
      g.t = { ...g.t, sx: e.shiftKey ? Math.max(0.1, fx) : u, sy: e.shiftKey ? Math.max(0.1, fy) : u };
      this.drawOverlaySoon();
      this.emit();
    } else if (g.kind === 'laser') {
      this.laser.push({ x: pt.x, y: pt.y, t: performance.now() });
      this.drawOverlaySoon();
    }
  }

  private armHold(): void {
    clearTimeout(this.holdTimer);
    this.holdTimer = window.setTimeout(() => this.snap(), HOLD_MS);
  }

  /** La pointe est restée immobile en fin de trait : on propose la forme propre. */
  private snap(): void {
    const g = this.gesture;
    if (g?.kind !== 'draw' || g.snapped || !this.settings.holdShape) return;
    const found = recognize(g.stroke.points);
    if (!found) return;
    const hl = g.stroke.tool === 'highlighter';
    if (hl && found.shape !== 'line') return;
    if (hl) {
      g.stroke = { ...g.stroke, points: [found.x1, found.y1, 0.5, found.x2, found.y2, 0.5] };
      this.drawOverlaySoon();
      return;
    }
    g.snapped = { id: g.stroke.id, stamp: '', pageId: g.stroke.pageId, z: g.stroke.z, type: 'shape', color: g.stroke.color, width: g.stroke.width, ...found };
    this.clearLive();
    this.drawOverlay();
  }

  private extend(g: Extract<Gesture, { kind: 'draw' }>, events: PointerEvent[], e: PointerEvent): void {
    const pts = g.stroke.points;
    const brush = g.stroke.tool === 'brush';
    let added = false;
    for (const ev of events) {
      const s = this.local(ev);
      if (g.hold && Math.hypot(s.x - g.hold.x, s.y - g.hold.y) > 4) {
        g.hold = { x: s.x, y: s.y };
        this.armHold();
        if (g.snapped) {
          g.snapped = null;
          this.redrawLive();
        }
      }
      if (g.snapped) continue;
      const q = this.pagePoint(g.page, s.x, s.y);
      const n = pts.length;
      const lx = pts[n - 3]!, ly = pts[n - 2]!;
      // Léger lissage de la main, sans traîner derrière la pointe.
      const x = round(lx + (q.x - lx) * 0.75), y = round(ly + (q.y - ly) * 0.75);
      const d = Math.hypot(x - lx, y - ly);
      if (d * this.cam.z < 0.8) continue;
      const speed = (d * this.cam.z) / Math.max(4, ev.timeStamp - g.lastT);
      g.lastT = ev.timeStamp;
      pts.push(x, y, this.pressure(ev, speed, pts[n - 1]!, brush));
      added = true;
    }
    // Un peu d'avance sur la pointe (quand le navigateur sait la prévoir) : l'encre colle au stylet.
    g.tail = [];
    if (g.ink && !g.snapped && e.pointerType === 'pen' && typeof e.getPredictedEvents === 'function') {
      for (const ev of e.getPredictedEvents().slice(0, 2)) {
        const s = this.local(ev);
        const q = this.pagePoint(g.page, s.x, s.y);
        g.tail.push(q.x, q.y, pts[pts.length - 1]!);
      }
    }
    if (added) {
      // Un nouvel objet : le contour mis en cache ne correspond plus.
      g.stroke = { ...g.stroke };
      this.inkLive();
      this.drawOverlay();
    }
  }

  private erase(x: number, y: number): void {
    const g = this.gesture;
    if (g?.kind !== 'erase') return;
    const pageId = this.pages[g.page]!.id;
    const list = this.elements.get(pageId);
    if (!list) return;
    const { size, mode, highlighterOnly } = this.settings.eraser;
    let dirty = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const el = list[i]!;
      // La gomme n'enlève ni le texte, ni les images, ni les tableaux (le lasso s'en charge).
      if (el.type === 'text' || el.type === 'image' || el.type === 'table') continue;
      if (highlighterOnly && !(el.type === 'stroke' && el.tool === 'highlighter')) continue;
      const forget = () => {
        if (!g.before.has(el.id) && !g.after.has(el.id)) g.before.set(el.id, el);
        if (g.before.has(el.id)) g.after.set(el.id, null);
        else g.after.delete(el.id); // un morceau né pendant ce geste
        list.splice(i, 1);
        dirty = true;
      };
      if (mode === 'precise' && el.type === 'stroke') {
        const parts = splitStroke(el, x, y, size);
        if (!parts) continue;
        forget();
        for (const points of parts) {
          const piece: StrokeElement = { ...el, id: newId(), points };
          g.after.set(piece.id, piece);
          list.splice(i, 0, piece);
        }
      } else if (hitElement(el, x, y, size)) forget();
    }
    if (dirty) this.invalidate(pageId);
  }

  private up(e: PointerEvent, cancelled: boolean): void {
    if (e.pointerId === this.penDown) {
      this.penDown = null;
      this.lastPen = performance.now();
    }
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    const g = this.gesture;

    if (p.type === 'touch' && !this.touches().length && !cancelled) {
      // Toucher à deux doigts : annuler ; à trois doigts : rétablir.
      const quick = performance.now() - this.fingers.t0 < 320 && this.fingers.moved < 14;
      const n = this.fingers.max;
      this.fingers = { max: 0, t0: 0, moved: 0 };
      if (quick && (n === 2 || n === 3)) {
        this.gesture = null;
        this.rawPull = 0;
        this.pull = 0;
        this.clamp();
        this.requestDraw();
        void (n === 2 ? this.undo() : this.redo());
        return;
      }
    }
    if (!g) return;
    if (g.kind === 'pinch') {
      if (e.pointerId !== g.a && e.pointerId !== g.b) return;
      const rest = this.pointers.get(e.pointerId === g.a ? g.b : g.a);
      // Le doigt resté posé continue à faire défiler ; la page se replace quand il se lève aussi.
      if (rest) this.gesture = { kind: 'pan', id: rest.id, vx: 0, vy: 0, t: performance.now(), settle: true, armed: g.armed };
      else {
        this.gesture = null;
        if (!this.releasePull()) this.settle(g.cx, g.cy);
      }
      return;
    }
    if (g.id !== e.pointerId) return;
    clearTimeout(this.holdTimer);
    if (cancelled) {
      this.cancelGesture();
      return;
    }
    this.gesture = null;
    const tap = p.moved < 6 && performance.now() - p.t0 < 350;
    // Deux touchers brefs au même endroit avec un doigt qui ne dessine pas : grossir, puis revenir.
    if (tap && p.type === 'touch' && g.kind === 'pan' && !g.settle) {
      const now = performance.now();
      const twice = this.lastTap && now - this.lastTap.t < 350 && Math.hypot(p.sx - this.lastTap.x, p.sy - this.lastTap.y) < 40;
      this.lastTap = twice ? null : { t: now, x: p.sx, y: p.sy };
      if (twice) {
        this.toggleZoom(p.sx, p.sy);
        return;
      }
    }
    if (tap && this.tapTape(p, g)) {
      this.drawOverlaySoon();
      return;
    }

    if (g.kind === 'draw') {
      let el: Element = g.snapped ?? g.stroke;
      if (el.type === 'stroke' && el.tool === 'highlighter' && this.settings.highlighter.straight && el.points.length > 3) {
        const n = el.points.length;
        el = { ...el, points: [el.points[0]!, el.points[1]!, 0.5, el.points[n - 3]!, el.points[n - 2]!, 0.5] };
      }
      const scrubbed = el.type === 'stroke' && el.tool !== 'highlighter' && this.settings.scribble ? scratched(el.points, this.elements.get(el.pageId) ?? []) : [];
      if (scrubbed.length) {
        void this.write(scrubbed.map((x) => ({ kind: 'elements', rec: { ...x, deleted: true } })));
        this.invalidate(el.pageId);
      } else this.add(g.page, el);
      // La page d'abord, l'encre provisoire ensuite : le trait ne clignote pas.
      this.draw();
      this.clearLive();
      this.drawOverlay();
    } else if (g.kind === 'shape') {
      if (Math.hypot(g.shape.x2 - g.shape.x1, g.shape.y2 - g.shape.y1) > 6) this.add(g.page, g.shape);
      this.drawOverlaySoon();
    } else if (g.kind === 'tape') {
      const t = { ...g.tape };
      if (t.w > 12) {
        // Un geste presque horizontal : un ruban à la hauteur d'une ligne.
        if (t.h < 22) {
          t.y = round(t.y + t.h / 2 - 20);
          t.h = 40;
        }
        this.add(g.page, t);
      }
      this.drawOverlaySoon();
    } else if (g.kind === 'table') {
      const page = this.pages[g.page]!;
      let { x, y, w, h } = g.table;
      const { rows, cols } = g.table;
      // Un simple toucher : un tableau à la bonne taille, là où on a touché.
      if (w < 40 && h < 30) {
        w = Math.min(page.w - 80, cols * 190);
        h = rows * 56;
        x = Math.max(20, Math.min(page.w - w - 20, x - w / 2));
      }
      w = Math.max(w, cols * 40);
      h = Math.max(h, rows * 30);
      this.add(g.page, { ...g.table, x: round(Math.min(x, page.w - w)), y: round(Math.min(y, page.h - h)), w: round(w), h: round(h) });
      this.drawOverlaySoon();
    } else if (g.kind === 'erase') {
      const changes: Change[] = [];
      for (const [id, after] of g.after) changes.push({ kind: 'elements', rec: after ?? { ...g.before.get(id)!, deleted: true } });
      if (changes.length) {
        // `erase` a déjà mis à jour la liste affichée ; `write` la retrouve telle quelle.
        void this.write(changes);
      }
      if (e.pointerType === 'touch') this.hover = null;
      this.drawOverlaySoon();
    } else if (g.kind === 'lasso') {
      const pageId = this.pages[g.page]!.id;
      const list = this.elements.get(pageId) ?? [];
      let hits = g.path.length >= 6 && !tap ? list.filter((el) => inLasso(el, g.path)) : [];
      if (tap) {
        const top = [...list].reverse().find((el) => hitElement(el, g.path[0]!, g.path[1]!, 8 / this.cam.z));
        hits = top ? [top] : [];
      }
      this.select({ page: pageId, ids: new Set(hits.map((h) => h.id)) });
      this.drawOverlaySoon();
    } else if (g.kind === 'move' || g.kind === 'resize') {
      const s = this.selected();
      const t = g.t;
      if (s && (t.dx || t.dy || t.sx !== 1 || t.sy !== 1)) this.change((el) => transformElement(el, t));
      else if (s && tap && s.list.length === 1 && s.list[0]!.type === 'text') this.editSelectedText();
      if (s) this.invalidate(this.pages[s.page]!.id);
      this.drawOverlaySoon();
    } else if (g.kind === 'tap') {
      if (!tap) return;
      if (g.page < 0) void this.addPage();
      else {
        const list = this.elements.get(this.pages[g.page]!.id) ?? [];
        const hit = [...list].reverse().find((el): el is TextElement => el.type === 'text' && hitElement(el, g.x, g.y, 6));
        const table = hit ? undefined : this.tableAt(g.page, g.x, g.y);
        if (table) this.editCell(g.page, table, g.x, g.y);
        else this.openEditor(hit ?? this.newText(g.page, g.x, g.y), !hit);
      }
    } else if (g.kind === 'pan') {
      if (!this.releasePull()) {
        if (g.settle) this.settle(p.sx, p.sy);
        else this.startFling(g.vx, g.vy, performance.now() - g.t);
      }
      this.emit();
    }
  }

  /** Un toucher bref sur un cache le soulève (ou le repose), quel que soit l'outil. */
  private tapTape(p: Pointer, g: Gesture): boolean {
    if (g.kind !== 'draw' && g.kind !== 'tape' && g.kind !== 'pan' && g.kind !== 'tap' && g.kind !== 'shape') return false;
    const page = this.pageAt(p.sx, p.sy);
    if (page < 0) return false;
    const q = this.pagePoint(page, p.sx, p.sy);
    const list = this.elements.get(this.pages[page]!.id) ?? [];
    const tape = [...list].reverse().find((el) => el.type === 'tape' && boxesTouch(bounds(el), { x: q.x, y: q.y, w: 0, h: 0 }));
    if (!tape) return false;
    if (this.revealed.has(tape.id)) this.revealed.delete(tape.id);
    else this.revealed.add(tape.id);
    this.invalidate(this.pages[page]!.id);
    return true;
  }

  /** Découvre ou recouvre tous les caches. */
  toggleTapes(show: boolean): void {
    for (const [pageId, list] of this.elements) {
      const tapes = list.filter((e) => e.type === 'tape');
      if (!tapes.length) continue;
      for (const t of tapes) {
        if (show) this.revealed.add(t.id);
        else this.revealed.delete(t.id);
      }
      this.invalidate(pageId);
    }
  }

  private cancelGesture(): void {
    const g = this.gesture;
    this.gesture = null;
    clearTimeout(this.holdTimer);
    if (g?.kind === 'draw') this.clearLive();
    if (g?.kind === 'pan' && this.pull) this.animateTo(this.clamped(this.cam));
    if (g?.kind === 'erase') {
      const pageId = this.pages[g.page]!.id;
      void this.store.elements(pageId).then((l) => {
        this.elements.set(pageId, l);
        this.invalidate(pageId);
      });
    }
    if (g?.kind === 'move' || g?.kind === 'resize') {
      const s = this.selected();
      if (s) this.invalidate(this.pages[s.page]!.id);
    }
    this.drawOverlaySoon();
  }

  private startFling(vx: number, vy: number, idle: number): void {
    if (idle > 80 || Math.hypot(vx, vy) < 0.25) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(40, now - last);
      last = now;
      this.pan(vx * dt, vy * dt);
      const k = Math.exp(-dt / 380);
      vx *= k;
      vy *= k;
      if (Math.hypot(vx, vy) > 0.03 && !this.destroyed) this.fling = requestAnimationFrame(step);
    };
    this.fling = requestAnimationFrame(step);
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    this.stopMotion();
    this.rect = this.host.getBoundingClientRect();
    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? this.height : 1;
    if (e.ctrlKey || e.metaKey) {
      const { x, y } = this.local(e);
      this.zoomAt(Math.exp((-e.deltaY * unit) / (Math.abs(e.deltaY * unit) > 50 ? 500 : 100)), x, y);
    } else if (e.shiftKey && !e.deltaX) this.pan(-e.deltaY * unit, 0);
    else this.pan(-e.deltaX * unit, -e.deltaY * unit);
  }

  destroy(): void {
    this.finishText();
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.overFrame);
    cancelAnimationFrame(this.stateFrame);
    cancelAnimationFrame(this.fling);
    clearTimeout(this.settleTimer);
    clearTimeout(this.holdTimer);
    clearTimeout(this.pdfVersionTimer);
    for (const fn of this.cleanup) fn();
    for (const c of this.caches.values()) c.canvas.width = 0;
    this.media.onReady = () => undefined;
    this.base.remove();
    this.live.remove();
    this.over.remove();
  }
}
