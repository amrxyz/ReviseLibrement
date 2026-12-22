/** Connexion « mon ordinateur » : ce que le serveur sait (appareils présents) et ce que la carte affiche des deux côtés. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CLIENT_ONLINE_MS, Relay } from '../src/ai/relay.ts';
import { deviceView, hostView, NO_STATUS, statusPace, type Status } from '../../web/src/relayLink.ts';

const init = { system: 's', messages: [{ role: 'user' as const, content: 'q' }], mode: 'course' as const, sources: [] };

describe('relais : présence des appareils', () => {
  it('compte les appareils qui prennent des nouvelles, et oublie ceux qui se taisent', () => {
    let t = 1_000;
    const r = new Relay(() => t);
    assert.equal(r.clients(1), 0);
    r.touchClient(1, 'ipad-1');
    r.touchClient(1, 'iphone-1');
    r.touchClient(1, 'ipad-1');
    assert.equal(r.clients(1), 2);
    t += CLIENT_ONLINE_MS - 1;
    assert.equal(r.clients(1), 2);
    t += 2;
    assert.equal(r.clients(1), 0);
    assert.equal(r.clients(2), 0);
  });

  it('garde les comptes séparés', () => {
    const r = new Relay();
    r.touchClient(1, 'a-device');
    assert.equal(r.clients(1), 1);
    assert.equal(r.clients(2), 0);
  });

  it('dit quand le PC répond à une question', async () => {
    const r = new Relay();
    const waiting = r.poll(1, 5_000);
    assert.equal(r.busy(1), false);
    const job = r.enqueue(1, init)!;
    await waiting;
    assert.equal(r.busy(1), true);
    r.push(1, job.id, { done: true });
    assert.equal(r.busy(1), false);
  });
});

const ok = (over: Partial<Status> = {}): Status => ({ phase: 'ok', hostOnline: true, hostBusy: false, clients: 1, ...over });
const base = { hosting: true, modelReady: true, modelLoading: false };

describe('prises de nouvelles : peu de requêtes (le plan gratuit en compte 100 000 par jour)', () => {
  it('vite pendant la connexion, lentement une fois stable', () => {
    assert.ok(statusPace('client', NO_STATUS) <= 4_000);
    assert.ok(statusPace('client', ok({ hostOnline: false })) <= 4_000);
    assert.ok(statusPace('client', ok()) >= 10_000);
    assert.ok(statusPace('host', NO_STATUS, true) <= 2_500);
    assert.ok(statusPace('host', ok({ hostOnline: false }), true) <= 2_500);
    assert.ok(statusPace('host', ok(), true) >= 20_000);
    assert.ok(statusPace('host', ok({ hostOnline: false }), false) >= 20_000);
    assert.equal(statusPace('client', { ...ok(), phase: 'error' }), 5_000);
  });

  it('un appareil connecté reste visible du serveur entre deux prises de nouvelles', () => {
    assert.ok(statusPace('client', ok()) * 2 < CLIENT_ONLINE_MS);
  });

  it('une journée ouverte sur les deux appareils reste très en dessous de la limite', () => {
    const perDay = (ms: number) => (24 * 3600 * 1000) / ms;
    const total = perDay(statusPace('client', ok())) + perDay(statusPace('host', ok(), true)) + perDay(25_000);
    assert.ok(total < 20_000, String(Math.round(total)));
  });
});

describe('carte de connexion : côté ordinateur', () => {
  it('éteint : le fil est coupé, et dit si un appareil attend', () => {
    const idle = hostView({ ...base, hosting: false, status: ok({ hostOnline: false, clients: 0 }) });
    assert.equal(idle.link, 'off');
    assert.equal(idle.computer.tone, 'off');
    assert.equal(idle.device.label, 'Aucun appareil');
    const waiting = hostView({ ...base, hosting: false, status: ok({ hostOnline: false, clients: 1 }) });
    assert.equal(waiting.device.tone, 'warn');
    assert.match(waiting.device.label, /en attente/);
  });

  it('pendant le chargement du modèle puis la connexion : en cours', () => {
    const loading = hostView({ ...base, modelReady: false, modelLoading: true, status: NO_STATUS });
    assert.equal(loading.link, 'wait');
    assert.match(loading.computer.label, /Chargement/);
    const connecting = hostView({ ...base, status: ok({ hostOnline: false }) });
    assert.deepEqual([connecting.link, connecting.computer.tone, connecting.computer.label], ['wait', 'wait', 'Connexion…']);
    const first = hostView({ ...base, status: NO_STATUS });
    assert.equal(first.computer.label, 'Connexion…');
  });

  it('connecté avec un appareil : fil plein, des deux côtés vert', () => {
    const v = hostView({ ...base, status: ok({ clients: 2 }) });
    assert.equal(v.link, 'ok');
    assert.equal(v.computer.tone, 'ok');
    assert.equal(v.device.tone, 'ok');
    assert.equal(v.device.label, '2 appareils connectés');
    assert.equal(hostView({ ...base, status: ok({ clients: 1 }) }).device.label, '1 appareil connecté');
  });

  it('prêt sans appareil : il attend, et dit quoi faire', () => {
    const v = hostView({ ...base, status: ok({ clients: 0 }) });
    assert.equal(v.link, 'wait');
    assert.equal(v.computer.label, 'Prêt');
    assert.match(v.hint ?? '', /iPad/);
  });

  it('répond à une question, se reconnecte, a été remplacé', () => {
    assert.equal(hostView({ ...base, status: ok({ hostBusy: true }) }).computer.label, 'Répond');
    const down = hostView({ ...base, status: { ...ok(), phase: 'error' } });
    assert.deepEqual([down.link, down.computer.tone, down.computer.label], ['wait', 'warn', 'Reconnexion…']);
    const replaced = hostView({ ...base, hosting: false, replaced: true, status: ok() });
    assert.equal(replaced.computer.label, 'Remplacé');
  });
});

describe('carte de connexion : côté iPad ou iPhone', () => {
  it('recherche, puis connecté', () => {
    assert.deepEqual([deviceView({ status: NO_STATUS }).link, deviceView({ status: NO_STATUS }).computer.label], ['wait', 'Recherche…']);
    const v = deviceView({ status: ok() });
    assert.deepEqual([v.link, v.computer.tone, v.computer.label], ['ok', 'ok', 'Connecté']);
    assert.equal(deviceView({ status: ok({ hostBusy: true }) }).computer.label, 'Répond');
  });

  it('ordinateur introuvable : fil coupé et la marche à suivre', () => {
    const v = deviceView({ status: ok({ hostOnline: false }) });
    assert.deepEqual([v.link, v.computer.tone, v.computer.label], ['off', 'off', 'Introuvable']);
    assert.match(v.hint ?? '', /Servir mon iPad et mon iPhone/);
  });

  it('réseau qui vacille : reconnexion, pas « introuvable »', () => {
    const v = deviceView({ status: { phase: 'error', hostOnline: true, hostBusy: false, clients: 0 } });
    assert.deepEqual([v.link, v.computer.tone, v.computer.label], ['wait', 'warn', 'Reconnexion…']);
  });
});
