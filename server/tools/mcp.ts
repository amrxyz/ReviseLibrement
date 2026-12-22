/**
 * npm run mcp
 * Serveur MCP (Model Context Protocol) sur l'entrée/sortie standard : il donne à
 * un assistant local (Claude Desktop, Claude Code, Gemini CLI…) le contenu exact des
 * fiches, QCM, exercices, annales et PDF, avec leurs sources.
 *
 * Transport stdio = JSON-RPC 2.0 délimité par des retours à la ligne : un objet
 * JSON par ligne. **Sur stdout, uniquement des messages MCP valides** ; tout
 * diagnostic part sur stderr (sinon le client reçoit une ligne illisible).
 *
 * Les messages et les outils viennent de `src/ai/mcpCore.ts` : la version en ligne
 * (`POST /mcp`, pour ChatGPT, Claude.ai, Gemini…) répond exactement de la même façon.
 */
import { handleMessage, newState, SERVER_NAME, SERVER_VERSION, type Msg } from '../src/ai/mcpCore.ts';
import { catalog } from '../src/content/catalog.ts';
import { config } from '../src/config.ts';

const state = newState();

const send = (msg: unknown): void => {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
};

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg: Msg;
    try {
      msg = JSON.parse(line) as Msg;
    } catch {
      console.error(`Ligne ignorée (JSON invalide) : ${line.slice(0, 200)}`);
      continue;
    }
    try {
      const reply = handleMessage(msg, state);
      if (reply) send(reply);
    } catch (e) {
      console.error(`Échec du traitement de « ${msg.method ?? '?'} » : ${(e as Error).message}`);
    }
  }
});
process.stdin.on('end', () => {
  console.error('Entrée fermée : arrêt du serveur MCP.');
  process.exit(0);
});

const cat = catalog();
console.error(
  `Serveur MCP ${SERVER_NAME} v${SERVER_VERSION} — ${cat.subjects.length} matières, ${cat.chapters.length} fiches, ` +
    `${cat.exercises.size} exercices, ${cat.papers.length} sujets · contenu : ${config.contentDir}`
);
if (cat.problems.length) console.error(`⚠ ${cat.problems.length} problème(s) de contenu (npm run content:check).`);
