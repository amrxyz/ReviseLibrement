import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { CopyButton } from '../components/CopyButton';
import { Icon } from '../components/Icon';
import { McpAccess } from '../components/McpAccess';
import { ErrorNote, Notice, Spinner } from '../components/ui';

/**
 * Connecter une IA.
 *
 * La page ne fait que rendre ce que le serveur annonce : la forme exacte du
 * fichier de configuration du serveur MCP (avec le chemin réel du dépôt, qui
 * change d'une machine à l'autre), le catalogue des outils réellement exposés et
 * la liste des packs de contexte disponibles. Aucun de ces éléments n'est écrit
 * ici : ils viennent tous de `/api/ai/config`, donc l'écran ne peut pas
 * annoncer un outil que le serveur n'a pas.
 */

interface AiSnippet {
  client: string;
  title: string;
  language: 'json' | 'bash';
  code: string;
  note: string;
}

interface AiPack {
  scope: 'site' | 'subject' | 'chapter';
  id: string | null;
  label: string;
  url: string;
  chapters: number;
  questions: number;
  exercises: number;
  kchars: number;
}

interface AiConfig {
  mcp: { name: string; command: string; file: string; args: string[]; snippets: AiSnippet[] };
  tools: { name: string; description: string }[];
  packs: AiPack[];
  prompt: string;
  totals: { subjects: number; chapters: number; questions: number; exercises: number };
}

const fr = (n: number): string => n.toLocaleString('fr-FR');
const plural = (n: number, one: string, many = `${one}s`): string => `${fr(n)} ${n > 1 ? many : one}`;

/** Une phrase pour la liste des outils : la description complète sert d'infobulle. */
function firstSentence(text: string): string {
  const cut = text.indexOf('. ');
  return cut === -1 ? text : `${text.slice(0, cut + 1)}`;
}

export function ConnectPage() {
  const q = useQuery({
    queryKey: ['ai-config'],
    queryFn: () => api.get<AiConfig>('/ai/config'),
    staleTime: 5 * 60_000
  });

  if (q.isLoading) return <div className="page page--narrow"><Spinner /></div>;
  if (q.error || !q.data) return <div className="page page--narrow"><ErrorNote error={q.error} /></div>;
  const cfg = q.data;
  const command = [cfg.mcp.command, ...cfg.mcp.args].join(' ');

  return (
    <div className="page page--narrow connect">
      <header className="page__head">
        <div>
          <h1>Connecter une IA</h1>
          <p className="page__lede">
            Un assistant qui répond sur <strong>tes</strong> cours et <strong>tes</strong> TD, en s’appuyant sur les fiches du site
            d’où vient chaque réponse — au lieu de deviner. Trois façons de le brancher : un connecteur en ligne (ChatGPT,
            Claude, Gemini CLI), un petit serveur local, ou un fichier de contexte qu’on lui donne à lire.
          </p>
        </div>
      </header>

      <McpAccess />

      <Notice tone="blue" icon="shield" title="Ce qui marche sur quoi, dit franchement">
        <p>
          <strong>Le connecteur en ligne</strong> (ci-dessus) marche partout où l’assistant accepte un connecteur
          personnalisé : Claude, ChatGPT selon ton offre, Gemini CLI. C’est la voie à préférer.
        </p>
        <p>
          <strong>Le serveur local</strong> ci-dessous tourne sur ton ordinateur (Claude Desktop, Claude Code, Gemini CLI) :
          utile hors ligne ou pour travailler sur ta propre copie du dépôt. <strong>L’application Gemini</strong> n’accepte
          aucun connecteur : pour elle, un pack de contexte dans un Gem.
        </p>
      </Notice>

      <section className="sheet" aria-labelledby="contenu-title">
        <div className="sheet__head">
          <h2 id="contenu-title">Ce que l’assistant peut lire</h2>
          <span className="muted">lecture seule, jamais ta progression</span>
        </div>
        <p className="meta-line connect__totals">
          <span><span className="mono">{fr(cfg.totals.subjects)}</span> matières</span>
          <span><span className="mono">{fr(cfg.totals.chapters)}</span> fiches de cours, TD et TP</span>
          <span><span className="mono">{fr(cfg.totals.questions)}</span> QCM</span>
          <span><span className="mono">{fr(cfg.totals.exercises)}</span> exercices corrigés</span>
        </p>
        <p className="muted connect__note">
          <Icon name="info" /> Cet accès est en lecture seule et s’arrête au contenu pédagogique : ni ton compte, ni tes
          révisions, ni tes erreurs. Le serveur lit les fichiers du dépôt et n’écrit rien.
        </p>
      </section>

      <section className="sheet" aria-labelledby="mcp-title">
        <div className="sheet__head">
          <h2 id="mcp-title">Serveur MCP</h2>
          <span className="muted">{cfg.mcp.name}</span>
        </div>
        <p className="muted">
          Node suffit : le même Node qui fait tourner le site, sans paquet supplémentaire. La commande se lance
          automatiquement par l’assistant, tu n’as rien à démarrer à la main.
        </p>

        <div className="connect__field">
          <span className="connect__label">Commande</span>
          <div className="connect__code">
            <pre><code>{command}</code></pre>
            <CopyButton text={command} label="Copier" />
          </div>
        </div>

        <div className="connect__field">
          <span className="connect__label">Fichier du serveur</span>
          <div className="connect__code">
            <pre><code>{cfg.mcp.file}</code></pre>
            <CopyButton text={cfg.mcp.file} label="Copier le chemin" />
          </div>
          <span className="hint">Le chemin est propre à ce dépôt : c’est celui de la machine qui sert le site.</span>
        </div>

        <ol className="connect__steps">
          {cfg.mcp.snippets.map((s) => (
            <li key={s.client} className="connect__step">
              <div className="connect__step-head">
                <strong>{s.title}</strong>
                <span className="badge badge--kind">{s.client}</span>
              </div>
              <p className="hint">{s.note}</p>
              <div className="connect__code">
                <pre><code>{s.code}</code></pre>
                <CopyButton text={s.code} label="Copier" />
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="sheet" aria-labelledby="outils-title">
        <div className="sheet__head">
          <h2 id="outils-title">Ce que l’assistant peut demander</h2>
          <span className="muted">{plural(cfg.tools.length, 'outil')}</span>
        </div>
        <ul className="connect__tools">
          {cfg.tools.map((t) => (
            <li key={t.name}>
              <span className="mono connect__tool-name">{t.name}</span>
              <span className="muted" title={t.description}>{firstSentence(t.description)}</span>
            </li>
          ))}
        </ul>
        <p className="sheet__foot muted">
          L’assistant commence par chercher, puis lit la fiche entière : il travaille donc sur le texte exact du cours et
          non sur un résumé. Chaque bloc lu dit d’où il vient.
        </p>
      </section>

      <section className="sheet" aria-labelledby="packs-title">
        <div className="sheet__head">
          <h2 id="packs-title">Packs de contexte</h2>
          <span className="muted">Markdown, sources comprises</span>
        </div>
        <p className="muted">
          Un seul fichier suffit : le texte des fiches, ce qu’il faut savoir par cœur, et la source de chaque bloc. On le
          dépose dans un Projet Claude, un Gem Gemini ou les connaissances d’un GPT personnalisé — puis on pose ses
          questions comme d’habitude.
        </p>
        <ul className="connect__packs">
          {cfg.packs.map((p) => (
            <li key={`${p.scope}-${p.id ?? 'site'}`} className="connect__pack">
              <div className="connect__pack-main">
                <strong>{p.label}</strong>
                <span className="faint">
                  {plural(p.chapters, 'fiche')} ·{' '}
                  <span className="mono">{fr(p.questions)}</span> QCM · <span className="mono">{fr(p.exercises)}</span> exercices
                </span>
              </div>
              <span className="mono faint connect__pack-size">≈ {fr(p.kchars)} k caractères</span>
              <a className="btn btn--sm" href={p.url} download>
                <Icon name="file" />Télécharger
              </a>
            </li>
          ))}
        </ul>
        <p className="sheet__foot muted">
          <Icon name="info" /> Un pack de matière tient dans une conversation ordinaire ; le pack complet du semestre
          correspond à tout le contenu des fiches. Les deux se retéléchargent à volonté : ils sont reconstruits à partir
          du contenu à chaque téléchargement.
        </p>
      </section>

      <section className="sheet" aria-labelledby="consigne-title">
        <div className="sheet__head">
          <h2 id="consigne-title">Consigne à donner à l’assistant</h2>
        </div>
        <p className="muted">
          À coller avant ta question (ou à la fin d’un Projet / d’un GPT personnalisé). Elle demande de répondre avec tes
          fiches, de citer la page du cours et de dire quand le contenu ne répond pas.
        </p>
        <div className="connect__code">
          <pre><code>{cfg.prompt}</code></pre>
          <CopyButton text={cfg.prompt} label="Copier la consigne" />
        </div>
      </section>
    </div>
  );
}
