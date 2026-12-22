// Copie les PDF déclarés par les matières (sourceDir) dans web/dist/_pdf/, après `npm run build`, pour le déploiement
// Cloudflare. Le Worker interdit /_pdf/* aux visiteurs : ils ne sortent que par l'API. Ne publie que des documents
// que tu as le droit de diffuser. Sans dossier de PDF, il n'y a rien à faire.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'web', 'dist');
const { parse } = createRequire(join(root, 'server', 'package.json'))('yaml');
if (!existsSync(join(dist, 'index.html'))) { console.error('web/dist est vide : lance « npm run build » avant.'); process.exit(1); }

const envText = existsSync(join(root, '.env')) ? readFileSync(join(root, '.env'), 'utf8') : '';
const sourcesDir = resolve(process.env.SOURCES_DIR ?? envText.match(/^SOURCES_DIR=(.*)$/m)?.[1]?.trim() ?? join(root, 'sources'));
if (!existsSync(sourcesDir)) { console.log('Aucun dossier de PDF : rien à publier.'); process.exit(0); }

const out = join(dist, '_pdf');
rmSync(out, { recursive: true, force: true });
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

const LIMIT = 24 * 1024 * 1024; // marge sous les 25 Mio de Cloudflare

let count = 0, bytes = 0;
for (const f of readdirSync(join(root, 'content', 'subjects')).filter((n) => n.endsWith('.yaml'))) {
  // Lu comme le fait le site : « ignore » (fichiers à ne jamais publier) peut tenir sur plusieurs lignes.
  const subject = parse(readFileSync(join(root, 'content', 'subjects', f), 'utf8'));
  const dir = subject.sourceDir;
  if (!dir) continue;
  const base = join(sourcesDir, dir);
  const skip = (subject.ignore ?? []).map((p) => new RegExp(p, 'i'));
  if (!existsSync(base)) { console.warn(`· dossier absent : ${dir}`); continue; }
  for (const file of walk(base).filter((p) => p.toLowerCase().endsWith('.pdf') && !skip.some((r) => r.test(relative(base, p).split(sep).join('/'))))) {
    const dest = join(out, dir, relative(base, file));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file, dest);
    if (statSync(dest).size > LIMIT) { rmSync(dest); console.warn(`· non publié (plus de 24 Mo) : ${relative(sourcesDir, file)}`); }
    if (existsSync(dest)) { count++; bytes += statSync(dest).size; }
  }
}
console.log(`${count} PDF copiés dans web/dist/_pdf (${(bytes / 1e6).toFixed(1)} Mo)`);
