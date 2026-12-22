import { useEffect, useState } from 'react';
import type { Aid } from '../api';
import { Icon, type IconName } from './Icon';
import { Markdown, Mi } from './Markdown';

const KIND: Record<Aid['kind'], { label: string; icon: IconName }> = {
  formule: { label: 'La formule à utiliser', icon: 'sparkle' },
  methode: { label: 'Comment procéder', icon: 'check' },
  piege: { label: 'Le piège à éviter', icon: 'errors' },
  rappel: { label: 'Rappel de cours', icon: 'lightbulb' }
};

const STORE = 'rv_aids_all';
const read = (): boolean => {
  try { return localStorage.getItem(STORE) === '1'; } catch { return false; }
};

/**
 * Aides d'un exercice : cachées par défaut, une par une. L'étudiant ouvre celle dont il a besoin, ou choisit de
 * les afficher toutes (le choix est retenu sur cet appareil). Le nombre d'aides ouvertes est remonté pour l'historique.
 */
export function Aids({ aids, onOpened }: { aids: Aid[]; onOpened?: (n: number) => void }) {
  const [all, setAll] = useState(read);
  const [open, setOpen] = useState<Set<number>>(new Set());
  useEffect(() => {
    onOpened?.(all ? aids.length : open.size);
  }, [all, open, aids.length, onOpened]);
  if (!aids.length) return null;

  const toggle = (i: number) => setOpen((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const setAllShown = (v: boolean) => {
    setAll(v);
    try { localStorage.setItem(STORE, v ? '1' : '0'); } catch { /* sans stockage, le choix ne dure que sur cette page */ }
  };

  return (
    <section className="aids" aria-label="Aides">
      <div className="aids__bar">
        <span className="label">Aides</span>
        <label className="aids__all">
          <input type="checkbox" checked={all} onChange={(e) => setAllShown(e.target.checked)} />
          Tout afficher
        </label>
      </div>
      <div className="aids__chips">
        {aids.map((a, i) => {
          const k = KIND[a.kind];
          const shown = all || open.has(i);
          return (
            <button key={i} className={`aid-chip aid-chip--${a.kind}${shown ? ' aid-chip--on' : ''}`} aria-expanded={shown} disabled={all} onClick={() => toggle(i)}>
              <Icon name={k.icon} /> {a.title ? <Mi>{a.title}</Mi> : k.label}
              <span className="aid-chip__state">{shown ? 'masquer' : 'afficher'}</span>
            </button>
          );
        })}
      </div>
      {aids.map((a, i) => (all || open.has(i)) && (
        <div key={i} className={`aid aid--${a.kind}`}>
          <p className="aid__title"><Icon name={KIND[a.kind].icon} />{a.title ? <Mi>{a.title}</Mi> : KIND[a.kind].label}</p>
          <Markdown>{a.body}</Markdown>
        </div>
      ))}
    </section>
  );
}
