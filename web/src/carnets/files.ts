/** Entrées et sorties de fichiers : importer un PDF, exporter en PDF ou en image, enregistrer ou partager un fichier. */
import { loadLib } from '../pdfjs';
import type { Media } from './media';
import { writePdf, type ImagePage } from './pdfWriter';
import { pageToCanvas } from './render';
import type { CarnetStore, Change } from './store';
import { PAGE_H, PAGE_W, type Element, type Page } from './types';
import { newId } from './ids';

const MAX_PDF_BYTES = 150 * 1024 * 1024;
const MAX_PDF_PAGES = 600;

export type Progress = (done: number, total: number) => void;

/**
 * Range le PDF sur l'appareil et crée une page par page du PDF, à annoter. Sans `into`, dans un nouveau carnet ;
 * avec, à la suite de la page `after`.
 */
export async function importPdf(store: CarnetStore, data: ArrayBuffer, name: string, opts: { parentId?: string | null; into?: { notebookId: string; after: number } } = {}, progress: Progress = () => undefined): Promise<string> {
  if (data.byteLength > MAX_PDF_BYTES) throw new Error('Ce PDF dépasse 150 Mo.');
  const lib = await loadLib();
  let doc: import('pdfjs-dist').PDFDocumentProxy;
  try {
    doc = await lib.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
  } catch (e) {
    throw new Error((e as Error).name === 'PasswordException' ? 'Ce PDF est protégé par un mot de passe.' : 'Ce fichier n’est pas un PDF lisible.');
  }
  if (doc.numPages > MAX_PDF_PAGES) throw new Error(`Ce PDF a ${doc.numPages} pages : ${MAX_PDF_PAGES} au maximum.`);
  const asset = await store.putAsset(data, 'application/pdf');

  const changes: Change[] = [];
  let notebookId = opts.into?.notebookId;
  let order = 1;
  let step = 1;
  if (opts.into) {
    const pages = await store.pages(opts.into.notebookId);
    const prev = pages[opts.into.after], next = pages[opts.into.after + 1];
    order = prev ? prev.order : 0;
    step = next ? (next.order - order) / (doc.numPages + 1) : 1;
    order += step;
  } else {
    notebookId = newId();
    changes.push({ kind: 'notebooks', rec: { id: notebookId, stamp: '', type: 'notebook', parentId: opts.parentId ?? null, name, color: '#334155', paper: 'blank', paperColor: 'white', landscape: false, createdAt: Date.now(), trashedAt: null } });
  }
  for (let n = 1; n <= doc.numPages; n++) {
    progress(n - 1, doc.numPages);
    const p = await doc.getPage(n);
    const v = p.getViewport({ scale: 1 });
    const w = v.width > v.height ? PAGE_H : PAGE_W;
    let text = '';
    try {
      text = (await p.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ').replace(/\s+/g, ' ').slice(0, 4000);
    } catch {
      /* page sans texte lisible : pas de recherche dessus */
    }
    const page: Page = { id: newId(), stamp: '', notebookId: notebookId!, order, paper: 'blank', paperColor: 'white', w, h: Math.round((w * v.height) / v.width), pdf: { asset, page: n }, createdAt: Date.now(), ...(text ? { pdfText: text } : {}) };
    changes.push({ kind: 'pages', rec: page });
    order += step;
  }
  await doc.destroy();
  await store.commit(changes);
  progress(changes.length, changes.length);
  return notebookId!;
}

const jpegOf = (canvas: HTMLCanvasElement, quality = 0.9): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('La page est trop grande pour être exportée.'))), 'image/jpeg', quality));

export async function exportPdf(store: CarnetStore, media: Media, pages: Page[], revealed: Set<string> | undefined, progress: Progress = () => undefined): Promise<Blob> {
  const out: ImagePage[] = [];
  for (const [i, page] of pages.entries()) {
    progress(i, pages.length);
    const elements: Element[] = await store.elements(page.id);
    const scale = Math.min(2.2, Math.sqrt(7_000_000 / (page.w * page.h)));
    const canvas = await pageToCanvas(page, elements, media, scale, revealed);
    const jpeg = new Uint8Array(await (await jpegOf(canvas)).arrayBuffer());
    // 1000 unités = la largeur d'un A4 (595 points).
    out.push({ jpeg, px: canvas.width, py: canvas.height, w: page.w * 0.595, h: page.h * 0.595 });
    canvas.width = 0;
  }
  progress(pages.length, pages.length);
  return new Blob([writePdf(out)], { type: 'application/pdf' });
}

export async function exportPng(media: Media, page: Page, elements: Element[], revealed?: Set<string>): Promise<Blob> {
  const canvas = await pageToCanvas(page, elements, media, Math.min(2.2, Math.sqrt(8_000_000 / (page.w * page.h))), revealed);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Export impossible.'))), 'image/png'));
}

export const safeName = (name: string): string => name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'carnet';

export function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** La feuille de partage du système (AirDrop, Bluetooth, Partage à proximité…), quand le navigateur la propose pour ce fichier. */
export function canShare(blob: Blob, filename: string): boolean {
  if (typeof navigator.share !== 'function' || !navigator.canShare) return false;
  return navigator.canShare({ files: [new File([blob], filename, { type: blob.type })] });
}
export async function share(blob: Blob, filename: string): Promise<void> {
  await navigator.share({ files: [new File([blob], filename, { type: blob.type })] });
}
