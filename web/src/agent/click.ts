import { distance, fold } from './intents.ts';

/**
 * « Ouvre la fiche du TD 0 », « clique sur Annales » : trouver, parmi les boutons et les liens de la page, celui dont l'étiquette dit ça.
 * Sans DOM : le choix se fait ici (testé) à partir d'une description de chaque contrôle ; le geste (dom.ts) ne fait que collecter et cliquer.
 */

export interface Control {
  /** Son étiquette, sans accent ni majuscule. */
  text: string;
  /** Le code de la carte qui le contient (« td0 »), s'il y en a un : sert à départager quatre boutons « Fiche du TD ». */
  code: string | null;
}

export type Pick = { status: 'ok'; index: number } | { status: 'none' } | { status: 'many'; count: number };

const FILLER = new Set('le la les l un une des du de d ce cet cette ces mon ma mes sur a au aux en se me moi stp svp plait s il te'.split(' '));

/** Ce qu'on ne clique jamais sur un simple « ouvre » : effacer, quitter, envoyer, signaler, marquer comme vu. */
export const FORBIDDEN = /(supprim|efface|reinit|deconnex|quitter|envoy|publi|signaler|chapitre vu|terminer|valider)/;

/** Ce qu'il faut chercher dans l'étiquette, et le code éventuel (« fiche du TD 0 » : mots « fiche td », code « td0 »). */
export function parseLabel(raw: string): { words: string[]; code: string | null } {
  const parts = fold(raw).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  let code: string | null = null;
  const words: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i]!;
    if (/^\d+$/.test(w) && words.length) {
      code = `${words[words.length - 1]}${w}`;
    } else if (/^[a-z]{1,4}\d+$/.test(w)) {
      code = w;
      words.push(w.replace(/\d+$/, ''));
    } else if (!FILLER.has(w)) words.push(w);
  }
  return { words, code };
}

/** Le mot demandé se retrouve-t-il dans l'étiquette (début de mot, à une faute près pour un mot d'au moins 5 lettres) ? */
function found(word: string, labelWords: string[]): boolean {
  return labelWords.some((l) => l.startsWith(word) || (word.length >= 5 && l.length >= 5 && distance(word, l, 1) <= 1) || (word.length >= 4 && word.startsWith(l) && l.length >= 4));
}

/** Choisit le contrôle demandé. `many` : plusieurs conviennent aussi bien, sans code pour les départager. */
export function pickControl(label: string, controls: Control[]): Pick {
  const { words, code } = parseLabel(label);
  if (!words.length) return { status: 'none' };
  const scored: { index: number; size: number }[] = [];
  controls.forEach((c, index) => {
    if (FORBIDDEN.test(c.text) || !c.text) return;
    if (code && c.code !== code) return;
    const labelWords = c.text.replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
    if (!words.every((w) => found(w, labelWords))) return;
    scored.push({ index, size: labelWords.length });
  });
  if (!scored.length) return { status: 'none' };
  // Le plus court qui convient : « Fiche du TD » plutôt qu'un lien qui reprend les mêmes mots dans une longue phrase.
  const best = Math.min(...scored.map((s) => s.size));
  const top = scored.filter((s) => s.size === best);
  if (top.length > 1 && !code && new Set(top.map((s) => controls[s.index]!.text)).size === 1) return { status: 'many', count: top.length };
  return { status: 'ok', index: top[0]!.index };
}

/** Le début d'une phrase de clic : « ouvre la fiche du TD 0 » donne « fiche du TD 0 ». `null` : ce n'est pas une demande de clic. */
export function clickTarget(t: string): string | null {
  const m = /^(ouvre|ouvrir|clique|cliquer|appuie|appuyer|selectionne|choisis|lance)( |$)(.*)$/.exec(t);
  if (!m) return null;
  const rest = m[3]!
    .replace(/\b(s il te plait|s il vous plait|stp|svp)\b/g, ' ')
    .replace(/^((sur|moi|le|la|les|l|un|une|ce|cette|mon|ma|mes|du|de la|des|d) )+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Un nom de bouton est court : une longue phrase ou une suite de signes n'en est pas un.
  return rest.length >= 2 && rest.length <= 50 && rest.split(' ').length <= 8 && /[a-z]{2}/.test(rest) ? rest : null;
}
