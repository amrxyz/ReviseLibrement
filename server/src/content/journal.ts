import type { Catalog } from './catalog.ts';

/**
 * Journal des ajouts (`content/journal/ajouts.yaml`) : le jour où chaque contenu est apparu sur le site, pour la
 * rubrique « Nouveautés » du Relevé. Il est complété par `npm run journal`, lancé avant chaque mise en ligne :
 * tout ce que le journal ne connaît pas encore est daté du jour. `avant` liste ce qui était déjà en ligne quand le
 * journal a commencé (jamais annoncé).
 */
export interface Journal {
  avant: string[];
  ajouts: Record<string, string[]>;
}

/** Tout ce qui peut être annoncé comme nouveau, désigné par une clé stable « genre:identifiant ». */
export function contentKeys(cat: Catalog): string[] {
  const keys: string[] = [];
  for (const ch of cat.chapters) {
    keys.push(`fiche:${ch.id}`);
    for (const s of ch.sections) keys.push(`partie:${ch.id}#${s.id}`);
    for (const x of ch.exercises) keys.push(`exo:${x.id}`);
  }
  for (const p of cat.papers) {
    keys.push(`sujet:${p.id}`);
    if (p.annale?.correctionFile) keys.push(`corrige:${p.id}`);
  }
  for (const l of cat.labs) keys.push(`labo:${l.id}`);
  for (const u of cat.umlPatterns) keys.push(`uml:${u.id}`);
  for (const subject of cat.express.keys()) keys.push(`express:${subject}`);
  for (const w of cat.walkthroughs.values()) for (const x of w.exercises) keys.push(`pas:${w.subject}:${x.id}`);
  return keys;
}

/** Ajoute au journal, à la date donnée, les clés qu'il ne connaît pas encore ; renvoie ces nouvelles clés. */
export function recordNew(journal: Journal, keys: string[], date: string): string[] {
  const known = new Set([...journal.avant, ...Object.values(journal.ajouts).flat()]);
  const fresh = keys.filter((k) => !known.has(k));
  if (fresh.length) journal.ajouts[date] = [...(journal.ajouts[date] ?? []), ...fresh].sort();
  return fresh;
}

/** Clé → date d'apparition ('' : déjà là avant le journal). */
export function datesOf(journal: Journal): Map<string, string> {
  const out = new Map<string, string>(journal.avant.map((k) => [k, '']));
  for (const [date, keys] of Object.entries(journal.ajouts)) for (const k of keys) out.set(k, date);
  return out;
}
