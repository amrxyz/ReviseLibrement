import type { Catalog } from './catalog.ts';
import { ficheLabel } from './label.ts';
import type { Chapter, Paper } from './schema.ts';

/**
 * La rubrique « Nouveautés » du Relevé : ce qui est apparu sur le site ces dernières semaines, jour par jour et matière
 * par matière, d'après le journal des ajouts (content/journal.ts). Une fiche nouvelle s'annonce une fois (ses exercices
 * et ses parties ne sont pas répétés) ; ce qui complète une fiche déjà en ligne s'annonce comme un complément.
 */
export type NewsType = 'pas' | 'express' | 'annale' | 'blanc' | 'corrige' | 'cm' | 'td' | 'tp' | 'complement' | 'labo' | 'uml';

export interface NewsItem {
  id: string;
  type: NewsType;
  subjectId: string;
  title: string;
  detail: string;
  to: string;
  horsDs: boolean;
}
export interface NewsDay { date: string; items: NewsItem[] }

const ORDER: NewsType[] = ['pas', 'express', 'annale', 'blanc', 'corrige', 'cm', 'td', 'tp', 'complement', 'labo', 'uml'];
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n > 1 ? many : one}`;

const chapterName = (ch: Chapter): string => {
  const label = ficheLabel(ch.part, ch.kind, ch.order, ch.title);
  const title = ch.title.replace(/^(CM|TD|TP|SE)\s*\d*\s*[—:-]\s*/i, '') || ch.title;
  return label === 'Annales' || label === 'Fiche finale' ? title : `${label} — ${title}`;
};
/** Le titre d'un sujet sans ce que la ligne dit déjà (« Annale — », le corrigé) ni la filière entre parenthèses. */
const paperName = (p: Paper): string =>
  p.title.replace(/^Annale\s*[—-]\s*/i, '').replace(/\s*[—-]\s*avec le corrigé du prof\s*$/i, '');

/** `days` : profondeur de la rubrique. Un contenu absent du journal (pas encore mis en ligne) est daté d'aujourd'hui. */
export function buildNews(cat: Catalog, today: string, days = 30): NewsDay[] {
  if (!cat.added) return [];
  const since = new Date(Date.parse(`${today}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  const dateOf = (key: string): string => cat.added!.get(key) ?? today;
  const recent = (key: string): string | null => {
    const d = dateOf(key);
    return d !== '' && d >= since ? d : null;
  };
  const byDay = new Map<string, NewsItem[]>();
  const push = (date: string, item: NewsItem): void => void byDay.set(date, [...(byDay.get(date) ?? []), item]);

  for (const ch of cat.chapters) {
    const born = recent(`fiche:${ch.id}`);
    if (born) {
      const parts = [
        ch.exercises.length ? plural(ch.exercises.length, 'exercice') : '',
        ch.questions.length ? plural(ch.questions.length, 'question') + ' de QCM' : ''
      ].filter(Boolean);
      push(born, { id: `fiche:${ch.id}`, type: ch.kind === 'cours' ? 'cm' : ch.kind, subjectId: ch.subject, title: chapterName(ch), detail: parts.join(' · '), to: `/chapitres/${ch.id}`, horsDs: !!ch.horsDs });
    }
    // Ce qui a été ajouté à la fiche un autre jour que celui de sa naissance.
    const extra = new Map<string, { exercises: number; sections: { id: string; title: string }[] }>();
    const at = (date: string) => {
      const cur = extra.get(date) ?? { exercises: 0, sections: [] };
      extra.set(date, cur);
      return cur;
    };
    for (const x of ch.exercises) {
      const d = recent(`exo:${x.id}`);
      if (d && d !== born) at(d).exercises++;
    }
    for (const s of ch.sections) {
      const d = recent(`partie:${ch.id}#${s.id}`);
      if (d && d !== born) at(d).sections.push(s);
    }
    for (const [date, e] of extra) {
      const detail = [
        e.exercises ? `${plural(e.exercises, 'exercice')} en plus` : '',
        e.sections.length === 1 ? `nouvelle partie « ${e.sections[0]!.title} »` : e.sections.length ? `${e.sections.length} nouvelles parties` : ''
      ].filter(Boolean).join(' · ');
      const anchor = !e.exercises && e.sections.length ? `#${e.sections[0]!.id}` : '';
      push(date, { id: `complement:${ch.id}`, type: 'complement', subjectId: ch.subject, title: chapterName(ch), detail, to: `/chapitres/${ch.id}${anchor}`, horsDs: !!ch.horsDs });
    }
  }

  for (const p of cat.papers) {
    const born = recent(`sujet:${p.id}`);
    if (born) {
      const correction = p.annale ? (p.annale.correction === 'officielle' ? 'corrigé du prof' : p.annale.correction === 'mixte' ? 'corrigé du prof et de l’IA' : 'corrigé rédigé par IA') : 'sujet corrigé';
      push(born, { id: `sujet:${p.id}`, type: p.kind === 'annale' ? 'annale' : 'blanc', subjectId: p.subject, title: paperName(p), detail: correction, to: `/examens/${p.id}`, horsDs: false });
    }
    if (p.annale?.correctionFile) {
      const d = recent(`corrige:${p.id}`);
      if (d && d !== born) push(d, { id: `corrige:${p.id}`, type: 'corrige', subjectId: p.subject, title: paperName(p), detail: 'le corrigé du prof a été ajouté', to: `/examens/${p.id}`, horsDs: false });
    }
  }

  for (const l of cat.labs) {
    const d = recent(`labo:${l.id}`);
    if (d) push(d, { id: `labo:${l.id}`, type: 'labo', subjectId: l.subject, title: l.title, detail: l.concept, to: `/labos/${l.id}`, horsDs: false });
  }
  for (const u of cat.umlPatterns) {
    const d = recent(`uml:${u.id}`);
    if (d) push(d, { id: `uml:${u.id}`, type: 'uml', subjectId: u.subject, title: u.name, detail: 'diagramme à reproduire', to: `/matieres/${u.subject}/uml/${u.id}`, horsDs: false });
  }

  for (const x of cat.express.values()) {
    const d = recent(`express:${x.subject}`);
    const count = x.exercises.reduce((n, e) => n + e.questions.length, 0);
    if (d) push(d, { id: `express:${x.subject}`, type: 'express', subjectId: x.subject, title: x.title, detail: `${count} questions sur les sujets d’annales`, to: `/special-examen/${x.subject}`, horsDs: false });
  }

  // Les exercices pas à pas ajoutés le même jour dans une matière s'annoncent ensemble.
  for (const g of cat.walkthroughs.values()) {
    const fresh = new Map<string, string[]>();
    for (const x of g.exercises) {
      const d = recent(`pas:${g.subject}:${x.id}`);
      if (d) fresh.set(d, [...(fresh.get(d) ?? []), x.label]);
    }
    for (const [d, labels] of fresh) {
      const papers = [...new Set(labels.map((l) => l.split(' · ')[0]!))];
      push(d, { id: `pas:${g.subject}`, type: 'pas', subjectId: g.subject, title: 'Spécial examen : exercices pas à pas', detail: `${plural(labels.length, 'exercice')} · ${papers.join(', ')}`, to: `/special-examen/${g.subject}`, horsDs: false });
    }
  }

  const rank = new Map(cat.subjects.map((s, i) => [s.id, i]));
  return [...byDay.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, items]) => ({
      date,
      items: items.sort((a, b) => (rank.get(a.subjectId) ?? 99) - (rank.get(b.subjectId) ?? 99) || ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || a.title.localeCompare(b.title, 'fr', { numeric: true }))
    }));
}
