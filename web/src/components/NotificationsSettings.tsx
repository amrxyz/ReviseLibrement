import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api';
import { disablePush, enablePush, pushState, type PushState } from '../push';
import { Icon } from './Icon';
import { Notice } from './ui';

interface Prefs { reminder: boolean; reminderHour: number; rank: boolean; exam: boolean; streak: boolean }
interface Item { id: number; kind: string; title: string; body: string; url: string; createdAt: number; read: boolean }
interface Feed { items: Item[]; unread: number; prefs: Prefs; devices: { id: number }[] }

const ago = (ms: number): string => {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'hier' : `il y a ${d} jours`;
};

const HOURS = [7, 8, 9, 12, 13, 17, 18, 19, 20, 21, 22];

/** Réglages des notifications : activer cet appareil, choisir lesquelles recevoir, voir les dernières. */
export function NotificationsSettings() {
  const qc = useQueryClient();
  const feed = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<Feed>('/notifications'), staleTime: 15_000 });
  const [state, setState] = useState<PushState | null>(null);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshState = () => void pushState().then(setState);
  useEffect(refreshState, []);

  // Ouvrir le fil le marque comme lu, avec un court délai pour que les nouveautés restent visibles un instant.
  const unread = feed.data?.unread ?? 0;
  useEffect(() => {
    if (!unread) return;
    const t = window.setTimeout(() => void api.post('/notifications/read').then(() => qc.invalidateQueries({ queryKey: ['notifications'] })), 4000);
    return () => window.clearTimeout(t);
  }, [unread, qc]);

  const savePrefs = useMutation({
    mutationFn: (p: Prefs) => api.put('/notifications/prefs', p),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] })
  });

  async function run(task: () => Promise<void>, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      await task();
      setMsg({ tone: 'green', text: ok });
    } catch (e) {
      setMsg({ tone: 'red', text: e instanceof ApiError || e instanceof Error ? e.message : 'Échec.' });
    } finally {
      setBusy(false);
      refreshState();
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    }
  }

  const prefs = feed.data?.prefs;
  const set = (patch: Partial<Prefs>) => prefs && savePrefs.mutate({ ...prefs, ...patch });

  return (
    <section className="sheet" aria-labelledby="s-notif" id="notifications">
      <div className="sheet__head"><h2 id="s-notif">Notifications</h2>{unread > 0 && <span className="badge badge--kind">{unread} nouvelle{unread > 1 ? 's' : ''}</span>}</div>
      <div className="form-grid">
        <p className="muted"><Icon name="info" /> Un rappel à l’heure de ton choix pour ne pas oublier de réviser, un message quand quelqu’un te dépasse au classement, et l’approche des DS. Jamais la nuit.</p>

        {state === 'needs-install' && (
          <Notice tone="blue" title="Ajoute d’abord le site à ton écran d’accueil">
            Sur iPhone et iPad, les notifications ne marchent que pour une application installée : dans Safari, touche « Partager », puis « Sur l’écran d’accueil », et ouvre le site depuis cette icône.
          </Notice>
        )}
        {state === 'unsupported' && <Notice tone="amber" title="Notifications indisponibles">Ce navigateur ne gère pas les notifications. Essaie avec Chrome, Edge, Firefox ou Safari récent.</Notice>}
        {state === 'denied' && <Notice tone="amber" title="Notifications bloquées">Tu les as refusées pour ce site : autorise-les dans les réglages de ton navigateur ou de ton appareil, puis reviens ici.</Notice>}

        {(state === 'off' || state === 'on') && (
          <div className="form-grid__actions">
            {state === 'off' ? (
              <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run(enablePush, 'Notifications activées sur cet appareil.')}><Icon name="check" />Activer sur cet appareil</button>
            ) : (
              <>
                <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => { await api.post('/notifications/test'); }, 'Notification envoyée : elle arrive dans quelques secondes.')}>Envoyer une notification test</button>
                <button type="button" className="btn btn--quiet" disabled={busy} onClick={() => void run(disablePush, 'Notifications désactivées sur cet appareil.')}>Désactiver sur cet appareil</button>
              </>
            )}
          </div>
        )}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

        {prefs && (
          <fieldset className="notif__prefs">
            <legend className="field-legend">Ce que tu veux recevoir</legend>
            <label className="notif__row">
              <input type="checkbox" checked={prefs.reminder} onChange={(e) => set({ reminder: e.target.checked })} />
              <span>Rappel de révision <small className="faint">si tu n’as encore rien fait aujourd’hui</small></span>
              <select className="select notif__hour" aria-label="Heure du rappel" value={prefs.reminderHour} disabled={!prefs.reminder} onChange={(e) => set({ reminderHour: Number(e.target.value) })}>
                {HOURS.map((h) => <option key={h} value={h}>{h} h</option>)}
              </select>
            </label>
            <label className="notif__row">
              <input type="checkbox" checked={prefs.rank} onChange={(e) => set({ rank: e.target.checked })} />
              <span>Classement <small className="faint">quand quelqu’un te dépasse, ou que tu prends la tête</small></span>
            </label>
            <label className="notif__row">
              <input type="checkbox" checked={prefs.exam} onChange={(e) => set({ exam: e.target.checked })} />
              <span>DS qui approchent <small className="faint">à J-7, J-3, J-1 et le jour même</small></span>
            </label>
            <label className="notif__row">
              <input type="checkbox" checked={prefs.streak} onChange={(e) => set({ streak: e.target.checked })} />
              <span>Paliers de série <small className="faint">3, 7, 14, 30 jours d’affilée…</small></span>
            </label>
          </fieldset>
        )}

        <div>
          <h3 className="notif__title">Dernières notifications</h3>
          {feed.data && feed.data.items.length === 0 && <p className="muted">Rien pour l’instant : tes rappels et alertes apparaîtront ici.</p>}
          <ul className="notif__list">
            {feed.data?.items.slice(0, 12).map((n) => (
              <li key={n.id} className={n.read ? '' : 'notif__item notif__item--new'}>
                <a href={n.url}>
                  <strong>{n.title}</strong>
                  <span>{n.body}</span>
                  <small className="faint">{ago(n.createdAt)}</small>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
