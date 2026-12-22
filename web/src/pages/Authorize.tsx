import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { Icon } from '../components/Icon';
import { ErrorNote, Notice, Spinner } from '../components/ui';

/**
 * « Autoriser une IA » : la page où aboutit /oauth/authorize quand ChatGPT, Claude ou Gemini demandent l'accès.
 * L'étudiant est déjà connecté (la page est protégée comme le reste du site) : il lit qui demande, où la réponse
 * sera renvoyée, ce qui sera permis — et ce qui ne le sera jamais — puis autorise ou refuse.
 * Le serveur revérifie tout à l'envoi : rien de ce que dit cette page n'est cru sur parole.
 */

interface Consent {
  client: { name: string; host: string; known: string | null; local: boolean };
  access: 'lecture';
}

const FIELDS = ['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state'] as const;

export function AuthorizePage() {
  const [params] = useSearchParams();
  const query = Object.fromEntries(FIELDS.flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : [])));
  const qs = new URLSearchParams(query).toString();

  const info = useQuery({ queryKey: ['mcp-consent', qs], queryFn: () => api.get<Consent>(`/mcp/consent?${qs}`), retry: false, staleTime: Infinity });
  const [leaving, setLeaving] = useState<string | null>(null);
  const decide = useMutation({
    mutationFn: (decision: 'allow' | 'deny') => api.post<{ redirectTo: string }>('/mcp/consent', { ...query, decision }),
    onSuccess: (r) => setLeaving(r.redirectTo)
  });

  // Le code part vers l'application dès que le serveur l'a émis.
  useEffect(() => {
    if (leaving) window.location.assign(leaving);
  }, [leaving]);

  if (info.isLoading) return <div className="page page--narrow"><Spinner label="Vérification de la demande…" /></div>;
  if (info.error || !info.data) {
    return (
      <div className="page page--narrow">
        <header className="page__head"><div><h1>Autorisation impossible</h1></div></header>
        <ErrorNote error={info.error} />
        <p className="muted">Reviens dans ton assistant et relance la connexion depuis le début.</p>
        <Link className="btn" to="/ia">Aller à « Connecter une IA »</Link>
      </div>
    );
  }
  const { client } = info.data;

  if (leaving) {
    return (
      <div className="page page--narrow">
        <header className="page__head"><div><h1>Retour vers {client.known ?? client.name}…</h1></div></header>
        <p className="muted">Si rien ne se passe, <a href={leaving}>clique ici pour revenir à l’application</a>. Tu peux fermer cet onglet ensuite.</p>
      </div>
    );
  }

  return (
    <div className="page page--narrow connect">
      <header className="page__head">
        <div>
          <h1>Autoriser {client.known ?? client.name} ?</h1>
          <p className="page__lede">
            Une application demande à lire le contenu de ce site pour répondre à tes questions de cours.
          </p>
        </div>
      </header>

      <section className="sheet">
        <div className="sheet__head"><h2>Demande d’accès</h2><span className="muted">lecture seule</span></div>
        <dl className="consent__who">
          <div><dt>Application</dt><dd><strong>{client.name}</strong>{client.known && <span className="badge badge--kind">{client.known}</span>}</dd></div>
          <div><dt>Elle te sera rendue à</dt><dd className="mono">{client.host}</dd></div>
        </dl>

        {!client.known && !client.local && (
          <Notice tone="amber" icon="shield" title="Application que je ne reconnais pas">
            <p>Autorise seulement si <strong>c’est toi</strong> qui viens d’ajouter ce connecteur à ton assistant. Sinon, refuse.</p>
          </Notice>
        )}

        <div className="consent__grid">
          <div>
            <h2>Elle pourra</h2>
            <ul className="consent__list consent__list--yes">
              <li><Icon name="check" />lire les fiches de cours, de TD et de TP</li>
              <li><Icon name="check" />lire les exercices corrigés et les annales</li>
              <li><Icon name="check" />lire et chercher dans le texte des PDF des enseignants</li>
            </ul>
          </div>
          <div>
            <h2>Elle ne pourra jamais</h2>
            <ul className="consent__list consent__list--no">
              <li><Icon name="x" />voir ton compte, ton mot de passe ou ta progression</li>
              <li><Icon name="x" />voir tes erreurs, tes notes ou ton classement</li>
              <li><Icon name="x" />modifier ou écrire quoi que ce soit sur le site</li>
            </ul>
          </div>
        </div>

        <p className="muted">Tu pourras retirer cet accès à tout moment dans <Link to="/ia">Connecter une IA</Link>. Il se coupe aussi si tu changes ton mot de passe.</p>

        {decide.error && <ErrorNote error={decide.error} />}
        <div className="consent__actions">
          <button type="button" className="btn btn--primary" disabled={decide.isPending} onClick={() => decide.mutate('allow')}><Icon name="check" />Autoriser</button>
          <button type="button" className="btn" disabled={decide.isPending} onClick={() => decide.mutate('deny')}>Refuser</button>
        </div>
      </section>
    </div>
  );
}
