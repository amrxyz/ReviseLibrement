import { useEffect, useRef, useState } from 'react';
import { relayStatus } from './relayClient';
import { NO_STATUS, type Status } from './relayLink';

/**
 * Prend des nouvelles du relais tant que `active`, à un rythme que `pace` choisit d'après ce qu'on sait (`statusPace`, relayLink.ts) : vite
 * pendant la connexion, lentement une fois connecté, pas du tout quand l'onglet est caché. Chaque prise de nouvelles est une requête de plus
 * pour le serveur (le plan gratuit de Cloudflare en compte 100 000 par jour) : on n'en fait que ce qu'il faut. Un appareil léger (`client`)
 * se signale ainsi au serveur ; l'ordinateur (`host`) lit le même état. En cas d'échec, on garde ce qu'on savait et la phase passe à `error`
 * (« reconnexion… ») : un réseau qui vacille ne doit pas faire clignoter la carte.
 */
export function useRelayStatus(role: 'client' | 'host', active: boolean, pace: (s: Status) => number): Status {
  const [status, setStatus] = useState<Status>(NO_STATUS);
  const paceRef = useRef(pace);
  paceRef.current = pace;
  useEffect(() => {
    if (!active) {
      setStatus(NO_STATUS);
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: Status = NO_STATUS;
    const next = () => {
      if (!stopped) timer = setTimeout(tick, document.visibilityState === 'hidden' ? 30_000 : paceRef.current(last));
    };
    const tick = () => {
      clearTimeout(timer);
      // Onglet caché : on ne prend pas de nouvelles (rien n'est regardé), on reprend dès qu'il redevient visible.
      if (document.visibilityState === 'hidden') return next();
      relayStatus(role).then(
        (r) => {
          if (stopped) return;
          setStatus((last = { phase: 'ok', ...r }));
          next();
        },
        () => {
          if (stopped) return;
          setStatus((last = { ...last, phase: 'error' }));
          next();
        }
      );
    };
    const onVisible = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', onVisible);
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [role, active]);
  return status;
}
