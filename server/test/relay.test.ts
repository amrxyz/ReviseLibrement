/** Relais « mon ordinateur » : le PC du compte répond aux questions de ses autres appareils. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HOST_ONLINE_MS, Relay, type RelayEvent } from '../src/ai/relay.ts';

const init = { system: 'consigne', messages: [{ role: 'user' as const, content: 'bonjour' }], mode: 'course' as const, sources: [] };

async function collect(gen: AsyncGenerator<RelayEvent>): Promise<RelayEvent[]> {
  const out: RelayEvent[] = [];
  for await (const ev of gen) out.push(ev);
  return out;
}

describe('relais : le PC du compte', () => {
  it("refuse une question quand aucun ordinateur n'est en ligne", () => {
    const r = new Relay();
    assert.equal(r.online(1), false);
    assert.equal(r.enqueue(1, init), null);
  });

  it('transmet la question à l’ordinateur en attente, et la réponse revient morceau par morceau', async () => {
    const r = new Relay();
    const waiting = r.poll(1, 5_000);
    assert.equal(r.online(1), true);
    const job = r.enqueue(1, init)!;
    assert.ok(job);
    const got = await waiting;
    assert.ok(got && got !== 'replaced');
    assert.equal(got.id, job.id);
    assert.equal(got.system, 'consigne');

    const reading = collect(r.stream(job));
    r.push(1, job.id, { text: 'Salut ' });
    r.push(1, job.id, { text: 'toi.' });
    r.push(1, job.id, { done: true });
    assert.deepEqual(await reading, [
      { type: 'delta', text: 'Salut ' },
      { type: 'delta', text: 'toi.' },
      { type: 'done' }
    ]);
  });

  it('garde la question en file quand l’ordinateur est occupé, puis la lui donne au prochain appel', async () => {
    const r = new Relay();
    await r.poll(1, 1); // l'ordinateur s'annonce puis part répondre
    const job = r.enqueue(1, init)!;
    assert.ok(job);
    const next = await r.poll(1, 5_000);
    assert.ok(next && next !== 'replaced');
    assert.equal(next.id, job.id);
  });

  it('ne sert que le compte concerné', async () => {
    const r = new Relay();
    void r.poll(1, 5_000);
    assert.equal(r.enqueue(2, init), null);
    const job = r.enqueue(1, init)!;
    assert.deepEqual(r.push(2, job.id, { text: 'intrus' }), { ok: false, cancel: true });
    assert.equal(job.chunks.length, 0);
  });

  it('prévient l’ordinateur quand l’autre appareil a cessé d’écouter', async () => {
    const r = new Relay();
    void r.poll(1, 5_000);
    const job = r.enqueue(1, init)!;
    const ctrl = new AbortController();
    const reading = collect(r.stream(job, ctrl.signal));
    ctrl.abort();
    await reading;
    assert.equal(r.push(1, job.id, { text: 'encore' }).cancel, true);
  });

  it('transmet une erreur du PC', async () => {
    const r = new Relay();
    void r.poll(1, 5_000);
    const job = r.enqueue(1, init)!;
    const reading = collect(r.stream(job));
    r.push(1, job.id, { error: 'modèle indisponible' });
    assert.deepEqual(await reading, [{ type: 'error', message: 'modèle indisponible' }]);
  });

  it('un nouvel onglet du même compte prend le relais du précédent', async () => {
    const r = new Relay();
    const first = r.poll(1, 5_000);
    const second = r.poll(1, 5_000);
    assert.equal(await first, 'replaced');
    const job = r.enqueue(1, init)!;
    const got = await second;
    assert.ok(got && got !== 'replaced' && got.id === job.id);
  });

  it('dit l’ordinateur hors ligne quand il ne se manifeste plus', async () => {
    let t = 1_000;
    const r = new Relay(() => t);
    await r.poll(1, 1);
    assert.equal(r.online(1), true);
    t += HOST_ONLINE_MS + 1;
    assert.equal(r.online(1), false);
    assert.equal(r.enqueue(1, init), null);
  });

  it('abandonne la réponse si le PC se tait', async () => {
    let t = 1_000;
    const r = new Relay(() => t);
    void r.poll(1, 50);
    const job = r.enqueue(1, init)!;
    t += 61_000;
    assert.deepEqual(await collect(r.stream(job)), [{ type: 'error', message: 'Ton ordinateur ne répond plus : est-il toujours allumé, avec le site ouvert ?' }]);
  });
});
