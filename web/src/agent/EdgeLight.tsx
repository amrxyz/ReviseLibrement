import { useEffect, useState } from 'react';
import type { EdgeTone } from './signals';

/** Combien de temps la lumière met à faire le tour de l'écran, puis on retire l'élément. */
const SWEEP_MS = 2600;

/**
 * La lumière qui fait le tour de l'écran quand l'agent veut te conseiller ou agit dans l'application (signals.ts : `edge`). Un seul tour,
 * puis elle s'efface ; elle ne reçoit jamais le pointeur. Sans animation (réglage du système), elle apparaît et s'éteint doucement.
 */
export function EdgeLight() {
  const [shown, setShown] = useState<{ n: number; tone: EdgeTone } | null>(null);

  useEffect(() => {
    let n = 0;
    let timer = 0;
    const on = (e: Event) => {
      window.clearTimeout(timer);
      setShown({ n: ++n, tone: (e as CustomEvent<EdgeTone>).detail });
      timer = window.setTimeout(() => setShown(null), SWEEP_MS + 200);
    };
    window.addEventListener('agent:edge', on);
    return () => {
      window.removeEventListener('agent:edge', on);
      window.clearTimeout(timer);
    };
  }, []);

  if (!shown) return null;
  return (
    <div key={shown.n} className={`edge edge--${shown.tone}`} aria-hidden="true">
      <i className="edge__glow" />
      <i className="edge__line" />
    </div>
  );
}
