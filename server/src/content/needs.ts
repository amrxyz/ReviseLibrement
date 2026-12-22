import { catalog } from './catalog.ts';
import { ficheLabel } from './label.ts';
import type { PaperNeed, PaperQuestion, SourceRef } from './schema.ts';

/** Une notion du cours à relire pour un exercice ou une question d'annale, avec la page exacte du PDF du cours. */
export interface ResolvedNeed {
  /** La fiche du site, quand la notion en a une (sinon on ne propose que le PDF). */
  chapterId: string | null;
  /** « CM2 », « CM3 »… */
  label: string;
  chapterTitle: string;
  sectionId: string | null;
  sectionTitle: string;
  /** Pages du PDF du cours où la notion est traitée (la première est celle à ouvrir). */
  pages: SourceRef[];
}

/** Résout les renvois `needs` ; ceux dont la cible a disparu sont ignorés (content:check les signale). */
export function resolveNeeds(needs: PaperNeed[]): ResolvedNeed[] {
  const cat = catalog();
  const out: ResolvedNeed[] = [];
  for (const n of needs) {
    if ('file' in n) {
      const course = n.course.match(/^(\S+)\s*[—-]\s*(.*)$/);
      out.push({
        chapterId: null, label: course?.[1] ?? 'Cours', chapterTitle: course?.[2] || n.course, sectionId: null, sectionTitle: n.title,
        pages: [{ file: n.file, page: n.page, ...(n.to ? { to: n.to } : {}) }]
      });
      continue;
    }
    const ch = cat.chapterById.get(n.chapter);
    const sec = ch?.sections.find((s) => s.id === n.section);
    if (!ch || !sec) continue;
    out.push({
      chapterId: ch.id,
      label: ficheLabel(ch.part, ch.kind, ch.order, ch.title),
      chapterTitle: ch.title,
      sectionId: sec.id,
      sectionTitle: sec.title,
      pages: sec.src.map((s) => ({ file: s.file, page: s.page, ...(s.to ? { to: s.to } : {}) }))
    });
  }
  return out;
}

/** Les notions d'une question d'annale : celles écrites à la main, sinon ses renvois ciblés sur une section. */
export function questionNeeds(q: Pick<PaperQuestion, 'needs' | 'refs'>): ResolvedNeed[] {
  if (q.needs.length > 0) return resolveNeeds(q.needs);
  return resolveNeeds(q.refs.flatMap((r) => (r.section ? [{ chapter: r.chapter, section: r.section }] : [])));
}
