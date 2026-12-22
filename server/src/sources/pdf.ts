/**
 * Extraction du texte d'un PDF, page par page, avec pdf.js (sans canvas).
 * Sert à (1) tracer chaque contenu jusqu'à sa page source et (2) vérifier
 * automatiquement que les citations du contenu existent bien dans le cours.
 */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export interface ExtractedPdf {
  sha256: string;
  bytes: number;
  pageCount: number;
  /** pages[i] = texte de la page i+1, espaces normalisés, lignes séparées par \n. */
  pages: string[];
}

interface TextItem {
  str: string;
  transform: number[];
  hasEOL?: boolean;
}

export async function extractPdf(file: string): Promise<ExtractedPdf> {
  const buf = await readFile(file);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  // Import tardif : pdf.js est lourd et inutile hors outils d'ingestion.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buf),
    useSystemFonts: true,
    isEvalSupported: false,
    verbosity: 0
  }).promise;

  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let out = '';
    let lastY: number | null = null;
    for (const it of content.items as TextItem[]) {
      if (typeof it.str !== 'string') continue;
      const y = it.transform?.[5] ?? 0;
      if (lastY !== null && Math.abs(y - lastY) > 3) out += '\n';
      else if (out && !out.endsWith(' ') && !out.endsWith('\n') && it.str && !it.str.startsWith(' ')) out += ' ';
      out += it.str;
      lastY = y;
    }
    pages.push(out.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim());
    page.cleanup();
  }
  await doc.destroy();
  return { sha256, bytes: buf.length, pageCount: pages.length, pages };
}

export { normalizeForMatch, quoteFound } from './match.ts';
