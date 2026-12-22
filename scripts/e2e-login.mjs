// Test de bout en bout de la connexion dans un vrai navigateur (Edge ou Chrome en mode sans fenêtre).
//
//   PORT=4002 DB_FILE=data/e2e.db npm start        (autre terminal : une base jetable, jamais la vraie)
//   node scripts/e2e-login.mjs http://127.0.0.1:4002
//
// Crée un compte, se déconnecte, se reconnecte, et vérifie à chaque étape la page affichée. Ce test a été ajouté
// parce qu'un bug (cache de session vidé trop tôt) laissait l'écran de connexion affiché alors que le serveur avait
// accepté la connexion : les tests de l'API ne pouvaient pas le voir.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] ?? 'http://127.0.0.1:4000';
const candidates = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
];
const exe = candidates.find((p) => existsSync(p));
if (!exe) { console.error('Aucun Edge/Chrome trouvé.'); process.exit(2); }

const port = 9300 + Math.floor(Math.random() * 500);
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'rv-e2e-'))}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (targets.some((t) => t.type === 'page')) break; } catch {} await sleep(200); }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
};
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, (d) => (d.error ? rej(new Error(`${method}: ${d.error.message}`)) : res(d.result))); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
await send('Page.enable');
await send('Runtime.enable');

const go = async (path) => { await send('Page.navigate', { url: BASE + path }); for (let i = 0; i < 60; i++) { await sleep(150); if (await ev(`document.readyState === 'complete' && !!document.querySelector('#root > *')`)) break; } };
const setVal = (sel, v) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const where = async () => ({ path: await ev('location.pathname'), h1: await ev(`document.querySelector('h1')?.textContent ?? ''`), error: await ev(`document.querySelector('.form-error')?.textContent ?? ''`) });

let failed = 0;
const expect = (label, got, ok) => { console.log(`${ok ? 'ok  ' : 'ECHEC'} ${label} (${got.path}, « ${got.h1} »${got.error ? `, erreur : ${got.error.trim()}` : ''})`); if (!ok) failed++; };

const username = `e2e${Date.now()}`.slice(0, 24);
const password = 'phrase-de-passe-solide-42';

await go('/connexion');
expect('la page de connexion s’affiche', await where(), (await where()).path === '/connexion');

await ev(`[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent.includes('Créer')).click()`);
await sleep(200);
await setVal('#username', username); await setVal('#password', password);
await ev(`document.querySelector('form').requestSubmit()`);
await sleep(2500);
let w = await where();
expect('après l’inscription : le code de récupération est affiché', w, await ev(`!!document.querySelector('[data-testid=recovery-code]')`));
await ev(`document.querySelector('.recovery__confirm input').click()`);
await ev(`[...document.querySelectorAll('.recovery .btn--primary')][0].click()`);
await sleep(1500);
w = await where();
expect('après confirmation : l’accueil', w, w.path === '/');

await ev(`fetch('/api/auth/logout', { method: 'POST' })`);
await go('/connexion');
await setVal('#username', username); await setVal('#password', 'mauvais-mot-de-passe');
await ev(`document.querySelector('form').requestSubmit()`);
await sleep(1500);
w = await where();
expect('mauvais mot de passe : message d’erreur, on reste sur la connexion', w, w.path === '/connexion' && w.error.includes('incorrect'));

await setVal('#password', password);
await ev(`document.querySelector('form').requestSubmit()`);
await sleep(2500);
w = await where();
expect('bon mot de passe : l’accueil', w, w.path === '/' && w.h1.includes('Bonjour'));

await ev(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Se déconnecter')).click()`);
await sleep(1500);
w = await where();
expect('déconnexion : retour à la connexion', w, w.path === '/connexion');

if (errors.length) { console.log('erreurs JavaScript dans la page :', errors.join(' | ')); failed++; }
ws.close();
proc.kill();
process.exit(failed ? 1 : 0);
