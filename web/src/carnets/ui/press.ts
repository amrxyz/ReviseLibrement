/**
 * Des boutons qui répondent à coup sûr au stylet et au doigt.
 *
 * Safari ne fabrique pas de « clic » quand la paume est posée ailleurs sur l'écran (deux contacts à la fois), ni quand la
 * pointe glisse un peu pendant le toucher. En prise de notes, les deux arrivent tout le temps : on déclenche donc le bouton
 * dès que le contact se lève dessus (événements « pointer », qui, eux, arrivent toujours) et on avale le clic natif qui
 * suivrait éventuellement. La souris et le clavier gardent le comportement normal.
 */

const BUTTONS = 'button, a[href]';
const AREAS = '.nb, .nb-menu, .nb-backdrop';
const SLOP = 24;

export function instantPress(): () => void {
  const downs = new Map<number, { el: HTMLElement; x: number; y: number; t: number }>();
  let last: { el: Element; t: number } | null = null;

  const down = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' || e.button > 0 || e.width > 110 || e.height > 110) return;
    const el = (e.target as Element | null)?.closest<HTMLElement>(BUTTONS);
    if (!el || !el.closest(AREAS) || (el as HTMLButtonElement).disabled) return;
    downs.set(e.pointerId, { el, x: e.clientX, y: e.clientY, t: e.timeStamp });
  };
  const up = (e: PointerEvent) => {
    const d = downs.get(e.pointerId);
    downs.delete(e.pointerId);
    if (!d || !d.el.isConnected) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > SLOP || e.timeStamp - d.t > 900) return;
    d.el.click(); // clic « fabriqué » : `isTrusted` vaut false, il passe le filtre ci-dessous
    last = { el: d.el, t: performance.now() };
  };
  // Un défilement commencé sur le bouton (liste des pages, barre qui dépasse) annule le toucher.
  const cancel = (e: PointerEvent) => void downs.delete(e.pointerId);
  const click = (e: MouseEvent) => {
    if (!e.isTrusted || !last || performance.now() - last.t > 700) return;
    const el = (e.target as Element | null)?.closest(BUTTONS);
    // Le même bouton, ou ce qui est apparu à sa place (menu, dialogue) juste sous le doigt : un seul toucher, une seule action.
    if (el === last.el || !last.el.isConnected || el?.closest('.nb-menu, .nb-backdrop')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      last = null;
    }
  };

  document.addEventListener('pointerdown', down, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', cancel, true);
  document.addEventListener('click', click, true);
  return () => {
    document.removeEventListener('pointerdown', down, true);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', cancel, true);
    document.removeEventListener('click', click, true);
  };
}

/**
 * Safari zoome toute la page quand on pince en dehors de la zone d'écriture (barres, réglages) : l'interface se retrouve
 * décalée et coupée. Tant que l'éditeur est ouvert, seul le carnet zoome.
 */
export function lockPageZoom(): () => void {
  const stop = (e: Event) => e.preventDefault();
  const types = ['gesturestart', 'gesturechange', 'gestureend'];
  for (const t of types) document.addEventListener(t, stop, { passive: false });
  return () => {
    for (const t of types) document.removeEventListener(t, stop);
  };
}
