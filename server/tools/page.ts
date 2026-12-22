/**
 * npm run page -w server -- <matière> <fragment-de-nom-de-fichier> [page[-fin]]
 * Affiche le texte extrait d'une page de PDF (pour choisir des citations exactes).
 * Sans page : liste les pages avec leur première ligne.
 */
import { readCache } from '../src/sources/cache.ts';

const [subject, frag, pageArg] = process.argv.slice(2);
if (!subject || !frag) {
  console.log('usage : page <matière> <fragment-du-fichier> [page[-fin]]');
  process.exit(2);
}
const cache = readCache(subject);
if (!cache) {
  console.log(`pas de cache pour « ${subject} » : lancer npm run ingest`);
  process.exit(1);
}
const matches = Object.keys(cache.files).filter((f) => f.toLowerCase().includes(frag.toLowerCase()));
if (matches.length !== 1) {
  console.log(matches.length ? `ambigu :\n${matches.join('\n')}` : `aucun fichier ne contient « ${frag} » :\n${Object.keys(cache.files).join('\n')}`);
  process.exit(1);
}
const file = matches[0]!;
const pages = cache.files[file]!.pages;
if (!pageArg) {
  console.log(`${file} — ${pages.length} pages`);
  pages.forEach((t, i) => console.log(`${String(i + 1).padStart(3)}  ${t.split('\n').find((l) => l.trim().length > 2)?.slice(0, 90) ?? '(vide)'}`));
} else {
  const [a, b] = pageArg.split('-').map(Number);
  for (let p = a!; p <= (b ?? a!); p++) console.log(`\n===== ${file} · page ${p}/${pages.length} =====\n${pages[p - 1] ?? '(hors du document)'}`);
}
