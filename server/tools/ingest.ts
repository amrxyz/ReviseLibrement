/**
 * npm run ingest [matière…]
 * Lit les PDF du dossier SOURCES_DIR (jamais modifié), en extrait le texte page par page
 * dans data/cache, et dresse l'inventaire : nouveaux fichiers, fichiers modifiés,
 * doublons, pages sans texte, et ce que le contenu publié cite déjà.
 */
import { statSync } from 'node:fs';
import { config } from '../src/config.ts';
import { loadCatalog } from '../src/content/catalog.ts';
import { extractPdf } from '../src/sources/pdf.ts';
import { readCache, readManifest, safeSourcePath, walk, writeCache, writeManifest, type Manifest, type SubjectCache } from '../src/sources/cache.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const only = new Set(process.argv.slice(2));
const cat = loadCatalog();
const manifest: Manifest = (only.size ? readManifest() : null) ?? { generatedAt: Date.now(), subjects: {} };
manifest.generatedAt = Date.now();

const cited = new Map<string, Set<string>>();
const note = (subject: string, refs: { file: string }[]) => {
  const set = cited.get(subject) ?? new Set<string>();
  for (const r of refs) set.add(r.file);
  cited.set(subject, set);
};
for (const ch of cat.chapters) {
  for (const s of ch.sections) note(ch.subject, s.src);
  for (const x of [...ch.questions, ...ch.exercises]) note(ch.subject, x.src);
}

console.log(`Sources : ${config.sourcesDir}\n`);

for (const s of cat.subjects) {
  if (only.size && !only.has(s.id)) continue;
  if (!s.sourceDir) {
    console.log(`· ${s.id.padEnd(16)} aucun dossier source (en attente de supports)`);
    continue;
  }
  const base = safeSourcePath(s.sourceDir, '.');
  if (!base || !statSync(base, { throwIfNoEntry: false })?.isDirectory()) {
    console.log(`· ${s.id.padEnd(16)} dossier introuvable : ${s.sourceDir}`);
    continue;
  }
  const skip = s.ignore.map((p) => new RegExp(p, 'i'));
  const all = walk(base).filter((f) => !skip.some((r) => r.test(f)));
  const pdfs = all.filter((f) => f.toLowerCase().endsWith('.pdf'));
  const other = all.filter((f) => !f.toLowerCase().endsWith('.pdf'));
  const cache: SubjectCache = readCache(s.id) ?? { subject: s.id, files: {} };
  // Un fichier passé dans « ignore » sort aussi du cache : l'IA ne doit plus pouvoir le lire.
  for (const rel of Object.keys(cache.files)) if (skip.some((r) => r.test(rel))) delete cache.files[rel];
  const seenSha = new Map<string, string>();
  const files: Manifest['subjects'][string]['files'] = [];
  let fresh = 0, changed = 0, same = 0;

  for (const rel of pdfs) {
    const full = safeSourcePath(s.sourceDir, rel)!;
    const sha = createHash('sha256').update(readFileSync(full)).digest('hex');
    const prev = cache.files[rel];
    if (!prev || prev.sha256 !== sha) {
      try {
        const ex = await extractPdf(full);
        cache.files[rel] = { sha256: ex.sha256, bytes: ex.bytes, pageCount: ex.pageCount, pages: ex.pages, extractedAt: Date.now() };
        prev ? changed++ : fresh++;
      } catch (e) {
        console.log(`  ! ${rel} : extraction impossible (${(e as Error).message})`);
        continue;
      }
    } else same++;
    const c = cache.files[rel]!;
    const low = c.pages.flatMap((t, i) => (t.replace(/\s/g, '').length < 25 ? [i + 1] : []));
    files.push({ path: rel, bytes: c.bytes, pageCount: c.pageCount, sha256: c.sha256, lowTextPages: low, duplicateOf: seenSha.get(c.sha256) ?? null });
    if (!seenSha.has(c.sha256)) seenSha.set(c.sha256, rel);
  }
  for (const k of Object.keys(cache.files)) if (!pdfs.includes(k)) delete cache.files[k];
  writeCache(cache);
  manifest.subjects[s.id] = { sourceDir: s.sourceDir, files, other };

  const refs = cited.get(s.id) ?? new Set<string>();
  const pages = files.reduce((n, f) => n + f.pageCount, 0);
  console.log(`· ${s.id.padEnd(16)} ${String(files.length).padStart(2)} PDF, ${String(pages).padStart(4)} pages  (+${fresh} nouveaux, ~${changed} modifiés, =${same} inchangés)`);
  for (const f of files) {
    const flags = [
      refs.has(f.path) ? 'cité' : 'NON TRAITÉ',
      f.duplicateOf ? `doublon de ${f.duplicateOf}` : '',
      f.lowTextPages.length ? `${f.lowTextPages.length} p. sans texte` : ''
    ].filter(Boolean);
    console.log(`    ${f.path}  [${f.pageCount} p.]  ${flags.join(' · ')}`);
  }
  if (other.length) console.log(`    autres supports non traités : ${other.length} (${[...new Set(other.map((o) => o.split('.').pop()))].join(', ')})`);
}

writeManifest(manifest);
console.log(`\nInventaire écrit : ${config.cacheDir}`);
