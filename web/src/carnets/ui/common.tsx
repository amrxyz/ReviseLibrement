/** Petites pièces communes aux écrans des carnets : dialogue, menu, miniature d'une page. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../../components/Icon';
import { useFocusTrap } from '../../focus';
import type { Media } from '../media';
import { pageToCanvas } from '../render';
import type { CarnetStore } from '../store';
import type { Page } from '../types';

export function Dialog({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  // Sur <body> : aucun ancêtre avec `transform` ne doit déplacer un élément fixe.
  return createPortal(
    <div className="nb-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`nb-dialog${wide ? ' nb-dialog--wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="nb-dialog__head">
          <h2>{title}</h2>
          <button type="button" className="nb-tool" onClick={onClose} aria-label="Fermer"><Icon name="x" /></button>
        </header>
        {children}
      </div>
    </div>,
    document.body
  );
}

export interface MenuItem { label: string; icon?: IconName; onClick(): void; danger?: boolean; checked?: boolean; disabled?: boolean }

/** Un menu qui s'ouvre sous son bouton, sans sortir de l'écran. */
export function Menu({ label, icon, items, className, children }: { label: string; icon?: IconName; items: (MenuItem | 'sep')[]; className?: string; children?: ReactNode }) {
  const [at, setAt] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(panel, !!at);
  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) {
        e.stopPropagation();
        setAt(null);
      }
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close, true);
    };
  }, [at]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className ?? 'nb-tool'}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={() => {
          if (at) return setAt(null);
          const r = button.current!.getBoundingClientRect();
          const right = Math.max(8, window.innerWidth - r.right);
          // Près du bas de l'écran, le menu s'ouvre vers le haut.
          setAt(r.top > window.innerHeight * 0.6 ? { bottom: window.innerHeight - r.top + 6, right } : { top: r.bottom + 6, right });
        }}
      >
        {icon && <Icon name={icon} />}
        {children}
      </button>
      {at &&
        createPortal(
          <div
            ref={panel}
            className="nb-menu"
            role="menu"
            style={{
              top: at.top === undefined ? undefined : Math.min(at.top, window.innerHeight - 80),
              bottom: at.bottom,
              right: Math.min(at.right, window.innerWidth - 250),
              maxHeight: window.innerHeight - (at.top === undefined ? at.bottom! : Math.min(at.top, window.innerHeight - 80)) - 12
            }}
          >
            {items.map((it, i) =>
              it === 'sep' ? (
                <hr key={i} />
              ) : (
                <button
                  key={i}
                  type="button"
                  role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={it.checked}
                  className={it.danger ? 'nb-menu__item nb-menu__item--danger' : 'nb-menu__item'}
                  disabled={it.disabled}
                  onClick={() => {
                    setAt(null);
                    it.onClick();
                  }}
                >
                  {it.icon ? <Icon name={it.icon} /> : <span className="icon" />}
                  <span>{it.label}</span>
                  {it.checked && <Icon name="check" className="nb-menu__check" />}
                </button>
              )
            )}
          </div>,
          document.body
        )}
    </>
  );
}

/** La miniature d'une page, dessinée quand elle arrive à l'écran et refaite quand la page change. */
export function Thumb({ store, media, page, version = 0, width = 150 }: { store: CarnetStore; media: Media; page: Page; version?: number; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => setVisible(entries.some((e) => e.isIntersecting)), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const timer = setTimeout(
      async () => {
        const elements = await store.elements(page.id);
        const scale = (width * Math.min(window.devicePixelRatio || 1, 2)) / page.w;
        const drawn = await pageToCanvas(page, elements, media, scale);
        const el = ref.current;
        if (!alive || !el) return;
        el.width = drawn.width;
        el.height = drawn.height;
        el.getContext('2d')!.drawImage(drawn, 0, 0);
        drawn.width = 0;
      },
      version ? 400 : 0
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [visible, store, media, page.id, page.stamp, version, width]);
  return <canvas ref={ref} className="nb-thumb" style={{ aspectRatio: `${page.w} / ${page.h}` }} width={2} height={3} aria-hidden />;
}

export function Swatches({ colors, value, onChange, label }: { colors: string[]; value: string; onChange(c: string): void; label: string }) {
  return (
    <div className="nb-swatches" role="group" aria-label={label}>
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          className={`nb-swatch${c === 'ink' ? ' nb-swatch--ink' : ''}`}
          style={c === 'ink' ? undefined : { background: c }}
          aria-pressed={value === c}
          aria-label={COLOR_NAMES[c] ?? c}
          title={COLOR_NAMES[c] ?? c}
          onClick={() => onChange(c)}
        />
      ))}
      <label className="nb-swatch nb-swatch--custom" title="Autre couleur">
        <input type="color" aria-label="Autre couleur" value={value.startsWith('#') ? value : '#1d4ed8'} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}

const COLOR_NAMES: Record<string, string> = {
  ink: 'Encre (noir, ou blanc sur papier sombre)', '#1d4ed8': 'Bleu', '#c62828': 'Rouge', '#15803d': 'Vert', '#7c3aed': 'Violet', '#ea580c': 'Orange', '#0e7490': 'Canard', '#db2777': 'Rose', '#6b7280': 'Gris',
  '#fde047': 'Jaune', '#86efac': 'Vert clair', '#93c5fd': 'Bleu clair', '#f9a8d4': 'Rose clair', '#fdba74': 'Pêche'
};
