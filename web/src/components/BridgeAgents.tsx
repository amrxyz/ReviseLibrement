import { useCallback, useEffect, useState } from 'react';
import { bridgeAct, bridgeAgents, testRemote, type AgentInfo } from '../remoteModel';
import { modelAgent, type AgentId } from '../remoteProvider';

type Model = { id: string; name: string; free?: boolean };

/**
 * Le réglage en un clic de l'agent qui me fait parler (même principe que le mode agent de « postuler ») : le pont du PC dit quels agents sont
 * installés ; on en choisit un, on l'installe ou on s'y connecte d'un bouton, on prend un modèle (gratuit ou non), puis on active.
 * Tout passe par le pont (`npm run bridge`) : le site ne lance rien lui-même.
 */
export function BridgeAgents({ url, token, modelId, onModel, onModels }: {
  url: string;
  token: string;
  modelId: string;
  onModel: (id: string) => void;
  onModels: (models: Model[]) => void;
}) {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [state, setState] = useState<'idle' | 'checking' | 'ok' | 'off' | 'badToken'>('idle');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [freeOnly, setFreeOnly] = useState(true);

  const refresh = useCallback(async () => {
    if (!token.trim()) {
      setState('off');
      setAgents([]);
      return;
    }
    setState((s) => (s === 'ok' ? s : 'checking'));
    const [a, m] = await Promise.all([bridgeAgents(url, token.trim()), testRemote(url, token.trim())]);
    if (!a.ok) {
      setState(a.badToken ? 'badToken' : 'off');
      setAgents([]);
      return;
    }
    setAgents(a.agents);
    const list = m.ok ? m.models : [];
    setModels(list);
    onModels(list);
    setState('ok');
  }, [url, token, onModels]);

  // Au chargement, quand l'adresse ou le jeton change (après une courte pause de saisie), et quand on revient de la fenêtre du terminal.
  useEffect(() => {
    const t = setTimeout(() => void refresh(), 350);
    return () => clearTimeout(t);
  }, [refresh]);
  useEffect(() => {
    const on = () => document.visibilityState === 'visible' && void refresh();
    window.addEventListener('focus', on);
    document.addEventListener('visibilitychange', on);
    return () => {
      window.removeEventListener('focus', on);
      document.removeEventListener('visibilitychange', on);
    };
  }, [refresh]);

  const current: AgentId | undefined = modelId ? modelAgent(modelId) : undefined;
  const selected = agents.find((a) => a.id === current && a.found) ?? undefined;
  const modelsOf = (id: AgentId) => models.filter((m) => modelAgent(m.id) === id);

  // Un seul agent prêt et rien de choisi : on le prend, le réglage tient alors en un clic.
  useEffect(() => {
    if (state !== 'ok' || selected) return;
    const first = agents.find((a) => a.found && modelsOf(a.id).length);
    if (first) pick(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, agents, models]);

  function pick(a: AgentInfo) {
    if (!a.found) return;
    const list = modelsOf(a.id);
    const best = (a.id === 'opencode' ? list.find((m) => m.free) : undefined) ?? list.find((m) => m.id === 'claude:sonnet') ?? list[0];
    if (best) onModel(best.id);
  }

  async function act(action: 'install' | 'login', a: AgentInfo) {
    if (action === 'install' && !window.confirm(`Installer ${a.label} sur ton PC ? (${a.install}) Cela prend une à deux minutes.`)) return;
    setBusy(`${action}:${a.id}`);
    setNote(null);
    const r = await bridgeAct(url, token.trim(), action, a.id);
    setBusy('');
    if (!r.ok) {
      setNote({ text: r.message, error: true });
      return;
    }
    setNote({ text: action === 'install' ? `${a.label} est installé.${a.login ? ' Connecte-toi maintenant avec « Me connecter ».' : ''}` : 'Un terminal s’est ouvert : suis ses instructions, puis reviens ici.', error: false });
    await refresh();
  }

  if (state === 'idle' || state === 'checking') return <p className="muted" role="status">Je cherche le pont sur ton PC…</p>;
  if (state === 'badToken') return <p className="va-error" role="status">Le pont refuse ce jeton : relance <code>npm run bridge</code> et ouvre le lien qu’il affiche, ou recopie le jeton.</p>;
  if (state === 'off') {
    return (
      <div className="va-agents__off" role="status">
        <p><strong>Le pont ne tourne pas.</strong> Dans le dossier du projet sur ton PC, lance :</p>
        <code className="va-agents__cmd">npm run bridge</code>
        <p className="muted">Il ouvre ce site déjà relié à lui : tu verras ici tes agents (Claude Code, Antigravity, opencode…) et pourras les régler d’un clic.</p>
        <button type="button" className="btn btn--quiet btn--sm" onClick={() => void refresh()}>Réessayer</button>
      </div>
    );
  }

  const shown = selected ? modelsOf(selected.id).filter((m) => !(freeOnly && selected.id === 'opencode') || m.free) : [];
  const hasFree = selected ? modelsOf(selected.id).some((m) => m.free) : false;

  return (
    <div className="va-agents">
      <div role="radiogroup" aria-label="Choisis ton agent" className="va-agents__list">
        {agents.map((a) => (
          <div key={a.id} className={`va-agent${current === a.id && a.found ? ' is-selected' : ''}${a.found ? '' : ' is-missing'}`} role="radio" aria-checked={current === a.id && a.found}
            tabIndex={a.found ? 0 : -1} onClick={() => pick(a)} onKeyDown={(e) => { if (a.found && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(a); } }}>
            <div className="va-agent__text">
              <strong>{a.label}</strong>
              <span className="muted">{a.found ? a.blurb : 'pas installé'}</span>
            </div>
            {!a.found && a.oneClick && (
              <button type="button" className="btn btn--sm" disabled={!!busy} onClick={(e) => { e.stopPropagation(); void act('install', a); }}>
                {busy === `install:${a.id}` ? 'Installation…' : 'Installer'}
              </button>
            )}
            {!a.found && !a.oneClick && a.install && (
              <button type="button" className="btn btn--quiet btn--sm" onClick={(e) => { e.stopPropagation(); void navigator.clipboard?.writeText(a.install!.split('   ')[0]!).then(() => setNote({ text: `Commande copiée : colle-la dans un terminal, puis reviens ici.`, error: false })); }}>
                Copier la commande
              </button>
            )}
            {a.found && a.login && (
              <button type="button" className="btn btn--quiet btn--sm" disabled={!!busy} title={a.loginHint} onClick={(e) => { e.stopPropagation(); void act('login', a); }}>
                Me connecter
              </button>
            )}
          </div>
        ))}
      </div>

      {selected && shown.length > 0 && (
        <div className="va-agents__model">
          <select value={shown.some((m) => m.id === modelId) ? modelId : ''} onChange={(e) => onModel(e.target.value)} aria-label="Modèle">
            {!shown.some((m) => m.id === modelId) && <option value="" disabled>Choisis un modèle</option>}
            {shown.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          {hasFree && selected.id === 'opencode' && (
            <label className="va-remote__consent">
              <input type="checkbox" checked={freeOnly} onChange={(e) => setFreeOnly(e.target.checked)} />
              <span>Modèles gratuits uniquement</span>
            </label>
          )}
        </div>
      )}
      {!selected && <p className="muted">Installe ou connecte un agent ci-dessus, puis choisis-le.</p>}
      {note && <p className={note.error ? 'va-error' : 'muted'} role="status">{note.text}</p>}
    </div>
  );
}
