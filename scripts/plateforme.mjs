// Prépare le contenu de ta plateforme. Rien n'est effacé : ce qui sort du site est déplacé dans data/corbeille/.
//
//   node scripts/plateforme.mjs etat
//   node scripts/plateforme.mjs garder <niveau|matière>... [--oui]     ex. garder 3e 2de   ·   garder maths1re nsi1re
//   node scripts/plateforme.mjs vider [--oui]                          retire tout le contenu fourni
//   node scripts/plateforme.mjs nom "Mon site" [--accroche "…"] [--intro "…"] [--avertissement "…"] [--sans-programmes]
//   node scripts/plateforme.mjs visite                                 après avoir ajouté des cours
//
// Sans --oui, « garder » et « vider » montrent seulement ce qu'ils feraient.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (message) => { console.error(message); process.exit(1); };

let parse;
try { ({ parse } = createRequire(join(root, 'server', 'package.json'))('yaml')); }
catch { fail('Dépendances absentes : lance « npm install » d’abord.'); }

const content = join(root, 'content');
const yamlFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort() : []);
const read = (file) => parse(readFileSync(file, 'utf8'));

function subjects() {
  return yamlFiles(join(content, 'subjects'))
    .map((file) => {
      const s = read(join(content, 'subjects', file));
      return { id: s.id, name: s.name, level: s.level, order: s.order ?? 99, file, chapters: yamlFiles(join(content, s.id)).length };
    })
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

const exams = () => yamlFiles(join(content, 'examens')).map((file) => ({ file, subject: read(join(content, 'examens', file)).subject }));

function etat() {
  const list = subjects();
  const site = JSON.parse(readFileSync(join(root, 'web', 'src', 'site.json'), 'utf8'));
  console.log(`Site : ${site.nom}`);
  console.log(`${list.length} matière(s), ${list.reduce((n, s) => n + s.chapters, 0)} fiche(s), ${exams().length} contrôle(s) blanc(s)`);
  for (const level of [...new Set(list.map((s) => s.level))]) {
    console.log(`\n[${level}]`);
    for (const s of list.filter((x) => x.level === level)) console.log(`  ${s.id.padEnd(20)} ${String(s.chapters).padStart(3)} fiche(s)  ${s.name}`);
  }
}

/** Retire des registres de vérification (server/verify) les entrées des matières qui sortent du site. */
function pruneChecks(kept, backup) {
  const dir = join(root, 'server', 'verify');
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
    const file = join(dir, name);
    const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const open = /export const checks[^\n]*=\s*\{\n/.exec(text);
    const end = text.lastIndexOf('\n};');
    if (!open || end < 0) { console.warn(`· ${name} : forme inattendue, laissé tel quel`); continue; }
    const head = text.slice(0, open.index + open[0].length);
    const entries = text.slice(head.length, end + 1).split(/^(?=  '[^']+':)/m);
    const keep = entries.filter((e) => { const id = /^  '([^']+)':/.exec(e)?.[1]; return id && kept.has(id.split('.')[0]); });
    mkdirSync(join(backup, 'server', 'verify'), { recursive: true });
    copyFileSync(file, join(backup, 'server', 'verify', name));
    const body = keep.map((e) => e.replace(/\s*,?\s*$/, ',\n')).join('');
    writeFileSync(file, `${head}${body}};\n`);
  }
}

/** La visite guidée montre de vrais écrans : la première fiche avec un exercice, de préférence avec sa marche à suivre. */
function visite() {
  const sample = { matiere: null, fiche: null, exercice: null };
  search: for (const s of subjects()) {
    sample.matiere ??= s.id;
    for (const file of yamlFiles(join(content, s.id))) {
      const chapter = read(join(content, s.id, file));
      const guided = chapter.exercises?.find((x) => x.guide?.length);
      const exercise = guided ?? chapter.exercises?.[0];
      if (!exercise || (sample.fiche && !guided)) continue;
      Object.assign(sample, { matiere: s.id, fiche: chapter.id, exercice: exercise.id });
      if (guided) break search;
    }
  }
  const siteFile = join(root, 'web', 'src', 'site.json');
  writeFileSync(siteFile, JSON.stringify({ ...JSON.parse(readFileSync(siteFile, 'utf8')), visite: sample }, null, 2) + '\n');
  console.log(sample.fiche ? `Visite guidée : exemples pris dans ${sample.fiche}.` : 'Visite guidée : pas encore d’exercice à montrer (relance « visite » après en avoir ajouté).');
}

function retirer(kept, apply) {
  const list = subjects();
  const out = list.filter((s) => !kept.has(s.id));
  const gone = new Set(out.map((s) => s.id));
  const papers = exams().filter((p) => gone.has(p.subject));
  if (!out.length) return console.log('Rien à retirer.');
  console.log(`${apply ? 'Retrait' : 'Aperçu'} : ${out.length} matière(s) sur ${list.length}, ${out.reduce((n, s) => n + s.chapters, 0)} fiche(s), ${papers.length} contrôle(s) blanc(s).`);
  console.log(`Gardées : ${list.filter((s) => kept.has(s.id)).map((s) => s.id).join(', ') || 'aucune'}`);
  if (!apply) return console.log('Rien n’a changé. Relance avec --oui pour le faire.');

  const backup = join(root, 'data', 'corbeille', new Date().toISOString().replace(/[:.]/g, '-'));
  const move = (path) => {
    if (!existsSync(path)) return;
    const to = join(backup, relative(root, path));
    mkdirSync(dirname(to), { recursive: true });
    renameSync(path, to);
  };
  for (const s of out) {
    move(join(content, 'subjects', s.file));
    move(join(content, s.id));
  }
  for (const p of papers) move(join(content, 'examens', p.file));
  pruneChecks(kept, backup);
  visite();
  console.log(`Déplacé dans ${relative(root, backup)} (à supprimer toi-même quand tu n’en as plus besoin).`);
}

function nom(args) {
  const options = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--sans-programmes') options.programmes = false;
    else if (['--accroche', '--intro', '--avertissement'].includes(a)) {
      if (args[i + 1] === undefined) fail(`${a} attend un texte.`);
      options[a.slice(2)] = args[++i];
    } else if (a.startsWith('--')) fail(`Option inconnue : ${a}`);
    else rest.push(a);
  }
  const name = rest.join(' ').trim();
  if (!name || name.length > 40 || /[<>"`\\]/.test(name)) fail('Donne un nom de 1 à 40 caractères, sans guillemets ni chevrons.');

  const siteFile = join(root, 'web', 'src', 'site.json');
  const site = { ...JSON.parse(readFileSync(siteFile, 'utf8')), nom: name, ...options };
  writeFileSync(siteFile, JSON.stringify(site, null, 2) + '\n');

  const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const htmlFile = join(root, 'web', 'index.html');
  writeFileSync(htmlFile, readFileSync(htmlFile, 'utf8')
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escape(name)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, (_, a, b) => `${a}${escape(site.accroche)}${b}`));

  const manifestFile = join(root, 'web', 'public', 'manifest.webmanifest');
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  Object.assign(manifest, { name, description: site.accroche }, manifest.short_name ? { short_name: name.slice(0, 12) } : {});
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Site nommé « ${name} ». Refais « npm run build ».`);
}

const [command, ...args] = process.argv.slice(2);
const apply = args.includes('--oui');
const targets = args.filter((a) => a !== '--oui');

if (command === 'etat') etat();
else if (command === 'vider') retirer(new Set(), apply);
else if (command === 'garder') {
  if (!targets.length) fail('Indique au moins un niveau ou une matière (voir « etat »).');
  const list = subjects();
  const unknown = targets.filter((t) => !list.some((s) => s.level === t || s.id === t));
  if (unknown.length) fail(`Ni un niveau ni une matière du site : ${unknown.join(', ')}. Voir « etat ».`);
  retirer(new Set(list.filter((s) => targets.includes(s.level) || targets.includes(s.id)).map((s) => s.id)), apply);
} else if (command === 'nom') nom(args);
else if (command === 'visite') visite();
else fail('Commandes : etat, garder <niveau|matière>…, vider, nom "<nom>", visite. Détails en tête de scripts/plateforme.mjs.');
