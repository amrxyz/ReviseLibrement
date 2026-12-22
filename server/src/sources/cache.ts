import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { config } from '../config.ts';

export interface CachedFile {
  sha256: string;
  bytes: number;
  pageCount: number;
  pages: string[];
  extractedAt: number;
}
export interface SubjectCache {
  subject: string;
  files: Record<string, CachedFile>;
}

export interface ManifestFile {
  path: string;
  bytes: number;
  pageCount: number;
  sha256: string;
  /** Pages quasi sans texte (schémas, scans) : le texte extrait y est incomplet, vérifier à l'œil. */
  lowTextPages: number[];
  duplicateOf: string | null;
}
export interface Manifest {
  generatedAt: number;
  subjects: Record<string, { sourceDir: string; files: ManifestFile[]; other: string[] }>;
}

const SKIP = new Set(['.venv', 'node_modules', '.git', 'target', '__pycache__', '.vscode', '.idea']);

/** Liste récursive (chemins relatifs en « / »). */
export function walk(base: string): string[] {
  const out: string[] = [];
  const rec = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name)) continue;
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) rec(full);
      else out.push(relative(base, full).split(sep).join('/'));
    }
  };
  if (existsSync(base)) rec(base);
  return out.sort((a, b) => a.localeCompare(b));
}

const cachePath = (subjectId: string) => join(config.cacheDir, `${subjectId}.json`);

/** Sur Cloudflare : texte des PDF et inventaire précompilés (voir scripts/build-worker-bundle.mjs). */
let bundled: { caches: Record<string, SubjectCache>; manifest: Manifest | null } | null = null;
export function useCacheBundle(b: { caches: Record<string, SubjectCache>; manifest: Manifest | null }): void {
  bundled = b;
}

export function readCache(subjectId: string): SubjectCache | null {
  if (bundled) return bundled.caches[subjectId] ?? null;
  const f = cachePath(subjectId);
  if (!existsSync(f)) return null;
  return JSON.parse(readFileSync(f, 'utf8')) as SubjectCache;
}

export function writeCache(c: SubjectCache): void {
  mkdirSync(config.cacheDir, { recursive: true });
  writeFileSync(cachePath(c.subject), JSON.stringify(c), 'utf8');
}

export function readManifest(): Manifest | null {
  if (bundled) return bundled.manifest;
  const f = join(config.cacheDir, 'manifest.json');
  if (!existsSync(f)) return null;
  return JSON.parse(readFileSync(f, 'utf8')) as Manifest;
}

export function writeManifest(m: Manifest): void {
  mkdirSync(config.cacheDir, { recursive: true });
  writeFileSync(join(config.cacheDir, 'manifest.json'), JSON.stringify(m, null, 2), 'utf8');
}

/** Résout un chemin source en refusant toute sortie du dossier de la matière (anti « ../ »). */
export function safeSourcePath(sourceDir: string, rel: string): string | null {
  const base = resolve(config.sourcesDir, sourceDir);
  const full = resolve(base, rel);
  if (full !== base && !full.startsWith(base + sep)) return null;
  return full;
}
