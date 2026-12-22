import { useSyncExternalStore } from 'react';

/**
 * Ce que la page affichée dit à l'agent sur elle-même. Une fiche de cours peut s'afficher à une autre adresse que /chapitres/… (dans l'espace
 * d'une matière) : l'adresse seule ne suffit donc pas pour savoir quelle fiche l'étudiant a sous les yeux. La page l'annonce ici.
 */

let chapter: string | null = null;
const subs = new Set<() => void>();

export function setCurrentChapter(id: string | null): void {
  if (chapter === id) return;
  chapter = id;
  subs.forEach((f) => f());
}
export const getCurrentChapter = (): string | null => chapter;
export const useCurrentChapter = (): string | null =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => chapter
  );
