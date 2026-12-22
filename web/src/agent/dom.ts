import { pickControl, type Control, type Pick } from './click.ts';
import { fold, type HighlightKind } from './intents.ts';

/**
 * Les gestes de l'agent sur la page : surligner des formules et des encadrés dans un cours, montrer du doigt un menu, aller à une section.
 * Tout passe par des classes CSS (agent.css) posées sur des éléments existants : aucun contenu n'est modifié, tout s'efface d'un appel.
 */

const HL = 'agent-hl';
const POINT = 'agent-point';

const SELECTORS: Record<HighlightKind, string> = {
  formulas: '.md .callout--formule, .md .katex-display',
  retenir: '.md .callout--retenir',
  pieges: '.md .callout--attention',
  definitions: '.md .callout--definition',
  exemples: '.md .callout--exemple',
  all: '.md .callout, .md .katex-display'
};

/** Efface tout surlignage de l'agent. */
export function clearHighlights(): void {
  document.querySelectorAll(`.${HL}`).forEach((el) => {
    el.classList.remove(HL);
    el.removeAttribute('data-agent-n');
    el.removeAttribute('data-lesson');
  });
}

/** Surligne et numérote les éléments demandés ; rend leur nombre. Une formule déjà dans un encadré surligné n'est pas comptée deux fois. */
export function highlight(kind: HighlightKind): number {
  clearHighlights();
  const found = [...document.querySelectorAll<HTMLElement>(SELECTORS[kind])].filter((el) => !el.closest('.va-panel, .source-panel'));
  const chosen = new Set(found);
  const targets = found.filter((el) => {
    // un élément contenu dans un autre élément retenu (formule dans un encadré) ne compte pas à part
    for (let p = el.parentElement; p; p = p.parentElement) if (chosen.has(p)) return false;
    return true;
  });
  targets.forEach((el, i) => {
    el.classList.add(HL);
    el.dataset.agentN = String(i + 1);
  });
  targets[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return targets.length;
}

/** Montre du doigt le lien du menu qui mène à `path`, s'il est visible. Rend faux sinon (menu replié, mobile…). */
export function pointTo(path: string): boolean {
  const links = [...document.querySelectorAll<HTMLElement>(`a[href="${path}"]`)].filter((el) => !el.closest('.va-panel, .source-panel') && el.getClientRects().length > 0);
  const el = links[0];
  if (!el) return false;
  el.classList.add(POINT);
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  window.setTimeout(() => el.classList.remove(POINT), 4500);
  return true;
}

/** Les boutons et liens visibles de la page (hors assistante et panneau de sources), avec le code de leur carte (« td0 »). */
function controls(): { el: HTMLElement; c: Control }[] {
  const out: { el: HTMLElement; c: Control }[] = [];
  document.querySelectorAll<HTMLElement>('a[href], button, [role="button"], [role="tab"]').forEach((el) => {
    if (el.closest('.va-panel, .source-panel, .agent-tour') || el.getClientRects().length === 0 || (el as HTMLButtonElement).disabled) return;
    const text = fold(el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
    let code: string | null = null;
    let card: HTMLElement | null = el.parentElement;
    for (let i = 0; i < 6 && card && !code; i++, card = card.parentElement) code = /(?:^|[^a-z0-9])([a-z]{1,4}\d{1,2})(?!\d)/.exec(fold((card.textContent ?? '').slice(0, 300)))?.[1] ?? null;
    out.push({ el, c: { text, code } });
  });
  return out;
}

/** Clique sur le contrôle de la page qui porte cette étiquette. */
export function clickControl(label: string): Pick {
  const list = controls();
  const pick = pickControl(label, list.map((x) => x.c));
  if (pick.status === 'ok') {
    const el = list[pick.index]!.el;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add(POINT);
    window.setTimeout(() => el.classList.remove(POINT), 1500);
    window.setTimeout(() => el.click(), 350);
  }
  return pick;
}

/** Fait défiler jusqu'au titre qui contient ce texte (sans accent ni casse). */
export function scrollToHeading(text: string): boolean {
  const want = fold(text);
  const heading = [...document.querySelectorAll<HTMLElement>('main h1, main h2, main h3, main h4, .page h1, .page h2, .page h3, .page h4')].find((h) => fold(h.textContent ?? '').includes(want));
  if (!heading) return false;
  heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
  heading.classList.add(HL);
  window.setTimeout(() => heading.classList.remove(HL), 3500);
  return true;
}

export function scrollPage(to: 'top' | 'bottom'): void {
  window.scrollTo({ top: to === 'top' ? 0 : document.documentElement.scrollHeight, behavior: 'smooth' });
}

/* ───────────── Leçon guidée : une section de la fiche à la fois, ses formules et ses encadrés un par un ───────────── */

const SECTION = 'agent-section';

export interface LessonElement {
  /** `math` : une formule seule ; sinon le genre de l'encadré. */
  kind: 'math' | 'formule' | 'retenir' | 'attention' | 'astuce' | 'exemple' | 'definition';
  label: string;
  title?: string;
  /** Le LaTeX de la formule (de la formule seule, ou de la première formule de l'encadré). */
  tex?: string;
}

const KINDS = ['formule', 'retenir', 'attention', 'astuce', 'exemple', 'definition'] as const;

function describe(el: HTMLElement): LessonElement {
  const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() || undefined;
  if (el.classList.contains('callout')) {
    const kind = KINDS.find((k) => el.classList.contains(`callout--${k}`)) ?? 'retenir';
    const label = el.querySelector('.callout__label')?.firstChild?.textContent?.trim() ?? kind;
    const title = el.querySelector('.callout__title')?.textContent?.replace(/^\s*—\s*/, '').trim() || undefined;
    return { kind, label, title, tex };
  }
  return { kind: 'math', label: 'Formule', tex };
}

/** Efface la section et l'élément mis en évidence par la leçon. */
export function clearLesson(): void {
  document.querySelectorAll(`.${SECTION}`).forEach((el) => el.classList.remove(SECTION));
  // Seul l'élément que la leçon a mis en évidence : un surlignage demandé à l'agent (« surligne les formules ») n'est pas à elle.
  document.querySelectorAll(`.${HL}[data-lesson]`).forEach((el) => {
    el.classList.remove(HL);
    el.removeAttribute('data-agent-n');
    el.removeAttribute('data-lesson');
  });
}

function elementsOf(article: HTMLElement): HTMLElement[] {
  const found = [...article.querySelectorAll<HTMLElement>('.callout, .katex-display')];
  const set = new Set(found);
  return found.filter((el) => {
    for (let p = el.parentElement; p && p !== article; p = p.parentElement) if (set.has(p)) return false;
    return true;
  });
}

/** Met une section en évidence, la fait défiler à l'écran, et rend ce qu'elle contient (formules, encadrés), dans l'ordre de lecture. */
export function focusSection(id: string): LessonElement[] | null {
  const article = document.getElementById(id);
  if (!article) return null;
  clearLesson();
  article.classList.add(SECTION);
  article.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return elementsOf(article).map(describe);
}

/** Met en évidence le n-ième élément (formule ou encadré) d'une section, numéroté, et le fait défiler au centre. */
export function focusElement(id: string, index: number): LessonElement | null {
  const article = document.getElementById(id);
  const el = article ? elementsOf(article)[index] : undefined;
  if (!article || !el) return null;
  clearHighlights();
  article.classList.add(SECTION);
  el.classList.add(HL);
  el.dataset.lesson = '1';
  el.dataset.agentN = String(index + 1);
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return describe(el);
}
