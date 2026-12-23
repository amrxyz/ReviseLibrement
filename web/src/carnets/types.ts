/**
 * Carnets : le modèle de données. Tout vit sur l'appareil (IndexedDB) ; rien de tout ceci ne passe par le serveur.
 *
 * Chaque enregistrement porte un `stamp` (horloge logique, voir ids.ts). Entre deux appareils, pour un même identifiant,
 * le plus grand `stamp` gagne. Les traits d'une page ont chacun leur identifiant : ce que deux appareils écrivent sur la
 * même page s'additionne. Une suppression est une pierre tombale (`deleted`), sinon l'autre appareil « ramènerait » l'objet.
 */
/** Les modèles de feuilles (dessinés dans papers.ts). */
export type PaperKind =
  | 'blank' | 'ruled' | 'ruledNarrow' | 'ruledWide' | 'seyes' | 'grid' | 'gridLarge' | 'dots'
  | 'cornell' | 'lecture' | 'columns' | 'exam' | 'flashcards'
  | 'todo' | 'day' | 'week' | 'month' | 'project' | 'tablegrid'
  | 'millimeter' | 'axes' | 'isometric' | 'hex' | 'music' | 'storyboard' | 'mindmap';
export type PaperColor = 'white' | 'cream' | 'yellow' | 'mint' | 'sky' | 'rose' | 'dark' | 'black' | 'board';

export interface Rec {
  id: string;
  stamp: string;
  deleted?: boolean;
}

export interface Notebook extends Rec {
  type: 'notebook' | 'folder';
  parentId: string | null;
  name: string;
  /** Couleur de la couverture. */
  color: string;
  /** Motif de la couverture (ui/CoverArt.tsx) ; absent ou « page » : la première page sert de couverture. */
  cover?: string;
  /** Réglages des nouvelles pages. */
  paper: PaperKind;
  paperColor: PaperColor;
  landscape: boolean;
  createdAt: number;
  /** Dans la corbeille depuis (récupérable) ; `deleted` = supprimé pour de bon. */
  trashedAt: number | null;
  favorite?: boolean;
}

export interface Page extends Rec {
  notebookId: string;
  /** Rang dans le carnet : des valeurs non entières permettent d'insérer sans renuméroter. */
  order: number;
  paper: PaperKind;
  paperColor: PaperColor;
  w: number;
  h: number;
  /** Fond issu d'un PDF importé : le fichier (asset) et le numéro de page (à partir de 1). */
  pdf?: { asset: string; page: number } | null;
  /** Texte de la page PDF, pour la recherche. */
  pdfText?: string;
  bookmarked?: boolean;
  createdAt: number;
}

export type PenTool = 'ball' | 'fountain' | 'brush' | 'highlighter';
export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle';

interface ElementBase extends Rec {
  pageId: string;
  /** Ordre d'empilement (l'heure de création). */
  z: number;
}
export interface StrokeElement extends ElementBase {
  type: 'stroke';
  tool: PenTool;
  color: string;
  width: number;
  /** À plat : x, y, pression, x, y, pression… */
  points: number[];
}
export interface ShapeElement extends ElementBase {
  type: 'shape';
  shape: ShapeKind;
  color: string;
  width: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Triangle reconnu à main levée : ses trois sommets (x, y). */
  pts?: number[];
  fill?: boolean;
}
export interface TextElement extends ElementBase {
  type: 'text';
  x: number;
  y: number;
  w: number;
  /** Hauteur mesurée au rendu (pour la sélection). */
  h: number;
  text: string;
  size: number;
  color: string;
  bold?: boolean;
}
export interface ImageElement extends ElementBase {
  type: 'image';
  x: number;
  y: number;
  w: number;
  h: number;
  asset: string;
}
/** Ruban « cache » : il recouvre une réponse, un toucher la révèle (pour s'interroger). */
export interface TapeElement extends ElementBase {
  type: 'tape';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}
/** Un tableau : on écrit dedans au stylet, ou on tape le texte d'une case. */
export interface TableElement extends ElementBase {
  type: 'table';
  x: number;
  y: number;
  w: number;
  h: number;
  rows: number;
  cols: number;
  color: string;
  /** La première ligne est un en-tête. */
  header?: boolean;
  /** Texte tapé, ligne après ligne (`ligne * cols + colonne`). */
  cells?: string[];
}
export type Element = StrokeElement | ShapeElement | TextElement | ImageElement | TapeElement | TableElement;

export interface Asset {
  id: string;
  mime: string;
  size: number;
  data: ArrayBuffer;
  createdAt: number;
}

export const PAGE_W = 1000;
export const PAGE_H = 1414;

export const PAPER_COLORS: { id: PaperColor; label: string; fill: string }[] = [
  { id: 'white', label: 'Blanc', fill: '#ffffff' },
  { id: 'cream', label: 'Crème', fill: '#fbf5e4' },
  { id: 'yellow', label: 'Jaune', fill: '#fdf3b4' },
  { id: 'mint', label: 'Menthe', fill: '#e5f6ea' },
  { id: 'sky', label: 'Ciel', fill: '#e6f1fc' },
  { id: 'rose', label: 'Rose', fill: '#fdeaf0' },
  { id: 'dark', label: 'Sombre', fill: '#17181c' },
  { id: 'black', label: 'Noir', fill: '#000000' },
  { id: 'board', label: 'Tableau vert', fill: '#1f3d33' }
];
export const isDarkPaper = (c: PaperColor): boolean => c === 'dark' || c === 'black' || c === 'board';

/** « ink » suit le papier (noir sur papier clair, blanc sur papier sombre). */
export const PEN_COLORS = ['ink', '#1d4ed8', '#c62828', '#15803d', '#7c3aed', '#ea580c', '#0e7490', '#db2777', '#6b7280'];
export const HIGHLIGHT_COLORS = ['#fde047', '#86efac', '#93c5fd', '#f9a8d4', '#fdba74'];
export const COVER_COLORS = ['#4f46e5', '#2563eb', '#0e7490', '#0f766e', '#15803d', '#4d7c0f', '#b45309', '#ea580c', '#c62828', '#be185d', '#a21caf', '#6d28d9', '#334155', '#18181b', '#78716c', '#e8a0a8'];

export function resolveColor(color: string, paper: PaperColor): string {
  return color === 'ink' ? (isDarkPaper(paper) ? '#f4f4f5' : '#16181d') : color;
}
