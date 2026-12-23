/**
 * Le fichier de sauvegarde (`.carnets`) : un en-tête JSON suivi des fichiers joints (PDF, images), tels quels.
 *
 *   « CARNETS1 » | longueur du JSON (4 octets) | JSON | fichier 1 | fichier 2 | …
 *
 * La restauration n'écrase jamais rien : un carnet absent (ou supprimé) ici revient ; un carnet déjà là est ajouté en copie.
 */
import { newId } from './ids.ts';
import type { CarnetStore, Change } from './store.ts';
import type { Element, Notebook, Page } from './types.ts';

const MAGIC = 'CARNETS1';

interface Manifest {
  version: 1;
  exportedAt: string;
  notebooks: Notebook[];
  pages: Page[];
  elements: Element[];
  assets: { id: string; mime: string; size: number }[];
}

/** `only` : un seul carnet (ou un dossier et son contenu) ; sinon tout, corbeille comprise. */
export async function writeArchive(store: CarnetStore, only?: string): Promise<Blob> {
  const all = await store.notebooks();
  const keep = new Set<string>();
  const add = (id: string) => {
    keep.add(id);
    for (const n of all) if (n.parentId === id) add(n.id);
  };
  if (only) add(only);
  const notebooks = all.filter((n) => !only || keep.has(n.id));
  const manifest: Manifest = { version: 1, exportedAt: new Date().toISOString(), notebooks, pages: [], elements: [], assets: [] };
  const assetIds = new Set<string>();
  for (const n of notebooks) {
    for (const p of await store.pages(n.id)) {
      manifest.pages.push(p);
      if (p.pdf) assetIds.add(p.pdf.asset);
      for (const e of await store.elements(p.id)) {
        manifest.elements.push(e);
        if (e.type === 'image') assetIds.add(e.asset);
      }
    }
  }
  const files: ArrayBuffer[] = [];
  for (const id of assetIds) {
    const a = await store.asset(id);
    if (!a) continue;
    manifest.assets.push({ id: a.id, mime: a.mime, size: a.data.byteLength });
    files.push(a.data);
  }
  const json = new TextEncoder().encode(JSON.stringify(manifest));
  const head = new Uint8Array(12);
  head.set(new TextEncoder().encode(MAGIC));
  new DataView(head.buffer).setUint32(8, json.length);
  return new Blob([head, json, ...files], { type: 'application/x-carnets' });
}

export interface Restored { added: number; restored: number; copied: number }

export async function readArchive(store: CarnetStore, file: ArrayBuffer): Promise<Restored> {
  const bad = () => new Error("Ce fichier n'est pas une sauvegarde de carnets.");
  if (file.byteLength < 12 || new TextDecoder().decode(file.slice(0, 8)) !== MAGIC) throw bad();
  const len = new DataView(file).getUint32(8);
  if (12 + len > file.byteLength) throw new Error('Sauvegarde incomplète : le fichier a été tronqué.');
  let m: Manifest;
  try {
    m = JSON.parse(new TextDecoder().decode(file.slice(12, 12 + len))) as Manifest;
  } catch {
    throw bad();
  }
  if (m.version !== 1 || !Array.isArray(m.notebooks) || !Array.isArray(m.pages) || !Array.isArray(m.elements) || !Array.isArray(m.assets)) throw bad();
  if (12 + len + m.assets.reduce((n, a) => n + a.size, 0) > file.byteLength) throw new Error('Sauvegarde incomplète : le fichier a été tronqué.');

  let offset = 12 + len;
  for (const a of m.assets) {
    if (!(await store.asset(a.id))) await store.putAsset(file.slice(offset, offset + a.size), a.mime, a.id);
    offset += a.size;
  }

  const out: Restored = { added: 0, restored: 0, copied: 0 };
  const known = new Map((await store.backend.getAll<Notebook>('notebooks')).map((n) => [n.id, n]));
  const rename = new Map<string, string>(); // carnets ajoutés en copie
  for (const n of m.notebooks) {
    const mine = known.get(n.id);
    if (!mine) out.added++;
    else if (mine.deleted) out.restored++;
    else {
      rename.set(n.id, newId());
      out.copied++;
    }
  }
  const stamp = new Date(m.exportedAt).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
  const changes: Change[] = [];
  for (const n of m.notebooks) {
    const id = rename.get(n.id);
    const parentId = n.parentId ? rename.get(n.parentId) ?? n.parentId : null;
    changes.push({ kind: 'notebooks', rec: { ...n, id: id ?? n.id, parentId, name: id ? `${n.name} (sauvegarde du ${stamp})` : n.name, deleted: false } });
  }
  const pageIds = new Map<string, string>();
  for (const p of m.pages) {
    const nb = rename.get(p.notebookId);
    if (nb) pageIds.set(p.id, newId());
    changes.push({ kind: 'pages', rec: { ...p, id: pageIds.get(p.id) ?? p.id, notebookId: nb ?? p.notebookId, deleted: false } });
  }
  for (const e of m.elements) {
    const pageId = pageIds.get(e.pageId);
    changes.push({ kind: 'elements', rec: { ...e, id: pageId ? newId() : e.id, pageId: pageId ?? e.pageId, deleted: false } });
  }
  if (changes.length) await store.commit(changes);
  return out;
}
