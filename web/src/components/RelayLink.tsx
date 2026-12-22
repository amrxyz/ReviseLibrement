import type { LinkView, Tone } from '../relayLink';

/**
 * La connexion « mon ordinateur », façon Réglages iOS, dans une fenêtre qui s'ouvre depuis un bouton de l'en-tête de l'assistante (elle ne prend
 * de place que quand on la demande) : l'état en une ligne avec l'interrupteur sur l'ordinateur, puis deux appareils reliés par un fil (plein
 * quand c'est connecté, animé pendant la connexion, coupé sinon), l'état de chacun et ce qu'il reste à faire. Elle s'affiche des deux côtés
 * (relayLink.ts calcule ce qu'elle dit).
 */

function Laptop() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4.5" y="5" width="15" height="10.5" rx="1.8" />
      <path d="M2.5 19h19" />
    </svg>
  );
}

function Phone() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="7" y="2.8" width="10" height="18.4" rx="2.4" />
      <path d="M10.6 18.2h2.8" />
    </svg>
  );
}

/** L'icône du bouton de l'en-tête : un ordinateur et un téléphone côte à côte. */
export function LinkIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="5.5" width="12" height="8.5" rx="1.5" />
      <path d="M1.2 17.5h14.6" />
      <rect x="16.8" y="9" width="5" height="9" rx="1.4" />
    </svg>
  );
}

/** La couleur du point posé sur le bouton de l'en-tête : vert connecté, orange en cours ou à surveiller, gris sinon. */
export function linkDot(view: LinkView): 'ok' | 'wait' | 'warn' | 'off' {
  if (view.computer.tone === 'warn' || view.device.tone === 'warn') return 'warn';
  return view.link;
}

/** La pastille d'état posée sur l'icône : coche, points qui tournent, point d'exclamation ou rien. */
function Badge({ tone }: { tone: Tone }) {
  return (
    <span className={`rl__badge rl__badge--${tone}`} aria-hidden="true">
      {tone === 'ok' && (
        <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2.4 6.4l2.3 2.3 4.9-5.2" />
        </svg>
      )}
      {tone === 'warn' && <b>!</b>}
      {tone === 'wait' && <i />}
    </span>
  );
}

function Node({ icon, name, tone, label }: { icon: 'pc' | 'phone'; name: string; tone: Tone; label: string }) {
  return (
    <div className="rl__node">
      <span className={`rl__icon rl__icon--${icon} rl__icon--${tone}`}>
        {icon === 'pc' ? <Laptop /> : <Phone />}
        <Badge tone={tone} />
      </span>
      <span className="rl__name">{name}</span>
      <span className={`rl__state rl__state--${tone}`}>{label}</span>
    </div>
  );
}

export interface RelayLinkProps {
  view: LinkView;
  /** Le titre de la fenêtre. */
  title: string;
  /** Les noms affichés sous les deux icônes. */
  names: { computer: string; device: string };
  /** Une phrase sous l'état : ce que fait cet appareil dans la connexion. */
  about?: string;
  /** L'interrupteur « servir mes autres appareils » (ordinateur seulement). */
  toggle?: { on: boolean; onChange(on: boolean): void };
}

export function RelayLink({ view, title, names, about, toggle }: RelayLinkProps) {
  return (
    <section className={`rl rl--${view.link}`} aria-label="Connexion entre tes appareils">
      <div className="rl__bar">
        <span className="rl__bar-text">
          <strong>{title}</strong>
          <span className={`rl__bar-state rl__bar-state--${view.link}`}>{view.summary}</span>
        </span>
        {toggle && (
          <button type="button" role="switch" aria-checked={toggle.on} aria-label="Servir mes autres appareils" className={`rl__switch${toggle.on ? ' is-on' : ''}`} onClick={() => toggle.onChange(!toggle.on)}>
            <span className="rl__knob" />
          </button>
        )}
      </div>

      <div className="rl__body">
        <div className="rl__row">
          <Node icon="pc" name={names.computer} tone={view.computer.tone} label={view.computer.label} />
          <div className="rl__wire" aria-hidden="true">
            <span className="rl__wire-line" />
            <span className="rl__wire-dot">
              {view.link === 'ok' ? (
                <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.4 6.4l2.3 2.3 4.9-5.2" /></svg>
              ) : view.link === 'off' ? (
                <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M3 3l6 6M9 3l-6 6" /></svg>
              ) : null}
            </span>
          </div>
          <Node icon="phone" name={names.device} tone={view.device.tone} label={view.device.label} />
        </div>
        {view.hint && <p className="rl__hint">{view.hint}</p>}
        <p className="rl__about">{about ?? 'La connexion passe par internet, via le site : pas besoin d’être sur le même Wi‑Fi.'}</p>
      </div>
    </section>
  );
}
