/** Images et pages de PDF décodées, gardées en mémoire tant qu'elles servent. */
import { loadLib } from '../pdfjs';
import type { CarnetStore } from './store';
import type { Element, Page } from './types';

type PdfDoc = import('pdfjs-dist').PDFDocumentProxy;

interface PdfBitmap { canvas: HTMLCanvasElement; width: number }

/** Au-delà, iOS refuse d'allouer le canvas. */
const MAX_PDF_PIXELS = 7_000_000;
const MAX_PDF_CACHE = 8;

export class Media {
  private images = new Map<string, ImageBitmap | null>();
  private loading = new Map<string, Promise<void>>();
  private docs = new Map<string, Promise<PdfDoc>>();
  private pages = new Map<string, PdfBitmap>();
  private store: CarnetStore;
  /** Quelque chose vient d'être décodé : redessiner. */
  onReady: () => void = () => undefined;

  constructor(store: CarnetStore) {
    this.store = store;
  }

  image(asset: string): ImageBitmap | undefined {
    const hit = this.images.get(asset);
    if (hit === undefined) void this.loadImage(asset);
    return hit ?? undefined;
  }

  private loadImage(asset: string): Promise<void> {
    return this.once(`img:${asset}`, async () => {
      const a = await this.store.asset(asset);
      if (!a) return;
      try {
        this.images.set(asset, await createImageBitmap(new Blob([a.data], { type: a.mime })));
      } catch {
        this.images.set(asset, null); // image illisible : on ne réessaie pas à chaque dessin
      }
      this.onReady();
    });
  }

  /** Le fond d'une page de PDF, à peu près `width` pixels de large ; une version plus petite patiente pendant qu'on calcule. */
  pdfPage(asset: string, page: number, width: number): HTMLCanvasElement | undefined {
    const key = `${asset}#${page}`;
    const hit = this.pages.get(key);
    if (!hit || width > hit.width * 1.25) void this.renderPdf(asset, page, width);
    return hit?.canvas;
  }

  private doc(asset: string): Promise<PdfDoc> {
    let d = this.docs.get(asset);
    if (!d) {
      d = (async () => {
        const a = await this.store.asset(asset);
        if (!a) throw new Error('PDF absent');
        const lib = await loadLib();
        // pdf.js « consomme » le tampon qu'on lui donne : on lui en passe une copie.
        return lib.getDocument({ data: new Uint8Array(a.data.slice(0)) }).promise;
      })();
      this.docs.set(asset, d);
      d.catch(() => this.docs.delete(asset));
    }
    return d;
  }

  private renderPdf(asset: string, page: number, width: number): Promise<void> {
    const key = `${asset}#${page}`;
    return this.once(`pdf:${key}`, async () => {
      try {
        const p = await (await this.doc(asset)).getPage(page);
        const base = p.getViewport({ scale: 1 });
        const scale = Math.min(width / base.width, Math.sqrt(MAX_PDF_PIXELS / (base.width * base.height)));
        const viewport = p.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await p.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
        this.pages.delete(key);
        this.pages.set(key, { canvas, width: Math.max(canvas.width, width) });
        while (this.pages.size > MAX_PDF_CACHE) {
          const oldest = this.pages.keys().next().value as string;
          this.pages.delete(oldest);
        }
        this.onReady();
      } catch (e) {
        console.warn('PDF illisible', e);
      }
    });
  }

  private once(key: string, run: () => Promise<void>): Promise<void> {
    let p = this.loading.get(key);
    if (!p) {
      p = run().finally(() => this.loading.delete(key));
      this.loading.set(key, p);
    }
    return p;
  }

  /** Attend que tout ce qu'une page affiche soit décodé (miniature, export). */
  async ready(page: Page, elements: Element[], width: number): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const e of elements) if (e.type === 'image' && !this.images.has(e.asset)) waits.push(this.loadImage(e.asset));
    if (page.pdf) {
      const hit = this.pages.get(`${page.pdf.asset}#${page.pdf.page}`);
      if (!hit || width > hit.width * 1.25) waits.push(this.renderPdf(page.pdf.asset, page.pdf.page, width));
    }
    await Promise.all(waits);
  }

  dispose(): void {
    for (const b of this.images.values()) b?.close();
    for (const d of this.docs.values()) void d.then((doc) => doc.destroy()).catch(() => undefined);
    this.images.clear();
    this.docs.clear();
    this.pages.clear();
  }
}
