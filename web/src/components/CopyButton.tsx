import { useState } from 'react';
import { Icon } from './Icon';

/**
 * Bouton de copie. Si le presse-papiers est refusé (page servie sans HTTPS, par
 * exemple), on ne casse rien : le texte reste sélectionnable à la main.
 */
export function CopyButton({ text, label = 'Copier' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      window.setTimeout(() => setDone(false), 2000);
    } catch {
      /* presse-papiers refusé : le bloc reste lisible et sélectionnable */
    }
  }

  return (
    <button type="button" className="btn btn--sm connect__copy" onClick={() => void copy()}>
      <Icon name={done ? 'check' : 'file'} />
      {done ? 'Copié' : label}
      <span className="sr-only" aria-live="polite">{done ? 'Copié dans le presse-papiers' : ''}</span>
    </button>
  );
}
