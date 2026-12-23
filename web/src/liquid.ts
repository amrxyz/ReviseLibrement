/**
 * « Liquid glass » : deux effets posés sur toute l'interface sans toucher aux composants.
 *
 *  1. Une lentille de verre qui glisse (avec un petit ressort) vers l'onglet choisi, dans la barre du bas, les
 *     segments et les onglets ;
 *  2. Un éclat de lumière qui naît sous le doigt quand on touche un bouton.
 *
 * Tout reste décoratif : sans ces effets (mouvement réduit, script bloqué), les contrôles gardent leur style d'origine.
 */

interface Spec {
  host: string;
  item: string;
  selected: string;
}

const SPECS: Spec[] = [
  { host: '.dock', item: '.dock__item', selected: "[aria-current='page'], [aria-expanded='true']" },
  { host: '.segmented', item: 'button', selected: "[aria-selected='true'], [aria-pressed='true'], [aria-checked='true']" },
  { host: '.tabs', item: 'button', selected: "[aria-selected='true']" },
  { host: '.shub__tabs', item: '.shub__tab', selected: "[aria-current='page']" },
  // Carnets : la même bulle suit l'outil, l'épaisseur et la couleur choisis.
  { host: '.nb-tools', item: '.nb-tool', selected: "[aria-pressed='true']" },
  { host: '.nb-widths', item: '.nb-tool', selected: "[aria-pressed='true']" },
  { host: '.nb-options .nb-swatches', item: '.nb-swatch', selected: "[aria-pressed='true']" }
];

const reduced = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const enhanced = new WeakSet<Element>();

function enhance(host: HTMLElement, spec: Spec): void {
  enhanced.add(host);
  const thumb = document.createElement('span');
  thumb.className = 'glass-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  host.prepend(thumb);
  host.classList.add('has-glass-thumb');

  let last = '';
  let busy = false;
  let moveTimer = 0;

  const place = (): void => {
    busy = true;
    const el = [...host.querySelectorAll<HTMLElement>(spec.item)].find((x) => x.matches(spec.selected));
    if (!el || el.offsetWidth === 0) {
      thumb.dataset.on = '0';
    } else {
      const key = `${el.offsetLeft}|${el.offsetTop}|${el.offsetWidth}|${el.offsetHeight}`;
      if (key !== last) {
        if (last && thumb.dataset.ready === '1' && !reduced()) {
          thumb.classList.remove('is-moving');
          void thumb.offsetWidth; // relance l'animation d'étirement
          thumb.classList.add('is-moving');
          window.clearTimeout(moveTimer);
          moveTimer = window.setTimeout(() => thumb.classList.remove('is-moving'), 560);
        }
        thumb.style.transform = `translate3d(${el.offsetLeft}px, ${el.offsetTop}px, 0)`;
        thumb.style.width = `${el.offsetWidth}px`;
        thumb.style.height = `${el.offsetHeight}px`;
        last = key;
      }
      thumb.dataset.on = '1';
      // La toute première pose se fait sans mouvement : la lentille ne « vole » pas depuis le coin de l'écran.
      if (thumb.dataset.ready !== '1') requestAnimationFrame(() => requestAnimationFrame(() => { thumb.dataset.ready = '1'; }));
    }
    busy = false;
  };

  let frame = 0;
  const schedule = (): void => {
    if (busy || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      place();
    });
  };

  new MutationObserver(schedule).observe(host, { attributes: true, attributeFilter: ['aria-current', 'aria-selected', 'aria-pressed', 'aria-checked', 'aria-expanded', 'class'], subtree: true, childList: true });
  new ResizeObserver(schedule).observe(host);
  window.addEventListener('resize', schedule, { passive: true });
  void document.fonts?.ready.then(schedule);
  place();
}

/** Sous-titre de page : deux lignes au plus, avec « Plus » quand il en reste (téléphone et tablette). */
const ledeSeen = new WeakSet<Element>();
function fitLede(p: HTMLElement): void {
  if (ledeSeen.has(p)) return;
  ledeSeen.add(p);
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'lede-more';
  more.hidden = true;
  p.after(more);
  const measure = (): void => {
    if (window.innerWidth > 999) {
      p.classList.remove('is-clamped');
      more.hidden = true;
      return;
    }
    const open = more.dataset.open === '1';
    if (!open) p.classList.add('is-clamped');
    const overflows = p.scrollHeight - p.clientHeight > 2;
    more.hidden = !(overflows || open);
    more.textContent = open ? 'Moins' : 'Plus';
    if (!overflows && !open) p.classList.remove('is-clamped');
  };
  more.addEventListener('click', () => {
    const open = more.dataset.open !== '1';
    more.dataset.open = open ? '1' : '0';
    p.classList.toggle('is-clamped', !open);
    measure();
  });
  new ResizeObserver(measure).observe(p);
  measure();
}

function scan(): void {
  for (const p of document.querySelectorAll<HTMLElement>('.page__lede')) fitLede(p);
  for (const spec of SPECS) {
    for (const host of document.querySelectorAll<HTMLElement>(spec.host)) if (!enhanced.has(host)) enhance(host, spec);
  }
}

const PRESS = '.btn, .dock__item, .segmented button, .tabs button, .shub__tab, .panel__link, .identity__btn, .chip-link, .task-choice, .choice, .nb-tool, .nb-swatch';

function ripple(e: PointerEvent): void {
  if (reduced() || e.button > 0) return;
  const el = (e.target as Element | null)?.closest<HTMLElement>(PRESS);
  if (!el || (el as HTMLButtonElement).disabled) return;
  const r = el.getBoundingClientRect();
  if (getComputedStyle(el).position === 'static') el.classList.add('lg-host');
  const layer = document.createElement('span');
  layer.className = 'lg-ripple';
  layer.setAttribute('aria-hidden', 'true');
  const dot = document.createElement('i');
  dot.style.left = `${e.clientX - r.left}px`;
  dot.style.top = `${e.clientY - r.top}px`;
  dot.style.setProperty('--d', `${Math.max(r.width, r.height) * 2.4}px`);
  layer.append(dot);
  el.append(layer);
  window.setTimeout(() => layer.remove(), 720);
}

export function initLiquid(): void {
  scan();
  let queued = 0;
  new MutationObserver(() => {
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      scan();
    });
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('pointerdown', ripple, { passive: true });
}
