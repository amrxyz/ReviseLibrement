/**
 * Vérification de la traçabilité : chaque contenu doit pointer vers une page réelle
 * d'un PDF réel, et les citations doivent y figurer mot pour mot (à la ponctuation près).
 */
import type { Catalog } from './catalog.ts';
import type { Origin, SourceRef } from './schema.ts';
import type { SubjectCache } from '../sources/cache.ts';
import { normalizeForMatch, quoteFound } from '../sources/match.ts';

export interface Finding {
  level: 'error' | 'warn';
  where: string;
  msg: string;
}

const QUOTE_REQUIRED: Origin[] = ['cours', 'td', 'corrige'];

export interface CoverageRow {
  subject: string;
  items: number;
  cited: number;
  byOrigin: Record<string, number>;
  pagesCited: number;
  pagesTotal: number;
}

export function verifyCatalog(cat: Catalog, getCache: (subject: string) => SubjectCache | null): { findings: Finding[]; coverage: CoverageRow[] } {
  const findings: Finding[] = [];
  for (const p of cat.problems) findings.push({ level: 'error', where: 'chargement', msg: p });

  const norm = new Map<string, string[]>(); // `${subject}|${file}` -> pages normalisées
  const warnedNoCache = new Set<string>();
  const cov = new Map<string, CoverageRow>();
  const pagesSeen = new Map<string, Set<string>>();

  const check = (subjectId: string, where: string, origin: Origin, refs: SourceRef[]): void => {
    const row = cov.get(subjectId) ?? { subject: subjectId, items: 0, cited: 0, byOrigin: {}, pagesCited: 0, pagesTotal: 0 };
    cov.set(subjectId, row);
    row.items++;
    row.byOrigin[origin] = (row.byOrigin[origin] ?? 0) + 1;

    // Texte original : rien à retrouver dans un PDF. Un texte repris d'un document doit, lui, dire où.
    if (refs.length === 0) {
      if (QUOTE_REQUIRED.includes(origin)) findings.push({ level: 'error', where, msg: `origine « ${origin} » : source (src) obligatoire` });
      return;
    }
    const subj = cat.subjectById.get(subjectId);
    if (!subj?.sourceDir) {
      findings.push({ level: 'error', where, msg: 'matière sans dossier source (sourceDir)' });
      return;
    }
    const cache = getCache(subjectId);
    if (!cache) {
      if (!warnedNoCache.has(subjectId)) {
        warnedNoCache.add(subjectId);
        findings.push({ level: 'warn', where: subjectId, msg: 'texte des PDF non extrait : lancer « npm run ingest » pour vérifier les citations' });
      }
      return;
    }
    let ok = true;
    for (const ref of refs) {
      const file = cache.files[ref.file];
      if (!file) {
        findings.push({ level: 'error', where, msg: `fichier source inconnu : ${ref.file}` });
        ok = false;
        continue;
      }
      const last = ref.to ?? ref.page;
      if (ref.page > file.pageCount || last > file.pageCount || last < ref.page) {
        findings.push({ level: 'error', where, msg: `page ${ref.page}${ref.to ? `–${ref.to}` : ''} hors du PDF (${file.pageCount} p.) : ${ref.file}` });
        ok = false;
        continue;
      }
      const seen = pagesSeen.get(subjectId) ?? new Set<string>();
      for (let p = ref.page; p <= last; p++) seen.add(`${ref.file}#${p}`);
      pagesSeen.set(subjectId, seen);

      if (QUOTE_REQUIRED.includes(origin) && !ref.quote) {
        findings.push({ level: 'error', where, msg: `origine « ${origin} » : citation (quote) obligatoire — ${ref.file} p.${ref.page}` });
        ok = false;
      }
      if (ref.quote) {
        const key = `${subjectId}|${ref.file}`;
        let pages = norm.get(key);
        if (!pages) {
          pages = file.pages.map(normalizeForMatch);
          norm.set(key, pages);
        }
        const hay = pages.slice(ref.page - 1, last).join(' ');
        const needle = normalizeForMatch(ref.quote);
        if (!quoteFound(hay, ref.quote)) {
          const head = needle.slice(0, Math.min(30, needle.length));
          const partial = quoteFound(hay, head);
          findings.push({
            level: 'error',
            where,
            msg: `citation ${partial ? 'altérée (le début seul figure)' : 'introuvable'} p.${ref.page}${ref.to ? `–${ref.to}` : ''} de ${ref.file} : « ${ref.quote.slice(0, 70)}… »`
          });
          ok = false;
        }
      }
    }
    if (ok) row.cited++;
  };

  for (const ch of cat.chapters) {
    for (const s of ch.sections) check(ch.subject, `${ch.id}#${s.id}`, s.origin, s.src);
    for (const q of ch.questions) check(ch.subject, q.id, q.origin, q.src);
    // Corrigés du prof attachés au TD : le PDF doit exister (pas de citation à vérifier).
    if (ch.corrections.length) check(ch.subject, `${ch.id} (corrigés)`, 'redige', ch.corrections);
    for (const x of ch.exercises) {
      check(ch.subject, x.id, x.origin, x.src);
      if (x.trust === 'non_verifie') findings.push({ level: 'warn', where: x.id, msg: 'solution non vérifiée (trust: non_verifie)' });
    }
  }

  for (const u of cat.umlPatterns) {
    for (const d of u.diagrams) check(u.subject, `uml ${u.id}#${d.id}`, d.origin, d.src);
  }
  for (const n of cat.umlNotions) if (n.src.length) check('dp', `uml notion ${n.id}`, 'redige', n.src);

  for (const row of cov.values()) {
    row.pagesCited = pagesSeen.get(row.subject)?.size ?? 0;
    const cache = getCache(row.subject);
    row.pagesTotal = cache ? Object.values(cache.files).reduce((n, f) => n + f.pageCount, 0) : 0;
  }
  return { findings, coverage: [...cov.values()].sort((a, b) => a.subject.localeCompare(b.subject)) };
}
