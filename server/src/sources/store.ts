/**
 * D'où viennent les PDF servis aux étudiants : du disque (Node, Docker) ou des fichiers statiques du déploiement (Cloudflare).
 * Dans les deux cas : seul un fichier .pdf situé sous le dossier de sa matière peut être demandé.
 */
import { createReadStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { safeSourcePath } from './cache.ts';

export interface PdfStore {
  /** Réponse HTTP complète (200, ou 206 si `range` est fourni), ou null si le fichier n'existe pas. */
  serve(sourceDir: string, rel: string, range: string | undefined): Promise<Response | null>;
}

const HEADERS = { 'content-type': 'application/pdf', 'content-disposition': 'inline', 'cache-control': 'private, max-age=3600', 'accept-ranges': 'bytes' };

const diskStore: PdfStore = {
  async serve(sourceDir, rel) {
    const full = safeSourcePath(sourceDir, rel);
    const st = full ? statSync(full, { throwIfNoEntry: false }) : undefined;
    if (!full || !st?.isFile()) return null;
    return new Response(Readable.toWeb(createReadStream(full)) as unknown as ReadableStream, { headers: { ...HEADERS, 'content-length': String(st.size) } });
  }
};

/** Clé d'objet = « dossier de la matière/chemin relatif », comme sur le disque ; « .. » refusé. */
export function assetKey(sourceDir: string, rel: string): string | null {
  const parts = rel.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..' || p.includes('\\'))) return null;
  return [sourceDir, ...parts].map(encodeURIComponent).join('/');
}

/**
 * Cloudflare : les PDF sont rangés dans les fichiers statiques du déploiement, sous /_pdf/. Le Worker
 * refuse ce chemin à tout visiteur (voir worker.ts) ; seule l'API, une fois la session vérifiée, le lit
 * par la liaison ASSETS. Un chemin absent retombe sur index.html (mode application monopage) : on exige
 * donc un contenu PDF.
 */
export function assetsStore(assets: { fetch(req: Request): Promise<Response> }): PdfStore {
  return {
    async serve(sourceDir, rel, range) {
      const key = assetKey(sourceDir, rel);
      if (!key) return null;
      const res = await assets.fetch(new Request(`https://assets.local/_pdf/${key}`, { headers: range ? { range } : {} }));
      if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('application/pdf')) return null;
      const headers = new Headers(HEADERS);
      const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
      if (m && (m[1] || m[2]) && res.status === 200) {
        // Les assets ne découpent pas toujours eux-mêmes : on le fait (un PDF pèse quelques Mo au plus).
        const buf = await res.arrayBuffer();
        const size = buf.byteLength;
        const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
        const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
        if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
        headers.set('content-length', String(end - start + 1));
        headers.set('content-range', `bytes ${start}-${end}/${size}`);
        return new Response(buf.slice(start, end + 1), { status: 206, headers });
      }
      for (const h of ['content-length', 'content-range']) {
        const v = res.headers.get(h);
        if (v) headers.set(h, v);
      }
      return new Response(res.body, { status: res.status, headers });
    }
  };
}

let store: PdfStore = diskStore;
export const useAssets = (assets: { fetch(req: Request): Promise<Response> }): void => { store = assetsStore(assets); };
export const pdfStore = (): PdfStore => store;
