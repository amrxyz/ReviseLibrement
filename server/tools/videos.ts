/**
 * npm run videos:check
 * Vérifie chaque vidéo citée dans le contenu : le lien YouTube répond-il encore,
 * et le titre / la chaîne annoncés sont-ils bien les siens ?
 *
 * Un lien mort ou un titre qui ne correspond plus est signalé : une vidéo retirée
 * par son auteur ne doit pas rester affichée comme si elle marchait.
 * Réseau requis (oEmbed public de YouTube) — sans réseau, le contrôle est ignoré.
 */
import { config } from '../src/config.ts';
import { loadCatalog } from '../src/content/catalog.ts';
import type { Video } from '../src/content/schema.ts';

interface Row {
  where: string;
  subject: string;
  video: Video;
}

const norm = (s: string): string => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Extrait l'identifiant YouTube d'un lien (vidéo isolée ou playlist). */
function videoKey(url: string): { kind: 'video' | 'playlist'; id: string } | null {
  const list = /[?&]list=([A-Za-z0-9_-]+)/.exec(url);
  const v = /[?&]v=([A-Za-z0-9_-]+)/.exec(url) ?? /youtu\.be\/([A-Za-z0-9_-]+)/.exec(url);
  if (v) return { kind: 'video', id: v[1]! };
  if (list) return { kind: 'playlist', id: list[1]! };
  return null;
}

async function oembed(url: string): Promise<{ title: string; author: string } | null> {
  const key = videoKey(url);
  if (!key) return null;
  const target =
    key.kind === 'video'
      ? `https://www.youtube.com/watch?v=${key.id}`
      : `https://www.youtube.com/playlist?list=${key.id}`;
  const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(target)}&format=json`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(endpoint, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    const j = (await res.json()) as { title?: string; author_name?: string };
    return j.title ? { title: j.title, author: j.author_name ?? '' } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const cat = loadCatalog();
const rows: Row[] = [];
for (const ch of cat.chapters) {
  const label = `${ch.subject} · ${ch.part || ch.id}`;
  for (const v of ch.videos) rows.push({ where: `${label} · ${ch.title}`, subject: ch.subject, video: v });
}

if (rows.length === 0) {
  console.log('Aucune vidéo dans le contenu pour l’instant.');
  process.exit(0);
}

let dead = 0;
let mismatch = 0;
let ok = 0;
let offline = false;
console.log(`Vidéos citées : ${rows.length} — contrôle sur YouTube\n`);

for (const r of rows) {
  const found = await oembed(r.video.url);
  if (!found) {
    // Une panne réseau ressemble à un lien mort : on distingue les deux.
    const probe = await oembed('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    if (!probe) {
      offline = true;
      console.log('! YouTube injoignable : contrôle impossible (réseau ?).');
      break;
    }
    dead++;
    console.log(`✗ MORT      ${r.where}`);
    console.log(`             ${r.video.title} — ${r.video.url}`);
    continue;
  }
  const a = norm(r.video.title);
  const b = norm(found.title);
  const same = a === b || a.includes(b) || b.includes(a) || a.slice(0, 28) === b.slice(0, 28);
  if (same) {
    ok++;
  } else {
    mismatch++;
    console.log(`~ TITRE     ${r.where}`);
    console.log(`             contenu : « ${r.video.title} »`);
    console.log(`             YouTube : « ${found.title} » (${found.author})`);
  }
  if (r.video.channel && found.author && !norm(found.author).includes(norm(r.video.channel)) && !norm(r.video.channel).includes(norm(found.author))) {
    mismatch++;
    console.log(`~ CHAÎNE    ${r.video.url} : contenu « ${r.video.channel} » ≠ YouTube « ${found.author} »`);
  }
  await new Promise((res) => setTimeout(res, 120)); // ménage la limite de débit
}

console.log(`\n${ok} lien(s) conforme(s)` + (mismatch ? ` · ${mismatch} à corriger` : '') + (dead ? ` · ${dead} mort(s)` : ''));
if (offline) console.log('Contrôle interrompu (pas de réseau) : rien n’est déclaré conforme pour autant.');
console.log(`Contenu : ${config.contentDir}`);
process.exit(dead === 0 ? 0 : 1);
