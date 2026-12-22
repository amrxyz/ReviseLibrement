import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api';
import { copyText } from './CodeBlock';
import { CopyButton } from './CopyButton';
import { Icon } from './Icon';
import { ErrorNote, Notice, Spinner } from './ui';

/**
 * Brancher son IA en ligne : trois cartes (Claude, ChatGPT, Gemini), chacune avec le geste le plus court que son
 * assistant permet, puis les jetons personnels et les applications déjà autorisées.
 *
 * Ce qu'un site ne peut pas faire : ajouter lui-même un connecteur dans le compte ChatGPT ou Claude de l'étudiant
 * (il n'existe aucune API pour cela, et heureusement). Chaque bouton fait donc tout ce qui est possible de ce côté —
 * copier l'adresse, créer un jeton et l'écrire dans la bonne commande, télécharger le bon pack, ouvrir la bonne page —
 * pour qu'il ne reste qu'un « coller » à faire. Tout ce qui est secret (le jeton) n'est montré qu'à sa création.
 */

interface AccessInfo {
  url: string;
  origin: string;
  tokens: { id: string; name: string; createdAt: number; expiresAt: number; lastUsedAt: number | null }[];
  grants: { id: string; name: string; createdAt: number; lastUsedAt: number | null }[];
}
interface Created { token: string; id: string; expiresAt: number }
interface AiPack { scope: 'site' | 'subject' | 'chapter'; id: string | null; label: string; url: string; kchars: number }
interface AiConfigLite { packs: AiPack[]; prompt: string }

const day = (t: number): string => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const used = (t: number | null): string => (t ? `utilisé le ${day(t)}` : 'jamais utilisé');

function Code({ text, label = 'Copier' }: { text: string; label?: string }) {
  return (
    <div className="connect__code">
      <pre><code>{text}</code></pre>
      <CopyButton text={text} label={label} />
    </div>
  );
}

const geminiConfig = (url: string, token: string): string =>
  JSON.stringify({ mcpServers: { 'reviselibre': { httpUrl: url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
const claudeCodeCommand = (url: string, token: string): string =>
  `claude mcp add --transport http reviselibre ${url} --header "Authorization: Bearer ${token}"`;

/** Ouvre une page dans un nouvel onglet. À appeler **avant** tout `await` : sinon le navigateur y voit une fenêtre intempestive et la bloque. */
const open = (url: string): void => void window.open(url, '_blank', 'noopener,noreferrer');

/** Fait télécharger un fichier du site (le pack d'une matière) sans quitter la page. */
function download(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function Card({ title, tag, children, note }: { title: string; tag: string; children: React.ReactNode; note: string }) {
  return (
    <article className="assist">
      <header className="assist__head">
        <h3>{title}</h3>
        <span className="badge badge--kind">{tag}</span>
      </header>
      {children}
      <p className="assist__note" role="status" aria-live="polite">{note}</p>
    </article>
  );
}

function Assistants({ info, onToken }: { info: AccessInfo; onToken: () => void }) {
  const cfg = useQuery({ queryKey: ['ai-config'], queryFn: () => api.get<AiConfigLite>('/ai/config'), staleTime: 5 * 60_000 });
  const subjects = (cfg.data?.packs ?? []).filter((p) => p.scope === 'subject');
  const [subject, setSubject] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const say = (card: string, text: string) => setNotes((n) => ({ ...n, [card]: text }));
  const packOf = subjects.find((p) => p.id === subject) ?? subjects[0];

  /** Crée un jeton à ton nom et le met, déjà en place, dans la configuration copiée. */
  const withToken = useMutation({
    mutationFn: async ({ name, build }: { card: string; name: string; build: (token: string) => string }) => {
      const made = await api.post<Created>('/mcp/tokens', { name, days: 90 });
      return { text: build(made.token) };
    },
    onSuccess: async ({ text }, v) => {
      const ok = await copyText(text);
      onToken();
      say(v.card, ok ? 'Copié, avec ton jeton déjà dedans (valable 90 jours, révocable plus bas). Colle-le tel quel.' : 'Jeton créé mais copie refusée : crée-en un plus bas et copie-le à la main.');
    },
    onError: (e, v) => say(v.card, (e as ApiError).message)
  });

  const connector = (card: string, page: string, steps: string) => () => {
    open(page);
    void copyText(info.url).then((ok) => say(card, ok ? `Adresse copiée. ${steps}` : `Copie refusée : copie l’adresse plus haut. ${steps}`));
  };

  const gem = (card: string, page: string, what: string) => () => {
    if (!packOf) return;
    open(page);
    download(packOf.url);
    void copyText(cfg.data?.prompt ?? '').then((ok) => say(card, `${packOf.label} téléchargé${ok ? ' et consigne copiée' : ''}. ${what}`));
  };

  return (
    <div className="assist__grid">
      <Card title="Claude" tag="connecteur direct" note={notes.claude ?? 'Claude lit alors tout le site, à la demande.'}>
        <p className="muted">claude.ai, application bureau ou mobile.</p>
        <button type="button" className="btn btn--primary" onClick={connector('claude', 'https://claude.ai/settings/connectors', 'Dans Claude : « Ajouter un connecteur personnalisé », colle l’adresse, puis autorise sur la page du site.')}>
          <Icon name="external" />Connecter Claude
        </button>
        <button type="button" className="btn btn--quiet btn--sm" disabled={withToken.isPending} onClick={() => withToken.mutate({ card: 'claude', name: 'Claude Code', build: (t) => claudeCodeCommand(info.url, t) })}>
          <Icon name="copy" />Claude Code (terminal) : jeton + commande
        </button>
      </Card>

      <Card title="ChatGPT" tag="selon ton offre" note={notes.chatgpt ?? 'Le connecteur demande un abonnement Plus ou Pro (mode développeur).'}>
        <p className="muted">Si ton offre le permet : <em>Paramètres → Applications → Paramètres avancés → Mode développeur</em>.</p>
        <button type="button" className="btn btn--primary" onClick={connector('chatgpt', 'https://chatgpt.com/#settings/Connectors', 'Dans ChatGPT : active le mode développeur, « Créer », colle l’adresse, authentification OAuth, puis autorise sur la page du site.')}>
          <Icon name="external" />Connecter ChatGPT
        </button>
        <button type="button" className="btn btn--quiet btn--sm" disabled={!packOf} onClick={gem('chatgpt', 'https://chatgpt.com/', 'Crée un Projet, ajoute le fichier, colle la consigne dans ses instructions.')}>
          <Icon name="file" />Sans connecteur : pack + Projet
        </button>
      </Card>

      <Card title="Gemini" tag="Gem ou Gemini CLI" note={notes.gemini ?? 'L’application Gemini n’a pas de connecteur : un Gem avec ton pack est la voie.'}>
        <p className="muted">Matière du Gem :</p>
        <select className="select" aria-label="Matière du Gem" value={packOf?.id ?? ''} onChange={(e) => setSubject(e.target.value)} disabled={!subjects.length}>
          {subjects.map((p) => <option key={p.id} value={p.id ?? ''}>{p.label}</option>)}
        </select>
        <button type="button" className="btn btn--primary" disabled={!packOf} onClick={gem('gemini', 'https://gemini.google.com/gems/create', 'Dans le Gem : colle la consigne dans « Instructions », ajoute le fichier dans « Connaissances », enregistre.')}>
          <Icon name="external" />Préparer mon Gem
        </button>
        <button type="button" className="btn btn--quiet btn--sm" disabled={withToken.isPending} onClick={() => withToken.mutate({ card: 'gemini', name: 'Gemini CLI', build: (t) => geminiConfig(info.url, t) })}>
          <Icon name="copy" />Gemini CLI : jeton + configuration
        </button>
      </Card>
    </div>
  );
}

export function McpAccess() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['mcp-access'], queryFn: () => api.get<AccessInfo>('/mcp/access') });
  const [name, setName] = useState('');
  const [days, setDays] = useState(90);
  const [fresh, setFresh] = useState<Created | null>(null);

  const refresh = () => void qc.invalidateQueries({ queryKey: ['mcp-access'] });
  const create = useMutation({
    mutationFn: () => api.post<Created>('/mcp/tokens', { name, days }),
    onSuccess: (c) => { setFresh(c); setName(''); refresh(); }
  });
  const dropToken = useMutation({ mutationFn: (id: string) => api.delete(`/mcp/tokens/${id}`), onSuccess: refresh });
  const dropGrant = useMutation({ mutationFn: (id: string) => api.delete(`/mcp/grants/${id}`), onSuccess: refresh });

  if (q.isLoading) return <section className="sheet"><Spinner /></section>;
  if (q.error || !q.data) return <section className="sheet"><ErrorNote error={q.error} /></section>;
  const info = q.data;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length >= 2) create.mutate();
  };

  return (
    <section className="sheet connect__online" aria-labelledby="online-title">
      <div className="sheet__head">
        <h2 id="online-title">Brancher ton IA (ChatGPT, Claude, Gemini)</h2>
        <span className="badge badge--kind">en ligne</span>
      </div>
      <p className="muted">
        Ton assistant lit les cours, TD, exercices corrigés, annales et PDF du site — <strong>sans jamais voir ton compte
        ni ta progression</strong>, et sans rien pouvoir modifier. Tu l’autorises une fois, tu peux le retirer quand tu veux.
      </p>

      <Assistants info={info} onToken={refresh} />
      <p className="muted assist__why">
        <Icon name="info" /> Un site ne peut pas ajouter lui-même un connecteur dans ton compte ChatGPT ou Claude : chaque
        bouton fait tout le reste (copier l’adresse, créer ton jeton et l’écrire dans la commande, télécharger le bon pack,
        ouvrir la bonne page). Il ne te reste qu’à coller.
      </p>

      <div className="connect__field">
        <span className="connect__label">Adresse du serveur</span>
        <Code text={info.url} label="Copier l’adresse" />
      </div>

      <h3 className="connect__sub">Jetons personnels</h3>
      <p className="muted">Une clé à coller dans les outils qui ne font pas OAuth. Elle ne sert qu’à lire le contenu ; révoque-la dès que tu n’en as plus besoin.</p>

      {fresh && (
        <Notice tone="green" icon="check" title="Jeton créé : copie-le maintenant">
          <p>Il ne sera <strong>plus jamais affiché</strong> (le site n’en garde qu’une empreinte). Garde-le comme un mot de passe.</p>
          <Code text={fresh.token} label="Copier le jeton" />
          <Code text={geminiConfig(info.url, fresh.token)} label="Copier la config Gemini CLI" />
          <Code text={claudeCodeCommand(info.url, fresh.token)} label="Copier la commande Claude Code" />
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => setFresh(null)}>J’ai copié mon jeton</button>
        </Notice>
      )}

      <form className="connect__form" onSubmit={submit}>
        <label className="field">
          <span>Nom du jeton</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Gemini CLI sur mon portable" required minLength={2} />
        </label>
        <label className="field">
          <span>Valable</span>
          <select className="select" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={30}>30 jours</option>
            <option value={90}>90 jours</option>
            <option value={365}>1 an</option>
          </select>
        </label>
        <button type="submit" className="btn btn--primary" disabled={create.isPending || name.trim().length < 2}><Icon name="plus" />Créer le jeton</button>
      </form>
      {create.error && <ErrorNote error={create.error as ApiError} />}

      <ul className="connect__access">
        {info.tokens.map((t) => (
          <li key={t.id}>
            <div className="connect__access-main">
              <strong>{t.name}</strong>
              <span className="faint">créé le {day(t.createdAt)} · expire le {day(t.expiresAt)} · {used(t.lastUsedAt)}</span>
            </div>
            <button type="button" className="btn btn--quiet btn--sm" disabled={dropToken.isPending} onClick={() => dropToken.mutate(t.id)}><Icon name="trash" />Révoquer</button>
          </li>
        ))}
        {!info.tokens.length && <li className="faint">Aucun jeton personnel.</li>}
      </ul>

      <h3 className="connect__sub">Applications autorisées</h3>
      <p className="muted">Les assistants que tu as connectés avec « Autoriser ». Les retirer coupe leur accès tout de suite.</p>
      <ul className="connect__access">
        {info.grants.map((g) => (
          <li key={g.id}>
            <div className="connect__access-main">
              <strong>{g.name}</strong>
              <span className="faint">autorisée le {day(g.createdAt)} · {used(g.lastUsedAt)}</span>
            </div>
            <button type="button" className="btn btn--quiet btn--sm" disabled={dropGrant.isPending} onClick={() => dropGrant.mutate(g.id)}><Icon name="trash" />Retirer l’accès</button>
          </li>
        ))}
        {!info.grants.length && <li className="faint">Aucune application autorisée.</li>}
      </ul>
    </section>
  );
}
