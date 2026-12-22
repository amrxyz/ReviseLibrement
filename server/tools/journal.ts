/**
 * npm run journal
 * Complète le journal des ajouts (content/journal/ajouts.yaml) : tout contenu qu'il ne connaît pas encore est daté
 * d'aujourd'hui, et la rubrique « Nouveautés » du Relevé l'annonce. Lancé automatiquement avant chaque mise en ligne.
 *
 *   node tools/journal.ts --depuis <bundle.json>   (une seule fois) démarre le journal : ce que contient ce paquet
 *                                                   publié est considéré comme déjà là.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse, stringify } from 'yaml';
import { config } from '../src/config.ts';
import { loadCatalog, useContentBundle } from '../src/content/catalog.ts';
import { contentKeys, recordNew, type Journal } from '../src/content/journal.ts';

const file = join(config.contentDir, 'journal', 'ajouts.yaml');
const HEADER = '# Journal des ajouts, tenu par « npm run journal » (lancé avant chaque mise en ligne) : ne pas trier à la main.\n';
const args = process.argv.slice(2);
const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

let journal: Journal;
const from = args[0] === '--depuis' ? args[1] : undefined;
if (from) {
  if (existsSync(file)) throw new Error(`${file} existe déjà : « --depuis » ne sert qu'à le démarrer.`);
  const published = JSON.parse(readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), from), 'utf8')) as { content: Record<string, unknown> };
  useContentBundle(published.content);
  journal = { avant: contentKeys(loadCatalog()).sort(), ajouts: {} };
  useContentBundle(null);
} else {
  if (!existsSync(file)) throw new Error(`${file} est absent : démarre-le avec « --depuis <bundle.json publié> ».`);
  const raw = parse(readFileSync(file, 'utf8')) as Partial<Journal> | null;
  journal = { avant: raw?.avant ?? [], ajouts: raw?.ajouts ?? {} };
}

const cat = loadCatalog();
// Un contenu en erreur serait absent du catalogue : on ne date rien tant qu'il n'est pas sain.
if (cat.problems.length) throw new Error(`Contenu invalide, journal inchangé :\n  ${cat.problems.slice(0, 5).join('\n  ')}`);
const fresh = recordNew(journal, contentKeys(cat), today);
if (fresh.length || from) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, HEADER + stringify(journal, { lineWidth: 0 }));
}
console.log(fresh.length ? `journal : ${fresh.length} ajout(s) daté(s) du ${today}` : 'journal : rien de nouveau');
