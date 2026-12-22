/**
 * Boîte à outils des labos : un cadre, une scène, des contrôles et un lecteur pas à pas.
 * Chaque labo compose ces pièces ; aucun ne redéfinit son propre curseur ou ses propres boutons.
 */
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';

/** Palette catégorielle des labos : une teinte par entité (thread, processus, pod, flux…). */
export const C = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'] as const;
export const cat = (i: number) => C[((i % C.length) + C.length) % C.length]!;

/** Scène + panneau de commandes, côte à côte sur grand écran, empilés sur téléphone. */
export function LabLayout({ stage, controls, wide }: { stage: ReactNode; controls: ReactNode; wide?: boolean }) {
  return (
    <div className={`lab-layout${wide ? ' lab-layout--wide' : ''}`}>
      <div className="lab-stage">{stage}</div>
      <div className="lab-controls">{controls}</div>
    </div>
  );
}

/** Groupe de commandes titré. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="lab-group">
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}

export function Slider({
  label, value, min, max, step = 1, onChange, format = (v) => String(v), hint
}: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void;
  format?: (v: number) => string; hint?: string;
}) {
  const id = useId();
  const pctv = ((value - min) / (max - min || 1)) * 100;
  return (
    <div className="lab-slider">
      <label htmlFor={id}>
        <span>{label}</span>
        <output className="mono" htmlFor={id}>{format(value)}</output>
      </label>
      <input
        id={id} type="range" min={min} max={max} step={step} value={value}
        style={{ ['--fill' as string]: `${pctv}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <small>{hint}</small>}
    </div>
  );
}

export interface SegOption<T extends string | number> { value: T; label: string; color?: string }
export function Seg<T extends string | number>({ label, value, options, onChange }: { label?: string; value: T; options: SegOption<T>[]; onChange: (v: T) => void }) {
  return (
    <div className="lab-seg-wrap">
      {label && <span className="lab-seg-label">{label}</span>}
      <div className="lab-seg" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o.value)} type="button" role="radio" aria-checked={o.value === value}
            style={o.color ? ({ ['--seg' as string]: o.color } as CSSProperties) : undefined}
            onClick={() => onChange(o.value)}
          >
            {o.color && <i className="lab-dot" aria-hidden />}
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="lab-toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="lab-toggle__track" aria-hidden><i /></span>
      <span className="lab-toggle__text">{label}{hint && <small>{hint}</small>}</span>
    </label>
  );
}

export function Btn({ icon, children, onClick, tone, disabled, pressed }: { icon?: IconName; children: ReactNode; onClick: () => void; tone?: 'primary' | 'danger' | 'quiet'; disabled?: boolean; pressed?: boolean }) {
  return (
    <button type="button" className={`btn btn--sm${tone ? ` btn--${tone}` : ''}`} onClick={onClick} disabled={disabled} aria-pressed={pressed}>
      {icon && <Icon name={icon} />}{children}
    </button>
  );
}

/** Mesures du labo : une ligne par grandeur, valeur en mono, teinte d'encre selon l'état. */
export function Readout({ items }: { items: { label: string; value: ReactNode; tone?: 'blue' | 'red' | 'green' | 'amber' | 'ink'; color?: string }[] }) {
  return (
    <dl className="lab-readout">
      {items.map((it) => (
        <div key={it.label} className={`lab-readout__row lab-tone--${it.tone ?? 'ink'}`} style={it.color ? ({ ['--tone' as string]: it.color } as CSSProperties) : undefined}>
          <dt>{it.label}</dt>
          <dd className="mono">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Legend({ items }: { items: { color: string; label: string; dashed?: boolean }[] }) {
  return (
    <ul className="lab-legend">
      {items.map((it) => (
        <li key={it.label}><i className={it.dashed ? 'is-dashed' : ''} style={{ background: it.dashed ? undefined : it.color, borderColor: it.color }} aria-hidden />{it.label}</li>
      ))}
    </ul>
  );
}

/** Ce que le labo fait voir : la phrase du cours qu'on vient de vérifier soi-même. */
export function Notes({ items }: { items: { tone?: 'blue' | 'red' | 'green' | 'amber'; text: ReactNode }[] }) {
  return (
    <ul className="lab-notes">
      {items.map((it, i) => (
        <li key={i} className={`lab-tone--${it.tone ?? 'blue'}`}><Icon name="lightbulb" /><span>{it.text}</span></li>
      ))}
    </ul>
  );
}

/** Message d'état sous la scène (« trouvé en 12 étapes », « paquet refusé par la ligne 2 »…). */
export function Status({ tone = 'blue', children }: { tone?: 'blue' | 'red' | 'green' | 'amber'; children: ReactNode }) {
  return <p className={`lab-status lab-tone--${tone}`} role="status"><Icon name={tone === 'red' ? 'errors' : tone === 'green' ? 'check' : 'info'} />{children}</p>;
}

const reduce = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Lecteur pas à pas : `advance` fait un pas et dit s'il en reste. En lecture, un pas toutes les
 * `delay` ms ; « mouvement réduit » ne coupe pas la simulation (c'est un changement d'état),
 * il l'accélère seulement pour éviter les longues séquences animées.
 */
export function usePlayer(advance: () => boolean, delay = 650) {
  const [playing, setPlaying] = useState(false);
  const adv = useRef(advance);
  adv.current = advance;
  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => {
      if (!adv.current()) setPlaying(false);
    }, reduce() ? Math.min(delay, 250) : delay);
    return () => window.clearInterval(t);
  }, [playing, delay]);
  const step = useCallback(() => {
    setPlaying(false);
    adv.current();
  }, []);
  return { playing, setPlaying, toggle: () => setPlaying((p) => !p), step };
}

export function Transport({ playing, onToggle, onStep, onReset, done, stepLabel = 'Pas suivant' }: { playing: boolean; onToggle: () => void; onStep: () => void; onReset: () => void; done?: boolean; stepLabel?: string }) {
  return (
    <div className="lab-transport">
      <Btn icon={playing ? 'pause' : 'start'} tone="primary" onClick={onToggle} disabled={done && !playing}>{playing ? 'Pause' : 'Lecture'}</Btn>
      <Btn icon="stepNext" onClick={onStep} disabled={done}>{stepLabel}</Btn>
      <Btn icon="refresh" tone="quiet" onClick={onReset}>Recommencer</Btn>
    </div>
  );
}

/** Échelle linéaire pour les scènes SVG. */
export const scale = (d0: number, d1: number, r0: number, r1: number) => (v: number) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);

/** Nombre à la française, avec un nombre de décimales borné. */
export const fr = (v: number, digits = 2) =>
  Number.isFinite(v) ? v.toLocaleString('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: 0 }) : '—';
