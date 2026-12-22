import type { SourceRef, SubjectSummary } from './api';

/** Teinte OKLCH approchée (0–360) d'une couleur hexadécimale : la clarté est imposée par le thème, pas par la donnée. */
export function hueOf(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const x = c / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const r = lin((n >> 16) & 255), g = lin((n >> 8) & 255), b = lin(n & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return Math.round(((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360);
}

export const subjStyle = (color: string): React.CSSProperties => ({ ['--h' as string]: hueOf(color) });

export const pct = (x: number | null | undefined): string => (x === null || x === undefined ? '—' : `${Math.round(x * 100)} %`);

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export function shortDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ''}`;
}
export function longDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
export const countdown = (days: number | null): string =>
  days === null ? '' : days === 0 ? "aujourd'hui" : days === 1 ? 'demain' : `J-${days}`;

/** Heure d'un créneau : 510 → « 8 h 30 », 600 → « 10 h ». */
export const clockLabel = (min: number): string => `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`;
/** Durée : 90 → « 1 h 30 », 45 → « 45 min ». */
export const hoursLabel = (min: number): string =>
  min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`;

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export function inDays(ms: number): string {
  const diff = ms - Date.now();
  if (diff < 60_000) return 'maintenant';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} min`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} h`;
  const d = Math.round(diff / 86_400_000);
  return d === 1 ? '1 jour' : `${d} jours`;
}

/** Libellé court d'un fichier source : « CM1 », « TD2 », « Cours 4 »… à défaut, début du nom. */
export function fileLabel(file: string): string {
  const base = (file.split('/').pop() ?? file).replace(/\.pdf$/i, '');
  const m = /\b(CM|TD|TP|SE|Cours)\s*[-_]?\s*(\d+)/i.exec(base.replace(/_/g, ' '));
  if (m) return `${m[1]!.toUpperCase().replace('COURS', 'C')}${m[2]}`;
  const clean = base.replace(/[_-]+/g, ' ').trim();
  return clean.length > 12 ? `${clean.slice(0, 11)}…` : clean;
}

/** Code de catalogue d'une source : OPT·CM2·p.14 */
export function catalogCode(code: string, ref: SourceRef): string {
  const pages = ref.to && ref.to !== ref.page ? `${ref.page}–${ref.to}` : `${ref.page}`;
  return `${code}·${fileLabel(ref.file)}·p.${pages}`;
}

const onIos = (): boolean => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * Faut-il dessiner le PDF soi-même (components/PdfViewer.tsx) ? Sur un écran tactile (iPad, téléphone), l'aperçu PDF d'un cadre de page n'affiche que
 * la première page et ne défile pas : seul un ordinateur à souris garde l'aperçu du navigateur, qui sait ouvrir une page précise (#page=).
 */
export const needsOwnPdfViewer = (): boolean => onIos() || window.matchMedia('(pointer: coarse)').matches;

/**
 * Application installée sur l'écran d'accueil d'un iPad ou d'un iPhone : un lien qui ouvre le PDF dans l'application n'a aucun bouton retour,
 * on y reste enfermé. Le PDF s'y lit donc dans le panneau, jamais par un lien vers le fichier.
 */
export const trappedInInstalledApp = (): boolean =>
  onIos() && (window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

export const sourceUrl = (subjectId: string, ref: Pick<SourceRef, 'file' | 'page'>): string =>
  `/api/sources/${subjectId}/${ref.file.split('/').map(encodeURIComponent).join('/')}#page=${ref.page}`;

/** Titre d'un résultat de recherche : le serveur compose « Notion — Chapitre ». On sépare les deux pour que la notion reste lisible et que le chapitre passe au second plan. */
export { markParts } from './markParts';

export function splitHitTitle(title: string): { title: string; context?: string } {
  const i = title.lastIndexOf(' — ');
  return i < 0 ? { title } : { title: title.slice(0, i), context: title.slice(i + 3) };
}

export const byId = (list: SubjectSummary[] | undefined) => new Map((list ?? []).map((s) => [s.id, s]));

export const controlLabel = (c: 'ET' | 'CC' | 'CCI'): string => (c === 'ET' ? 'Examen terminal' : c === 'CC' ? 'Contrôle continu' : 'Contrôle continu intégral');

/** Provenance affichée : l'IA est nommée chaque fois qu'elle a écrit le texte, y compris quand elle transcrit le cours. */
export const originLabel: Record<string, string> = {
  cours: 'Cours, transcrit par IA',
  td: 'TD, transcrit par IA',
  corrige: 'Corrigé officiel',
  redige: 'Rédigé par IA',
  contributeur: 'Rédigé par un contributeur'
};
export const originHelp: Record<string, string> = {
  contributeur: 'Texte original écrit par une personne qui contribue au projet.',
  cours: "Repris d'une page du cours par l'IA (Claude). La citation est vérifiée mot pour mot dans le PDF par un programme ; la mise en forme et le résumé sont de l'IA.",
  td: "Énoncé repris d'une feuille de TD par l'IA (Claude). La citation est vérifiée dans le PDF par un programme.",
  corrige: "Repris d'un corrigé fourni par l'enseignant.",
  redige: "Écrit par l'IA (Claude), ce n'est pas dans le cours : reformulation, démonstration que la diapo laisse en blanc, question, exemple. Seule la page de référence est contrôlée."
};
export const trustLabel: Record<string, string> = {
  officiel: 'Corrigé officiel',
  calcul: 'Vérifié par calcul',
  relu: 'Relu',
  non_verifie: 'Non vérifié'
};
