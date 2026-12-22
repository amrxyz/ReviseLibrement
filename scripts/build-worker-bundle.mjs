// Précompile ce que le serveur lit sur disque (YAML du contenu, texte extrait des PDF) en un seul JSON
// importé par le Worker Cloudflare, qui n'a pas de système de fichiers.
//   node scripts/build-worker-bundle.mjs
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { parse } = createRequire(join(root, 'server', 'package.json'))('yaml');

const content = {};
const problems = [];
const contentDir = join(root, 'content');
for (const entry of readdirSync(contentDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  for (const f of readdirSync(join(contentDir, entry.name)).filter((n) => n.endsWith('.yaml')).sort()) {
    const rel = `${entry.name}/${f}`;
    try {
      content[rel] = parse(readFileSync(join(contentDir, rel), 'utf8'));
    } catch (e) {
      problems.push(`${rel}: ${e.message.split('\n')[0]}`);
    }
  }
}
if (problems.length) {
  console.error('YAML invalide :\n' + problems.map((p) => '  ' + p).join('\n'));
  process.exit(1);
}

const cacheDir = join(root, 'data', 'cache');
const caches = {};
let manifest = { subjects: {} };
if (existsSync(join(cacheDir, 'manifest.json'))) {
  for (const f of readdirSync(cacheDir).filter((n) => n.endsWith('.json') && n !== 'manifest.json')) {
    caches[f.slice(0, -5)] = JSON.parse(readFileSync(join(cacheDir, f), 'utf8'));
  }
  manifest = JSON.parse(readFileSync(join(cacheDir, 'manifest.json'), 'utf8'));
}

const out = join(root, 'server', 'src', 'generated', 'bundle.json');
mkdirSync(dirname(out), { recursive: true });
const json = JSON.stringify({ content, caches, manifest });
writeFileSync(out, json);
console.log(`bundle : ${Object.keys(content).length} fichiers de contenu, ${Object.keys(caches).length} caches PDF, ${(json.length / 1e6).toFixed(2)} Mo`);
