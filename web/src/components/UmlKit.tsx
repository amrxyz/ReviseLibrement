import { useCallback, useState } from 'react';
import type { EdgeKind, NodeKind } from '../uml';
import { EDGE_KINDS, KIND_NAME, NODE_KIND_NAME, NODE_KINDS } from '../umlPractice';
import { EdgeSample } from './Uml';

/**
 * Pièces communes de l'atelier UML (pages/UmlPattern.tsx, pages/UmlWorkshop.tsx) : choisir une relation par son dessin,
 * retenir les meilleurs scores sur l'appareil.
 */

/** Les six relations en boutons, chacune avec son dessin : on apprend le trait en même temps que le nom. */
export function KindPicker({ value, onPick, disabled, right, wrong }: {
  value?: EdgeKind | null;
  onPick: (k: EdgeKind) => void;
  disabled?: boolean;
  /** Après correction : la bonne réponse (en vert) et le choix faux (en rouge). */
  right?: EdgeKind;
  wrong?: EdgeKind;
}) {
  return (
    <div className="umlk-kinds" role="radiogroup" aria-label="Nature de la relation">
      {EDGE_KINDS.map((k) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          disabled={disabled}
          className={`umlk-kind${value === k ? ' is-on' : ''}${right === k ? ' is-right' : ''}${wrong === k ? ' is-wrong' : ''}`}
          onClick={() => onPick(k)}
        >
          <EdgeSample kind={k} width={54} />
          <span>{KIND_NAME[k]}</span>
        </button>
      ))}
    </div>
  );
}

export function KindSelect({ value, onChange, label, disabled }: { value: EdgeKind | ''; onChange: (k: EdgeKind) => void; label: string; disabled?: boolean }) {
  return (
    <select className="umlk-select" aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as EdgeKind)}>
      <option value="" disabled>relation…</option>
      {EDGE_KINDS.map((k) => <option key={k} value={k}>{KIND_NAME[k]}</option>)}
    </select>
  );
}

export function NodeKindSelect({ value, onChange, label, disabled }: { value: NodeKind | ''; onChange: (k: NodeKind) => void; label: string; disabled?: boolean }) {
  return (
    <select className="umlk-select" aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as NodeKind)}>
      <option value="" disabled>nature…</option>
      {NODE_KINDS.map((k) => <option key={k} value={k}>{NODE_KIND_NAME[k]}</option>)}
    </select>
  );
}

/* ───────────── Progression, retenue sur l'appareil ───────────── */

const KEY = 'revise.uml.progress';
type Progress = Record<string, number>;

function readProgress(): Progress {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Progress;
  } catch {
    return {};
  }
}

/** Meilleur score de chaque exercice (« decorator/structure/construire » → 0..1). */
export function useUmlProgress() {
  const [progress, setProgress] = useState<Progress>(readProgress);
  const record = useCallback((key: string, score: number) => {
    setProgress((cur) => {
      if ((cur[key] ?? -1) >= score) return cur;
      const next = { ...cur, [key]: score };
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* stockage indisponible : on garde la valeur en mémoire */ }
      return next;
    });
  }, []);
  return { progress, record };
}

/** Brouillon d'un exercice (diagramme en cours), gardé sur l'appareil pour reprendre plus tard. */
export function useDraft<T>(key: string, initial: () => T): [T, (v: T | ((cur: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(`revise.uml.draft.${key}`);
      return raw ? (JSON.parse(raw) as T) : initial();
    } catch {
      return initial();
    }
  });
  const set = useCallback((v: T | ((cur: T) => T)) => {
    setValue((cur) => {
      const next = typeof v === 'function' ? (v as (c: T) => T)(cur) : v;
      try { localStorage.setItem(`revise.uml.draft.${key}`, JSON.stringify(next)); } catch { /* idem */ }
      return next;
    });
  }, [key]);
  return [value, set];
}

export function ScoreLine({ score, label = 'Score' }: { score: number; label?: string }) {
  const pct = Math.round(score * 100);
  return (
    <p className={`umlk-score${pct === 100 ? ' is-perfect' : pct >= 70 ? ' is-good' : ''}`}>
      <span>{label}</span>
      <strong className="mono">{pct} %</strong>
      <span className="umlk-score__bar" aria-hidden><span style={{ width: `${pct}%` }} /></span>
    </p>
  );
}
