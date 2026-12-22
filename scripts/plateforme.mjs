// Prépare le contenu de ta plateforme. Rien n'est effacé : ce qui sort du site est déplacé dans data/corbeille/.
//
//   node scripts/plateforme.mjs suivant                               où on en est, et la prochaine chose à faire
//   node scripts/plateforme.mjs lancer                                construit au besoin, démarre, ouvre le navigateur
//   node scripts/plateforme.mjs etat
//   node scripts/plateforme.mjs garder <niveau|matière>... [--oui]     ex. garder 3e 2de   ·   garder maths1re nsi1re
//   node scripts/plateforme.mjs vider [--oui]                          retire tout le contenu fourni
//   node scripts/plateforme.mjs nom "Mon site" [--accroche "…"] [--intro "…"] [--avertissement "…"] [--sans-programmes]
//   node scripts/plateforme.mjs visite                                 après avoir ajouté des cours
//
// Sans --oui, « garder » et « vider » montrent seulement ce qu'ils feraient.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (message) => { console.error(message); process.exit(1); };

// « suivant » doit répondre même avant « npm install » : la lecture YAML n'est chargée qu'au besoin.
let parse = null;
try { ({ parse } = createRequire(join(root, 'server', 'package.json'))('yaml')); } catch { /* dépendances absentes */ }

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

/** Nom sous l'icône : 12 caractères au plus, coupés entre deux mots. */
function shortName(name) {
  if (name.length <= 12) return name;
  let out = '';
  for (const word of name.split(/\s+/).reverse()) {
    const next = out ? `${word} ${out}` : word;
    if (next.length > 12) break;
    out = next;
  }
  return out.replace(/^(de|du|des|la|le|les|et|&)\s+/i, '') || name.slice(0, 12);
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
  Object.assign(manifest, { name, description: site.accroche }, manifest.short_name ? { short_name: shortName(name) } : {});
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Site nommé « ${name} ». Refais « npm run build ».`);
  const old = ['accroche', 'intro'].filter((k) => /coll[eè]ge|lyc[eé]e/i.test(site[k]));
  if (old.length) console.log(`Attention : ${old.map((k) => `--${k}`).join(' et ')} parle(nt) encore du collège et du lycée (« ${site[old[0]]} »). Si le contenu a changé, relance avec ${old.map((k) => `--${k} "…"`).join(' ')}.`);
}

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []);

/** Réglage lu comme le serveur le fait : variable d'environnement, puis .env, puis défaut. */
function reglage(key, def) {
  if (process.env[key]) return process.env[key];
  const file = join(root, '.env');
  const line = existsSync(file) ? new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`, 'm').exec(readFileSync(file, 'utf8'))?.[1] : undefined;
  return line ? line.replace(/^["']|["']$/g, '') : def;
}

/** Le site compilé existe-t-il, et est-il plus récent que ses sources ? */
function construction() {
  const age = (f) => (existsSync(f) ? statSync(f).mtimeMs : 0);
  const at = age(join(root, 'web', 'dist', 'index.html'));
  const sources = [join(root, 'web', 'index.html'), ...walk(join(root, 'web', 'src')), ...walk(join(root, 'web', 'public'))];
  return { built: at > 0, fresh: at > 0 && !sources.some((f) => age(f) > at) };
}

/** Le double-clic de la personne (Lancer.bat, Lancer.command) : tout ce qu'il faut pour avoir le site à l'écran. */
async function lancer() {
  const run = (command) => {
    if (spawnSync(command, { cwd: root, stdio: 'inherit', shell: true }).status !== 0) fail(`« ${command} » a échoué : le message est juste au-dessus.`);
  };
  const url = `http://127.0.0.1:${reglage('PORT', '4000')}`;
  const answers = async (path) => {
    try { return (await fetch(url + path, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
  };
  const openBrowser = () => {
    console.log(`\nTon site : ${url}`);
    if (process.env.SANS_NAVIGATEUR) return;
    const command = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    spawn(command, { shell: true, stdio: 'ignore' }).on('error', () => {});
  };

  if (!parse) run('npm install');
  if (await answers('/api/health')) {
    if (await answers('/')) { console.log('Le site tourne déjà.'); openBrowser(); return; }
    fail(`Un serveur tourne déjà sur ${url} sans les pages : ferme sa fenêtre, puis relance.`);
  }
  if (!construction().fresh) run('npm run build');

  console.log('Démarrage… Garde cette fenêtre ouverte : la fermer éteint le site.');
  const server = spawn('npm start', { cwd: root, stdio: 'inherit', shell: true });
  server.on('exit', (code) => process.exit(code ?? 0));
  for (let i = 0; i < 120; i++) {
    await new Promise((done) => setTimeout(done, 500));
    if (await answers('/')) { openBrowser(); return; }
  }
  console.log(`Le site ne répond pas encore : ouvre ${url} dans quelques instants.`);
}

/** Où en est la plateforme, constaté sur le disque et sur le serveur : aucune mémoire à tenir. */
async function suivant() {
  const lines = [];
  let next = null;
  /** ok = fait ; sinon la première action manquante devient la prochaine étape. */
  const step = (ok, label, todo) => {
    lines.push(`${ok ? '✓' : '→'} ${label}`);
    if (!ok && !next) next = todo;
  };

  const [major, minor] = process.versions.node.split('.').map(Number);
  step(major > 22 || (major === 22 && minor >= 18), `Node ${process.versions.node}`, 'Installer Node 22.18 ou plus récent (https://nodejs.org), rouvrir le terminal, relancer.');
  step(!!parse, parse ? 'Dépendances installées' : 'Dépendances absentes', 'npm install');
  const chosen = existsSync(join(root, 'data', 'parcours.md')) || JSON.parse(readFileSync(join(root, 'web', 'src', 'site.json'), 'utf8')).nom !== 'ReviseLibre';
  step(chosen, chosen ? 'Choix de la personne connus' : 'Choix pas encore demandés', 'Étape 2 : demander à la personne ce qu’elle veut, puis le noter dans data/parcours.md.');

  if (parse) {
    const list = subjects();
    const chapters = list.reduce((n, s) => n + s.chapters, 0);
    step(list.length > 0, `${list.length} matière(s), ${chapters} fiche(s)`, 'Aucune matière : copier les cours dans sources/<matière>/, créer content/subjects/<id>.yaml (étape 3 du guide).');

    const sources = resolve(root, reglage('SOURCES_DIR', 'sources'));
    const folders = existsSync(sources) ? readdirSync(sources, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];
    const declared = new Map(list.map((s) => [read(join(content, 'subjects', s.file)).sourceDir, s]).filter(([d]) => d));
    const orphans = folders.filter((f) => !declared.has(f) && walk(join(sources, f)).length);
    if (orphans.length) step(false, `Documents sans matière : ${orphans.join(', ')}`, `Créer la matière de chaque dossier (content/subjects/<id>.yaml avec sourceDir: "${orphans[0]}").`);
    const cache = resolve(root, reglage('CACHE_DIR', 'data/cache'));
    const unread = [...declared].filter(([d, s]) => folders.includes(d) && !existsSync(join(cache, `${s.id}.json`))).map(([, s]) => s.id);
    if (unread.length) step(false, `Documents pas encore lus : ${unread.join(', ')}`, 'npm run ingest');
    const empty = list.filter((s) => !s.chapters).map((s) => s.id);
    if (empty.length) step(false, `Matières sans fiche : ${empty.join(', ')}`, 'Rédiger les fiches (étape 3 du guide), puis npm run content:check.');
  }

  const { built, fresh } = construction();
  step(fresh, built ? (fresh ? 'Site construit' : 'Site à reconstruire (il a changé depuis)') : 'Site pas encore construit', 'npm run build');

  const url = `http://127.0.0.1:${reglage('PORT', '4000')}`;
  const get = (path) => fetch(url + path, { signal: AbortSignal.timeout(1500) });
  let auth = null;
  let pages = false;
  try {
    const r = await get('/api/auth/config');
    auth = r.ok ? await r.json() : null;
    // Un serveur lancé avant « npm run build » répond à l'API mais pas aux pages.
    pages = !!auth && (await get('/')).ok;
  } catch { /* serveur éteint */ }
  step(pages, pages ? `Site en marche : ${url}` : auth ? 'Serveur lancé sans les pages (404)' : 'Site éteint',
    auth ? 'Arrêter le serveur (Ctrl+C), npm run build, puis npm start.' : 'npm start   (laisser cette fenêtre ouverte)');
  if (pages) step(!auth.bootstrap, auth.bootstrap ? 'Aucun compte' : 'Compte administrateur créé', `La personne ouvre ${url} et crée SON compte (le premier devient administrateur).`);

  const notes = join(root, 'data', 'parcours.md');
  console.log(lines.join('\n'));
  if (existsSync(notes)) console.log(`\nChoix déjà notés (data/parcours.md) :\n${readFileSync(notes, 'utf8').trim()}`);
  console.log(`\nProchaine étape : ${next ?? 'la plateforme tourne. Ajouter un cours (étape 3), ou la mettre en ligne (étape 6).'}`);
}

const [command, ...args] = process.argv.slice(2);
const apply = args.includes('--oui');
const targets = args.filter((a) => a !== '--oui');

if (command === 'suivant') await suivant();
else if (command === 'lancer') await lancer();
else if (!parse) fail('Dépendances absentes : lance « npm install » d’abord.');
else if (command === 'etat') etat();
else if (command === 'vider') retirer(new Set(), apply);
else if (command === 'garder') {
  if (!targets.length) fail('Indique au moins un niveau ou une matière (voir « etat »).');
  const list = subjects();
  const unknown = targets.filter((t) => !list.some((s) => s.level === t || s.id === t));
  if (unknown.length) fail(`Ni un niveau ni une matière du site : ${unknown.join(', ')}. Voir « etat ».`);
  retirer(new Set(list.filter((s) => targets.includes(s.level) || targets.includes(s.id)).map((s) => s.id)), apply);
} else if (command === 'nom') nom(args);
else if (command === 'visite') visite();
else fail('Commandes : suivant, lancer, etat, garder <niveau|matière>…, vider, nom "<nom>", visite. Détails en tête de scripts/plateforme.mjs.');
