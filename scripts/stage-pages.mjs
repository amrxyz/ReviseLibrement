// Prépare le dossier envoyé à Cloudflare Pages : le front compilé, sans les PDF (ils restent dans le Worker privé).
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'web', 'dist');
const out = join(root, 'web', 'dist-pages');
if (!existsSync(join(src, 'index.html'))) { console.error('web/dist est vide : lance « npm run build » avant.'); process.exit(1); }
rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true, filter: (p) => p !== join(src, '_pdf') && !p.startsWith(join(src, '_pdf') + sep) });
console.log('web/dist-pages prêt (front seul, sans PDF)');
