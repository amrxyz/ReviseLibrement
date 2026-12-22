import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { clock, PHASE_LABEL, PRESETS, progress, remaining, ROUNDS, type PresetId } from '../deepFocus';
import {
  openPanel, pauseFocus, paintTitle, phaseSentence, setPreset, setSound, skipFocus, startFocus, stopFocus, STORAGE_KEY, syncFromStorage, tick, togglePanel, useDeepFocus
} from '../deepFocusStore';
import { Icon } from './Icon';

/** Le bouton Deep Focus : une icône au repos, le temps restant pendant une séance. Il se place dans l'îlot du haut (ordinateur) ou la barre de titre (téléphone). */
export function FocusTrigger({ className = '' }: { className?: string }) {
  const { state, now, panel } = useDeepFocus();
  const paused = state.pausedAt !== null;
  return (
    <button
      type="button"
      className={`dfocus-trigger ${className}${state.active ? ` is-${state.phase}` : ''}${paused ? ' is-paused' : ''}`}
      onClick={togglePanel}
      aria-expanded={panel}
      aria-haspopup="dialog"
      aria-label={state.active ? `Deep Focus : ${PHASE_LABEL[state.phase]}, ${clock(remaining(state, now))} restantes` : 'Deep Focus'}
      title="Deep Focus (Ctrl + Maj + F)"
    >
      <Icon name="focus" />
      {state.active ? <span className="dfocus-trigger__time mono">{clock(remaining(state, now))}</span> : <span className="dfocus-trigger__label">Deep Focus</span>}
    </button>
  );
}

/**
 * Ce qui fait vivre Deep Focus, monté une fois pour toute l'application : le tic d'une seconde (seulement pendant une séance qui tourne),
 * le titre de l'onglet, le raccourci clavier, la synchronisation entre onglets, et la marque « en concentration » posée sur la page
 * (l'agent s'y tait : voir AdviceHost). Au repos, rien ne tourne.
 */
export function DeepFocusRuntime() {
  const { state, now } = useDeepFocus();
  const running = state.active && state.pausedAt === null;
  const { pathname } = useLocation();

  // Une séance relue après un rechargement ou une longue absence est remise à jour tout de suite.
  useEffect(() => {
    tick();
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) syncFromStorage(e.newValue);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        togglePanel();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('storage', onStorage);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => {
    paintTitle(state, now);
  }, [state, now, pathname]);

  useEffect(() => {
    if (state.active) document.body.dataset.focus = state.phase;
    else delete document.body.dataset.focus;
    return () => {
      delete document.body.dataset.focus;
    };
  }, [state.active, state.phase]);

  return (
    <span className="sr-only" role="status" aria-live="polite">
      {phaseSentence(state)}
    </span>
  );
}

/** Le panneau : choisir le rythme et lancer, ou suivre et piloter la séance en cours. */
export function FocusPanel() {
  const { state, now, panel } = useDeepFocus();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') openPanel(false);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && !ref.current?.contains(t) && !t.closest('.dfocus-trigger')) openPanel(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    ref.current?.querySelector<HTMLElement>('.dfocus__go, .dfocus__actions .btn--primary')?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [panel]);

  if (!panel) return null;
  const paused = state.pausedAt !== null;
  const preset = PRESETS[state.preset];
  return (
    <div ref={ref} className={`dfocus panel${state.active ? ` is-${state.phase}` : ''}`} role="dialog" aria-label="Deep Focus">
      <div className="dfocus__head">
        <p className="panel__title">Deep Focus</p>
        <button type="button" className="dfocus__close" onClick={() => openPanel(false)} aria-label="Fermer">
          <Icon name="x" />
        </button>
      </div>

      {!state.active ? (
        <>
          <p className="dfocus__text">Des séances de travail chronométrées, séparées par des pauses : une seule chose à faire, rester sur ta révision jusqu’au bout du minuteur.</p>
          <div className="segmented dfocus__presets" role="group" aria-label="Rythme">
            {(Object.keys(PRESETS) as PresetId[]).map((id) => (
              <button key={id} type="button" aria-pressed={state.preset === id} onClick={() => setPreset(id)}>
                {PRESETS[id].label}
              </button>
            ))}
          </div>
          <p className="dfocus__hint faint">
            {ROUNDS} séances, puis une longue pause de {preset.long} min. Le minuteur continue quand tu changes de page.
          </p>
          <button type="button" className="btn btn--primary dfocus__go" onClick={() => { startFocus(); openPanel(false); }}>
            <Icon name="play" />Lancer une séance
          </button>
        </>
      ) : (
        <>
          <p className="dfocus__phase">
            {paused ? 'En pause' : PHASE_LABEL[state.phase]}
            {state.phase === 'work' && <span className="faint"> · séance {state.round} sur {ROUNDS}</span>}
          </p>
          <p className="dfocus__clock mono" aria-hidden>{clock(remaining(state, now))}</p>
          <div className="dfocus__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress(state, now) * 100)} aria-label="Avancement de la phase">
            <i style={{ width: `${Math.round(progress(state, now) * 1000) / 10}%` }} />
          </div>
          <ol className="dfocus__rounds" aria-label="Séances du cycle">
            {Array.from({ length: ROUNDS }, (_, i) => {
              const n = i + 1;
              const done = state.phase === 'work' ? n < state.round : n <= state.round;
              const current = state.phase === 'work' && n === state.round;
              return <li key={n} className={done ? 'is-done' : current ? 'is-current' : ''} aria-label={`Séance ${n}${done ? ' terminée' : current ? ' en cours' : ''}`} />;
            })}
          </ol>
          <div className="dfocus__actions">
            <button type="button" className="btn btn--primary" onClick={pauseFocus}>
              <Icon name={paused ? 'play' : 'pause'} />{paused ? 'Reprendre' : 'Pause'}
            </button>
            <button type="button" className="btn" onClick={skipFocus} title={state.phase === 'work' ? 'Terminer cette séance et passer à la pause' : 'Reprendre le travail tout de suite'}>
              {state.phase === 'work' ? 'Passer à la pause' : 'Reprendre le travail'}
            </button>
            <button type="button" className="btn btn--quiet" onClick={() => { stopFocus(); openPanel(false); }}>Arrêter</button>
          </div>
        </>
      )}

      <label className="dfocus__sound">
        <input type="checkbox" checked={state.sound} onChange={(e) => setSound(e.target.checked)} />
        <span>Alerte sonore à chaque changement de phase</span>
      </label>
      {state.active && state.phase === 'work' && <p className="dfocus__hint faint">Pendant la concentration, l’assistante ne te propose plus de conseils.</p>}
    </div>
  );
}
