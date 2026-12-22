/**
 * Largeur du panneau du PDF d'origine (CM, TD) selon la largeur de la fenêtre.
 * À partir de 1000 px (iPad en paysage compris) le panneau se loge à droite et la page se serre à gauche : il faut donc
 * toujours laisser assez de place à la page. En dessous de 1000 px il la recouvre entièrement (CSS : width 100vw).
 */
export const PANEL_MIN = 340;
/** Place minimale laissée à la page, panneau ouvert (largeur de fenêtre ≥ 1000 px). */
export const PAGE_MIN = 480;
/** Espace entre la page et le panneau (cf. --source-w dans shell.css : largeur + 16 px). */
export const PANEL_GAP = 16;
/** Sous cette largeur de fenêtre, le panneau couvre tout l'écran. */
export const SIDE_BY_SIDE_FROM = 1000;

/** Largeur d'origine du panneau. */
export const defaultPanelWidth = (inner: number): number => Math.min(620, Math.round(inner * 0.4));

/** Largeur maximale que l'on peut lui donner. */
export function maxPanelWidth(inner: number): number {
  if (inner < SIDE_BY_SIDE_FROM) return Math.max(PANEL_MIN, inner - 120);
  return Math.max(PANEL_MIN, inner - PAGE_MIN - PANEL_GAP);
}

export const clampPanelWidth = (w: number, inner: number): number => Math.round(Math.min(maxPanelWidth(inner), Math.max(PANEL_MIN, w)));

/** Largeur qui reste à la page quand le panneau fait `w` (fenêtre ≥ 1000 px). */
export const pageRoom = (inner: number, w: number): number => inner - w - PANEL_GAP;
