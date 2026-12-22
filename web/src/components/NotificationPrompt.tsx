import { useEffect, useState } from 'react';
import { ApiError } from '../api';
import { enablePush, pushState, type PushState } from '../push';
import { Icon } from './Icon';
import { Notice } from './ui';

const ASKED_KEY = 'rv-notif-asked';

/** A-t-on déjà posé la question sur cet appareil ? (choix « plus tard » ou activation) */
export const notificationsAsked = (): boolean => {
  try {
    return localStorage.getItem(ASKED_KEY) === '1';
  } catch {
    return false;
  }
};
const markAsked = (): void => {
  try {
    localStorage.setItem(ASKED_KEY, '1');
  } catch {
    /* stockage indisponible : on redemandera, sans conséquence */
  }
};

/** L'état de départ décide si la question a un sens : rien à proposer si c'est déjà activé, refusé ou impossible. */
export function usePushOffer(): PushState | null {
  const [state, setState] = useState<PushState | null>(null);
  useEffect(() => void pushState().then(setState), []);
  return state;
}

/**
 * L'invitation à activer les notifications : un choix clair, « Activer » ou « Plus tard ».
 * Sur iPhone, l'autorisation n'existe que pour un site ajouté à l'écran d'accueil : dans ce cas on explique comment faire.
 */
export function NotificationPrompt({ state, onDone, laterLabel = 'Plus tard' }: { state: PushState; onDone: () => void; laterLabel?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function activate() {
    setBusy(true);
    setError(null);
    try {
      await enablePush();
      markAsked();
      onDone();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'Activation impossible.');
    } finally {
      setBusy(false);
    }
  }

  const later = () => {
    markAsked();
    onDone();
  };

  return (
    <div className="notifprompt">
      <p className="notifprompt__lead">
        <Icon name="sparkle" /> Veux-tu un <strong>rappel pour ne pas oublier de réviser</strong> ?
      </p>
      <ul className="notifprompt__list">
        <li>Un rappel à l’heure de ton choix (18 h par défaut), seulement si tu n’as pas encore révisé.</li>
        <li>Un message quand quelqu’un te dépasse au classement.</li>
        <li>Les DS qui approchent. Jamais la nuit, et tu règles tout dans Réglages.</li>
      </ul>

      {state === 'needs-install' ? (
        <Notice tone="blue" title="D’abord, ajoute le site à ton écran d’accueil">
          Sur iPhone, les notifications ne marchent que pour une application installée : dans Safari, touche <strong>Partager</strong>, puis <strong>Sur l’écran d’accueil</strong>, et ouvre le site depuis cette icône. On te reproposera d’activer les notifications à ce moment-là.
        </Notice>
      ) : (
        <>
          {error && <p className="form-error" role="alert"><Icon name="errors" /> {error}</p>}
          <button type="button" className="btn btn--primary btn--lg" disabled={busy} onClick={() => void activate()}>{busy ? 'Un instant…' : 'Activer les notifications'}</button>
        </>
      )}
      <button type="button" className="btn btn--quiet" onClick={later}>{state === 'needs-install' ? 'Continuer' : laterLabel}</button>
    </div>
  );
}

/** Carte discrète en haut de l'accueil, tant que l'étudiant n'a pas choisi sur cet appareil. */
export function NotificationNudge() {
  const state = usePushOffer();
  const [hidden, setHidden] = useState(notificationsAsked());
  if (hidden || state !== 'off') return null;
  return (
    <section className="sheet notifnudge" aria-label="Activer les notifications">
      <NotificationPrompt state={state} onDone={() => setHidden(true)} />
    </section>
  );
}
