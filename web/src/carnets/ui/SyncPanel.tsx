/** La synchronisation : les appareils du compte, leur état, accepter un nouvel appareil. Et le bouton qui la résume. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Icon } from '../../components/Icon';
import type { PeerInfo, SyncManager, SyncState } from '../syncManager';
import { Dialog } from './common';

export function useSync(sync: SyncManager): SyncState {
  return useSyncExternalStore(sync.subscribe, sync.getState);
}

function summary(s: SyncState): { tone: 'off' | 'idle' | 'busy' | 'ok' | 'warn'; label: string } {
  if (!s.supported || !s.reachable || s.paused) return { tone: 'off', label: 'Synchro indisponible' };
  if (s.peers.some((p) => p.status === 'asking')) return { tone: 'warn', label: 'Un appareil demande à synchroniser' };
  if (s.peers.some((p) => p.status === 'syncing' || p.status === 'connecting')) return { tone: 'busy', label: 'Synchronisation…' };
  if (s.peers.some((p) => p.status === 'error' && p.online)) return { tone: 'warn', label: 'Synchronisation en échec' };
  if (s.peers.some((p) => p.status === 'synced')) return { tone: 'ok', label: 'Synchronisé' };
  const n = s.peers.filter((p) => p.online).length;
  return { tone: 'idle', label: n ? `${n} appareil${n > 1 ? 's' : ''} disponible${n > 1 ? 's' : ''}` : 'Aucun autre appareil' };
}

export function SyncButton({ sync, compact }: { sync: SyncManager; compact?: boolean }) {
  const state = useSync(sync);
  const [open, setOpen] = useState(false);
  const s = summary(state);
  const asking = state.peers.find((p) => p.status === 'asking');
  // Une demande d'un autre appareil se montre d'elle-même.
  useEffect(() => {
    if (asking) setOpen(true);
  }, [asking?.id]);
  return (
    <>
      <button type="button" className={compact ? 'nb-tool' : 'btn'} onClick={() => setOpen(true)} title={s.label} aria-label={`Synchronisation : ${s.label}`}>
        <span className="nb-syncicon">
          <Icon name="devices" />
          <span className={`nb-dot nb-dot--${s.tone}`} />
        </span>
        {!compact && 'Synchroniser'}
      </button>
      {open && <SyncDialog sync={sync} state={state} onClose={() => setOpen(false)} />}
    </>
  );
}

function statusText(p: PeerInfo): string {
  if (!p.online) return 'Éteint ou site fermé';
  switch (p.status) {
    case 'connecting':
      return 'Connexion directe…';
    case 'asking':
      return 'Demande à synchroniser avec cet appareil';
    case 'waiting':
      return 'En attente de son accord : valide sur l’autre appareil';
    case 'syncing':
      return p.progress?.total ? `Réception : ${p.progress.done} / ${p.progress.total}` : 'Synchronisation…';
    case 'synced':
      return p.lastSync ? `À jour (${new Date(p.lastSync).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })})` : 'À jour';
    case 'error':
      return p.message ?? 'Échec';
    default:
      return p.trusted ? 'Disponible' : 'Nouveau, disponible';
  }
}

function SyncDialog({ sync, state, onClose }: { sync: SyncManager; state: SyncState; onClose(): void }) {
  const [name, setName] = useState(state.deviceName);
  return (
    <Dialog title="Synchroniser mes appareils" onClose={onClose}>
      <p className="nb-hint">
        Les notes passent <strong>directement</strong> d’un appareil à l’autre, par le Wi-Fi. Le site ne sert qu’à les présenter : il ne reçoit ni ne garde aucune note.
      </p>
      {!state.supported && <p className="nb-warn">Ce navigateur ne sait pas établir de connexion directe. Utilise « Sauvegarder » puis « Restaurer » pour passer tes carnets d’un appareil à l’autre.</p>}
      {!state.reachable && <p className="nb-warn">Le serveur est injoignable : les appareils ne peuvent pas se trouver pour l’instant.</p>}
      {state.paused && (
        <p className="nb-warn">
          La synchronisation est active dans un autre onglet de cet appareil. <button type="button" className="btn btn--sm" onClick={() => sync.takeOver()}>Reprendre ici</button>
        </p>
      )}

      <ul className="nb-peers">
        {state.peers.map((p) => (
          <li key={p.id} className="nb-peer">
            <Icon name="devices" />
            <div className="nb-peer__text">
              <strong>{p.name}</strong>
              <span className={p.status === 'error' && p.online ? 'nb-peer__state nb-peer__state--error' : 'nb-peer__state'} role="status">{statusText(p)}</span>
              {p.status !== 'error' && p.message && <span className="nb-peer__state">{p.message}</span>}
            </div>
            <div className="nb-peer__actions">
              {p.status === 'asking' ? (
                <>
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => sync.answer(p.id, true)}>Accepter</button>
                  <button type="button" className="btn btn--sm" onClick={() => sync.answer(p.id, false)}>Refuser</button>
                </>
              ) : (
                <>
                  {p.online && (
                    <button type="button" className="btn btn--sm" disabled={p.status === 'connecting' || p.status === 'syncing' || p.status === 'waiting'} onClick={() => void sync.connect(p.id)}>
                      Synchroniser
                    </button>
                  )}
                  {p.trusted && <button type="button" className="btn btn--quiet btn--sm" onClick={() => void sync.forget(p.id)}>Oublier</button>}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {!state.peers.length && (
        <div className="nb-howto">
          <p><strong>Pour relier un deuxième appareil</strong></p>
          <ol>
            <li>Connecte les deux appareils au même Wi-Fi (ou au partage de connexion du téléphone).</li>
            <li>Sur l’autre, ouvre le site, connecte-toi au même compte et va dans « Carnets ».</li>
            <li>Il apparaît ici : touche « Synchroniser », puis « Accepter » sur les deux. C’est à faire une seule fois.</li>
          </ol>
        </div>
      )}

      <div className="nb-form">
        <label className="nb-check">
          <input type="checkbox" checked={state.auto} onChange={(e) => void sync.setAuto(e.target.checked)} />
          Synchroniser tout seul les appareils déjà acceptés, tant que « Carnets » est ouvert
        </label>
        <form
          className="nb-row"
          onSubmit={(e) => {
            e.preventDefault();
            void sync.rename(name);
          }}
        >
          <label className="nb-field">
            <span>Nom de cet appareil</span>
            <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={name.trim() === state.deviceName}>Renommer</button>
        </form>
      </div>
      <p className="nb-hint">Sans réseau commun : « Sauvegarder » crée un fichier à envoyer par AirDrop, Bluetooth ou clé USB, à restaurer sur l’autre appareil.</p>
    </Dialog>
  );
}
