/**
 * Le fournisseur de l'assistante (web/src/remoteProvider.ts) et le pont qui fait jouer Claude / Gemini avec l'abonnement du PC
 * (server/tools/bridge-core.ts). Rien ici n'appelle le réseau ni ne lance d'agent : on vérifie le choix du fournisseur,
 * la requête construite, l'accord obligatoire avant tout envoi, et la lecture des flux des deux lignes de commande.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chatRequest, modelAgent, modelFamily, normalizeRemote, pairingToken, parseAgents, parseModels, parseRemote, providerLabel, type Remote } from '../../web/src/remoteProvider.ts';
import {
  AGENTS, agyArgs, agyEvent, allowedOrigins, claudeArgs, claudeEvent, codexArgs, corsHeaders, launchSpec, opencodeArgs, opencodeEvent, parseAgyModels, parseOpencodeModels,
  pickBackend, plainText, splitConversation, tokenOk, validBackend, validModel
} from '../tools/bridge-core.ts';

const msgs = [{ role: 'user' as const, content: 'Explique-moi la loi d’Amdahl' }];
const agent: Remote = { url: 'http://127.0.0.1:8787', model: 'claude:sonnet', kind: 'agent', token: 'secret-du-pont', consent: true };

describe('fournisseur distant : réglage et requête', () => {
  it('ne reconnaît un agent que si l’étudiant a accepté l’envoi', () => {
    const saved = (o: object) => JSON.stringify({ url: 'http://127.0.0.1:8787', model: 'claude:sonnet', kind: 'agent', token: 't', ...o });
    assert.equal(parseRemote(saved({ consent: true }))?.kind, 'agent');
    assert.equal(parseRemote(saved({})), null, 'sans accord enregistré, le mode n’existe pas');
    assert.equal(parseRemote(saved({ consent: 'oui' })), null);
    assert.equal(parseRemote('pas du json'), null);
    assert.equal(parseRemote(null), null);
  });

  it('garde les anciens réglages « mon ordinateur » (sans type) comme un serveur', () => {
    const r = parseRemote(JSON.stringify({ url: 'https://pc.ts.net', model: 'lfm' }));
    assert.deepEqual(r, { url: 'https://pc.ts.net', model: 'lfm', kind: 'server' });
  });

  it('construit la requête de l’agent : adresse, jeton du pont, modèle choisi, consigne puis conversation', () => {
    const req = chatRequest(agent, 'CONSIGNE avec extraits', msgs, 400);
    assert.equal(req.url, 'http://127.0.0.1:8787/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer secret-du-pont');
    assert.equal(req.body.model, 'claude:sonnet');
    assert.equal(req.body.stream, true);
    assert.equal(req.body.max_tokens, 400);
    assert.deepEqual(req.body.messages, [{ role: 'system', content: 'CONSIGNE avec extraits' }, ...msgs]);
    assert.equal('chat_template_kwargs' in req.body, false, 'réglage de llama.cpp inutile pour un agent');
  });

  it('un serveur par adresse garde sa requête d’avant (sans jeton, avec la réflexion coupée)', () => {
    const req = chatRequest({ url: 'https://pc.ts.net', model: 'lfm', kind: 'server' }, 'S', msgs, 300);
    assert.equal(req.url, 'https://pc.ts.net/v1/chat/completions');
    assert.equal('authorization' in req.headers, false);
    assert.deepEqual(req.body.chat_template_kwargs, { enable_thinking: false });
  });

  it('refuse d’écrire la requête d’un agent sans accord : rien ne peut partir', () => {
    assert.throws(() => chatRequest({ ...agent, consent: false }, 'S', msgs, 100), /rien n'est envoyé sans ton accord/);
    assert.throws(() => chatRequest({ url: agent.url, model: 'x', kind: 'agent' }, 'S', msgs, 100), /accord/);
  });

  it('n’accepte que des adresses sûres (HTTPS, ou HTTP sur ce PC)', () => {
    assert.equal(normalizeRemote('127.0.0.1:8787'), 'http://127.0.0.1:8787', 'ce PC : http implicite');
    assert.equal(normalizeRemote('mon-pc.ts.net'), 'https://mon-pc.ts.net', 'ailleurs : https implicite');
    assert.equal(normalizeRemote('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
    assert.equal(normalizeRemote('http://localhost:8787/v1'), 'http://localhost:8787');
    assert.equal(normalizeRemote('http://exemple.com'), null);
    assert.equal(normalizeRemote('https://mon-pc.tail1234.ts.net/'), 'https://mon-pc.tail1234.ts.net');
  });

  it('nomme le fournisseur en clair et classe les modèles', () => {
    assert.equal(providerLabel(agent), 'Claude sonnet (Claude Code)');
    assert.equal(providerLabel({ ...agent, model: 'agy:gemini-3.8-flash-low' }), 'gemini-3.8-flash-low (Antigravity)');
    assert.equal(providerLabel({ ...agent, model: 'agy:x' }, { 'agy:x': 'Gemini 3.8 Flash (Antigravity)' }), 'Gemini 3.8 Flash (Antigravity)');
    assert.equal(modelFamily('agy:claude-opus-4-6-thinking'), 'Claude');
    assert.equal(modelFamily('agy:gemini-3.8-flash-high'), 'Gemini');
    assert.equal(modelFamily('agy:gpt-oss-120b-medium'), 'Autre');
    assert.deepEqual(parseModels({ data: [{ id: 'a', name: 'A' }, { id: 'b' }, { nope: 1 }] }), [{ id: 'a', name: 'A' }, { id: 'b', name: 'b' }]);
    assert.deepEqual(parseModels(null), []);
  });
});

describe('pont agent : choix de l’agent et lecture des flux', () => {
  it('choisit Claude Code ou Antigravity selon le nom du modèle', () => {
    assert.deepEqual(pickBackend('claude:opus'), { kind: 'claude', model: 'opus' });
    assert.deepEqual(pickBackend('claude'), { kind: 'claude', model: 'sonnet' });
    assert.deepEqual(pickBackend('agy:gemini-3.8-flash-high'), { kind: 'agy', model: 'gemini-3.8-flash-high' });
    assert.deepEqual(pickBackend('gemini-3.8-flash-low'), { kind: 'agy', model: 'gemini-3.8-flash-low' });
    assert.equal(pickBackend(undefined).kind, 'agy');
  });

  it('ne laisse passer en argument de ligne de commande que des identifiants simples', () => {
    assert.ok(validModel('gemini-3.8-flash-low'));
    assert.ok(validModel('sonnet'));
    for (const bad of ['', '--dangerously-skip-permissions', 'a b', 'x;rm -rf /', '$(whoami)', 'a'.repeat(120)]) assert.equal(validModel(bad), false, bad);
  });

  it('sépare la consigne de la conversation', () => {
    assert.deepEqual(splitConversation([{ role: 'system', content: ' S ' }, { role: 'user', content: ' Q ' }]), { system: 'S', prompt: 'Q' });
    const multi = splitConversation([{ role: 'system', content: 'S' }, { role: 'user', content: 'Q1' }, { role: 'assistant', content: 'R1' }, { role: 'user', content: 'Q2' }]);
    assert.match(multi.prompt, /ÉTUDIANT : Q1\n\nPROF : R1\n\nÉTUDIANT : Q2/);
    assert.match(multi.prompt, /dernier message de l'ÉTUDIANT/);
  });

  it('lance les agents sans outil, sans réglages du PC, avec la consigne et le modèle', () => {
    const c = claudeArgs('sonnet', 'CONSIGNE');
    assert.deepEqual(c.slice(c.indexOf('--tools'), c.indexOf('--tools') + 2), ['--tools', '']);
    assert.deepEqual(c.slice(c.indexOf('--setting-sources'), c.indexOf('--setting-sources') + 2), ['--setting-sources', '']);
    assert.ok(c.includes('--no-session-persistence'));
    assert.equal(c[c.indexOf('--model') + 1], 'sonnet');
    assert.match(c[c.indexOf('--system-prompt') + 1]!, /^CONSIGNE\n\n.*sans utiliser aucun outil/s);
    assert.ok(!c.includes('--dangerously-skip-permissions'));
    const a = agyArgs('gemini-3.8-flash-low', 'CONSIGNE', 'QUESTION');
    assert.equal(a[a.indexOf('--mode') + 1], 'plan', 'lecture seule');
    assert.ok(!a.includes('--dangerously-skip-permissions'));
    assert.match(a[a.length - 1]!, /^-p=CONSIGNE.*QUESTION$/s);
  });

  it('lit le flux d’Antigravity (réponse morceau par morceau, puis résultat)', () => {
    const step = (text: string) => JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: text } });
    assert.deepEqual(agyEvent(step('Paris')), { type: 'delta', text: 'Paris' });
    assert.equal(agyEvent(JSON.stringify({ event: 'step_update', step_update: { step_type: 'user_input', state: 'DONE' } })), null);
    assert.equal(agyEvent(JSON.stringify({ event: 'init', init: { tools: ['run_command'] } })), null);
    assert.deepEqual(agyEvent(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'x' } })), { type: 'end' });
    assert.equal(agyEvent(JSON.stringify({ event: 'result', result: { status: 'ERROR' } }))?.type, 'error');
    assert.equal(agyEvent('pas du json'), null);
  });

  it('lit le flux de Claude Code, et dit clairement quand il n’est pas connecté', () => {
    const delta = JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Bonjour' } } });
    assert.deepEqual(claudeEvent(delta, false), { type: 'delta', text: 'Bonjour' });
    const full = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Entier' }] } });
    assert.deepEqual(claudeEvent(full, false), { type: 'delta', text: 'Entier' });
    assert.equal(claudeEvent(full, true), null, 'le texte déjà reçu morceau par morceau n’est pas répété');
    const login = claudeEvent(JSON.stringify({ type: 'assistant', error: 'authentication_failed', message: { content: [{ type: 'text', text: 'Not logged in' }] } }), false);
    assert.equal(login?.type, 'error');
    assert.match((login as { message: string }).message, /\/login/);
    assert.deepEqual(claudeEvent(JSON.stringify({ type: 'result', is_error: false }), true), { type: 'end' });
  });

  it('lit la liste des modèles d’Antigravity', () => {
    const out = 'Fetching available models...\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\nclaude-sonnet-4-6\tClaude Sonnet 4.6 (Thinking)\n';
    assert.deepEqual(parseAgyModels(out), [{ id: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash (High)' }, { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6 (Thinking)' }]);
  });

  it('n’ouvre le pont qu’au site, avec le bon jeton', () => {
    const ok = allowedOrigins();
    assert.ok(corsHeaders('http://localhost:4000', ok)?.['access-control-allow-origin']);
    assert.equal(corsHeaders('http://localhost:4000', ok)?.['access-control-allow-private-network'], 'true');
    assert.equal(corsHeaders('https://site-pirate.example', ok), null);
    assert.equal(corsHeaders(undefined, ok), null);
    assert.ok(tokenOk('Bearer abcdef', 'abcdef'));
    for (const bad of [undefined, '', 'abcdef', 'Bearer abcdeg', 'Bearer abcde', 'Bearer abcdefg']) assert.equal(tokenOk(bad, 'abcdef'), false, String(bad));
  });
});

describe('réglage en un clic : opencode, Codex, installation et connexion', () => {
  it('route chaque modèle vers son agent', () => {
    assert.deepEqual(pickBackend('opencode:opencode/beam-free'), { kind: 'opencode', model: 'opencode/beam-free' });
    assert.deepEqual(pickBackend('opencode'), { kind: 'opencode', model: 'opencode/deepseek-v4.1-flash-free' }, 'sans nom : un modèle gratuit');
    assert.deepEqual(pickBackend('codex'), { kind: 'codex', model: '' });
    assert.deepEqual(pickBackend('codex:gpt-5'), { kind: 'codex', model: 'gpt-5' });
    assert.equal(modelAgent('opencode:opencode/beam-free'), 'opencode');
    assert.equal(modelAgent('claude:sonnet'), 'claude');
    assert.equal(modelAgent('gemini-3.8-flash-low'), 'agy');
    assert.equal(providerLabel({ ...agent, model: 'opencode:opencode/beam-free' }), 'opencode/beam-free (opencode)');
    assert.equal(providerLabel({ ...agent, model: 'codex' }), 'Codex');
  });

  it('refuse les noms de modèle qui pourraient servir d’argument de commande', () => {
    assert.equal(validBackend({ kind: 'opencode', model: 'opencode/deepseek-v4.1-flash-free' }), true);
    assert.equal(validBackend({ kind: 'opencode', model: 'openrouter/~anthropic/claude-sonnet-latest' }), true);
    assert.equal(validBackend({ kind: 'opencode', model: '../../etc/passwd' }), false);
    assert.equal(validBackend({ kind: 'opencode', model: 'a/b; rm -rf /' }), false);
    assert.equal(validBackend({ kind: 'opencode', model: '--auto' }), false, 'jamais une option');
    assert.equal(validBackend({ kind: 'codex', model: '' }), true, 'Codex garde son modèle par défaut');
    assert.equal(validBackend({ kind: 'claude', model: 'so nnet' }), false);
    assert.equal(validBackend({ kind: 'agy', model: 'gemini-3.8-flash-low' }), true);
  });

  it('lance opencode sans outil, la consigne dans un fichier joint, -f en dernier', () => {
    const args = opencodeArgs('opencode/beam-free', '/tmp/w', '/tmp/w/p.md');
    assert.equal(args[0], 'run');
    assert.deepEqual(args.slice(-2), ['-f', '/tmp/w/p.md']);
    assert.deepEqual(args.slice(args.indexOf('-m'), args.indexOf('-m') + 2), ['-m', 'opencode/beam-free']);
    assert.ok(args.includes('--format') && args.includes('json'));
    assert.deepEqual(codexArgs('').slice(0, 3), ['exec', '--sandbox', 'read-only']);
    assert.equal(codexArgs('').at(-1), '-');
    assert.ok(codexArgs('gpt-5').includes('gpt-5'));
  });

  it('lit le flux d’opencode : texte, fin, erreurs', () => {
    assert.deepEqual(opencodeEvent('{"type":"text","part":{"type":"text","text":"6 fois 7 vaut 42."}}'), { type: 'delta', text: '6 fois 7 vaut 42.' });
    assert.deepEqual(opencodeEvent('{"type":"step_finish","part":{"reason":"stop"}}'), { type: 'end' });
    assert.equal(opencodeEvent('{"type":"step_finish","part":{"reason":"tool-calls"}}'), null);
    assert.equal(opencodeEvent('{"type":"step_start","part":{}}'), null);
    assert.equal(opencodeEvent('pas du json'), null);
    assert.match((opencodeEvent('{"type":"error","error":{"data":{"message":"API key missing"}}}') as { message: string }).message, /gratuit/);
    assert.equal(plainText('\u001b[32mbonjour\u001b[0m\r\n'), 'bonjour\n');
  });

  it('range les modèles d’opencode et repère les gratuits', () => {
    const list = parseOpencodeModels('opencode/beam-free\nopencode/big-pickle\nrien\n--auto\nopenrouter/~google/gemini-flash-latest\n');
    assert.deepEqual(list.map((m) => [m.id, m.free]), [['opencode:opencode/beam-free', true], ['opencode:opencode/big-pickle', false], ['opencode:openrouter/~google/gemini-flash-latest', false]]);
  });

  it('sous Windows, un script « .cmd » ne passe que si rien n’y est interprété', () => {
    assert.deepEqual(launchSpec('C:/npm/opencode.cmd', ['run', 'x'], 'win32'), { file: '"C:/npm/opencode.cmd"', args: ['"run"', '"x"'], shell: true });
    assert.throws(() => launchSpec('C:/npm/opencode.cmd', ['run', 'a & calc'], 'win32'), /caractère spécial/);
    assert.throws(() => launchSpec('C:/Users/a&b/opencode.cmd', [], 'win32'), /caractère spécial/);
    assert.deepEqual(launchSpec('/usr/bin/opencode', ['run', 'a & b'], 'linux'), { file: '/usr/bin/opencode', args: ['run', 'a & b'], shell: false });
    assert.deepEqual(launchSpec('C:/agy.exe', ['x'], 'win32'), { file: 'C:/agy.exe', args: ['x'], shell: false });
  });

  it('la liste fermée des agents : paquets npm connus, connexion sans texte venu de la requête', () => {
    assert.deepEqual(AGENTS.map((a) => a.id), ['claude', 'agy', 'opencode', 'codex']);
    assert.equal(AGENTS.find((a) => a.id === 'opencode')!.npm, 'opencode-ai');
    assert.equal(AGENTS.find((a) => a.id === 'agy')!.npm, null, 'Antigravity : commande à copier, pas d’installation par le pont');
    for (const a of AGENTS) {
      assert.match(a.bin, /^[a-z]+$/);
      if (a.npm) assert.match(a.npm, /^(@[a-z-]+\/)?[a-z-]+$/);
      if (a.login) assert.match([a.login.file, ...a.login.args].join(' '), /^[a-z]+( login)?$/);
    }
  });

  it('lit la liste d’agents du pont sans se fier à sa forme', () => {
    const body = { agents: [{ id: 'opencode', label: 'opencode', blurb: 'gratuit', found: true, oneClick: true, install: 'npm install -g opencode-ai', login: false, loginHint: '' }, { id: 'rm', label: 'x' }, { id: 'claude' }, null] };
    const list = parseAgents(body);
    assert.equal(list.length, 1);
    assert.deepEqual([list[0]!.id, list[0]!.found, list[0]!.oneClick], ['opencode', true, true]);
    assert.deepEqual(parseAgents(null), []);
    assert.deepEqual(parseAgents({ agents: 'oui' }), []);
  });

  it('n’accepte comme lien d’appairage qu’un jeton de la bonne forme', () => {
    const token = 'deaed7b9763597fcf9cf74a003c96c4fb1a03b655a9674a5';
    assert.equal(pairingToken(`#pont=${token}`), token);
    assert.equal(pairingToken('#pont=court'), null);
    assert.equal(pairingToken(`#pont=${token}&x=1`), null);
    assert.equal(pairingToken('#autre=abc'), null);
    assert.equal(pairingToken(''), null);
  });
});
