/**
 * Le cœur du serveur MCP : les messages JSON-RPC et leurs réponses, indépendamment du transport.
 *
 *  - `server/tools/mcp.ts` le branche sur l'entrée/sortie standard (un assistant local) ;
 *  - `src/routes/mcp.ts` le branche sur HTTP (`POST /mcp`), pour ChatGPT, Claude, Gemini… en ligne.
 *
 * Même catalogue d'outils (`tools.ts`), même exécution : un assistant reçoit les mêmes réponses des deux côtés.
 * Aucun outil ne touche à la progression d'un utilisateur : ils ne lisent que le contenu pédagogique.
 */
import { catalog } from '../content/catalog.ts';
import { TOOLS, runTool } from './tools.ts';

export const SERVER_NAME = 'reviselibre';
export const SERVER_VERSION = '2.0.0';
/** Versions du protocole dont la poignée de main `initialize` est implémentée ici. */
export const SUPPORTED = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;
/** À partir de cette révision, le protocole est sans état et les résultats portent `resultType`. */
const STATELESS_FROM = '2026-07-28';

/** Plafond d'un résultat d'outil : au-delà, les assistants coupent ou refusent. Le texte dit comment obtenir la suite. */
export const MAX_RESULT_CHARS = 90_000;

/** Ce que l'assistant lit à la connexion : comment se servir du site pour répondre juste. */
export const INSTRUCTIONS =
  "Ce serveur donne accès au contenu d'un site de révision : cours (CM), TD, TP, QCM, exercices corrigés, annales, labos, et le texte brut des PDF des enseignants. " +
  "Méthode : 1) `liste_matieres` pour connaître les matières ; 2) `chercher` (fiches et exercices) ou `chercher_source` (texte brut des PDF) pour trouver où est la notion ; " +
  "3) `lire_fiche`, `lire_exercice`, `lire_annale` ou `lire_source` pour lire le passage exact. " +
  "Répondre à partir de ce contenu et citer le fichier et la page du PDF d'origine. Si le contenu ne couvre pas la question, le dire plutôt que d'inventer.";

export interface Msg {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

/** Version négociée d'une connexion (stdio) ou d'une requête (HTTP, où elle vient de l'en-tête `MCP-Protocol-Version`). */
export interface RpcState { version: string }

export const newState = (header?: string | null): RpcState => ({ version: header && (SUPPORTED as readonly string[]).includes(header) ? header : SUPPORTED[0] });

type Reply = { jsonrpc: '2.0'; id: number | string | null; result?: Record<string, unknown>; error?: { code: number; message: string } };

const ok = (id: number | string, result: Record<string, unknown>, state: RpcState): Reply => ({
  jsonrpc: '2.0',
  id,
  result: { ...result, ...(state.version >= STATELESS_FROM ? { resultType: 'complete' } : {}) }
});
const fail = (id: number | string | null, code: number, message: string): Reply => ({ jsonrpc: '2.0', id, error: { code, message } });

/** Version déclarée hors poignée de main (`params._meta['io.modelcontextprotocol/protocolVersion']`). */
function declaredVersion(params: Record<string, unknown>): string | null {
  const meta = params._meta;
  if (!meta || typeof meta !== 'object') return null;
  const v = (meta as Record<string, unknown>)['io.modelcontextprotocol/protocolVersion'];
  return typeof v === 'string' && v ? v : null;
}

/** Coupe un texte trop long, en disant comment la suite se lit. */
export function clip(text: string): string {
  if (text.length <= MAX_RESULT_CHARS) return text;
  const cut = text.slice(0, MAX_RESULT_CHARS);
  return `${cut.slice(0, cut.lastIndexOf('\n') > MAX_RESULT_CHARS * 0.8 ? cut.lastIndexOf('\n') : MAX_RESULT_CHARS)}\n\n_… résultat tronqué (${text.length.toLocaleString('fr-FR')} caractères). Pour la suite : relancer avec un périmètre plus étroit (sans_exercices, une page précise avec lire_source, ou chercher pour cibler le passage)._`;
}

/** Traite un message ; renvoie la réponse, ou `null` pour une notification (qui n'en reçoit jamais). */
export function handleMessage(m: Msg, state: RpcState): Reply | null {
  const { method, id } = m;
  if (typeof method !== 'string') return id !== undefined && id !== null ? fail(id, -32600, 'Invalid Request') : null;
  if (id === undefined || id === null) return null;

  const params = m.params && typeof m.params === 'object' ? m.params : {};
  const declared = declaredVersion(params);
  if (declared) state.version = declared;

  switch (method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      state.version = (SUPPORTED as readonly string[]).includes(asked) ? asked : SUPPORTED[0];
      return ok(id, {
        protocolVersion: state.version,
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: INSTRUCTIONS
      }, state);
    }
    case 'server/discover':
      return ok(id, { protocolVersions: [...SUPPORTED] }, state);
    case 'ping':
      return ok(id, {}, state);
    case 'tools/list':
      return ok(id, { tools: TOOLS }, state);
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      const args = params.arguments && typeof params.arguments === 'object' ? (params.arguments as Record<string, unknown>) : {};
      // Le catalogue est mémoïsé : les YAML ne sont pas relus à chaque appel.
      const r = runTool(name, args, catalog());
      return ok(id, { content: [{ type: 'text', text: clip(r.text) }], ...(r.isError ? { isError: true } : {}) }, state);
    }
    default:
      return fail(id, -32601, 'Method not found');
  }
}
