import { Hono } from 'hono';
import { z } from 'zod';
import { prepare } from '../ai/assistant.ts';
import { relay } from '../ai/relay.ts';
import { RateLimiter } from '../auth/rateLimit.ts';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { body, HttpError } from '../http.ts';

/**
 * L'assistante vocale : le modèle (LFM3-1.7B) tourne dans le navigateur de l'étudiant, qui n'envoie ici que sa question.
 * Le serveur cherche dans le contenu du site (fiches, exercices, QCM) et renvoie la consigne toute prête avec les extraits
 * et leurs sources ; il ne rédige rien et ne coûte donc rien par question.
 */
export const assistant = new Hono<AppEnv>();
assistant.use('*', requireAuth);

/** La recherche parcourt tout le contenu : on borne le rythme par compte. */
const perMinute = new RateLimiter(30, 60_000);

const Prepare = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(2500) }))
    .min(1)
    .max(12),
  context: z
    .object({
      chapterId: z.string().max(120).optional(),
      subjectId: z.string().max(60).optional(),
      exerciseId: z.string().max(120).optional(),
      /** L'étape de la marche à suivre d'un exercice sur laquelle l'étudiant demande de l'aide. */
      focus: z
        .union([z.object({ q: z.number().int().min(0).max(40), s: z.number().int().min(0).max(40), reveal: z.boolean().optional() }), z.object({ section: z.string().max(120) })])
        .optional()
    })
    .optional()
});

assistant.post('/assistant/prepare', async (c) => {
  const input = await body(c, Prepare);
  if (input.messages[input.messages.length - 1]!.role !== 'user') throw new HttpError(400, 'bad_request', 'Le dernier message doit être la question.');

  const key = String(c.get('user').id);
  const wait = perMinute.retryAfter(key);
  if (wait) {
    c.header('Retry-After', String(wait));
    throw new HttpError(429, 'rate_limited', `Trop de questions pour l'instant : réessaie dans ${wait < 90 ? `${wait} s` : `${Math.ceil(wait / 60)} min`}.`);
  }
  perMinute.hit(key);

  c.header('cache-control', 'no-store');
  return c.json(prepare(input));
});

/* ───────────── relais « mon ordinateur » : un onglet du PC répond aux questions des autres appareils du même compte (ai/relay.ts) ───────────── */

const userId = (c: { get(k: 'user'): { id: number } }): number => c.get('user').id;

/** Un ordinateur est-il en ligne pour ce compte ? Sert à l'iPad pour choisir où faire tourner le modèle. */
assistant.get('/assistant/relay/status', (c) => {
  c.header('cache-control', 'no-store');
  const id = userId(c);
  // Un appareil léger qui prend des nouvelles se signale (`role=client`) : l'ordinateur peut ainsi afficher « iPad connecté ».
  const cid = c.req.query('cid');
  if (c.req.query('role') === 'client' && cid && /^[\w-]{4,40}$/.test(cid)) relay.touchClient(id, cid);
  return c.json({ hostOnline: relay.online(id), hostBusy: relay.busy(id), clients: relay.clients(id) });
});

/** L'onglet du PC attend une question (requête longue, ≈ 25 s). 204 : rien pour l'instant, il redemande aussitôt. */
assistant.post('/assistant/relay/host/poll', async (c) => {
  const job = await relay.poll(userId(c), undefined, c.req.raw.signal);
  c.header('cache-control', 'no-store');
  if (job === 'replaced') throw new HttpError(409, 'replaced', 'Un autre onglet de ce compte sert maintenant tes appareils.');
  if (!job) return c.body(null, 204);
  return c.json({ id: job.id, system: job.system, messages: job.messages, mode: job.mode });
});

const Push = z.object({ text: z.string().max(20_000).optional(), done: z.boolean().optional(), error: z.string().max(300).optional() });

/** L'onglet du PC envoie un morceau de la réponse. `cancel` : l'appareil qui a posé la question n'écoute plus, il faut s'arrêter. */
assistant.post('/assistant/relay/host/jobs/:id/push', async (c) => {
  const part = await body(c, Push);
  c.header('cache-control', 'no-store');
  return c.json(relay.push(userId(c), c.req.param('id'), part));
});

/** Pose une question qu'un autre appareil (le PC du compte) fera traiter : même flux NDJSON que l'assistante locale (sources, delta, done, error). */
assistant.post('/assistant/relay/ask', async (c) => {
  const input = await body(c, Prepare);
  if (input.messages[input.messages.length - 1]!.role !== 'user') throw new HttpError(400, 'bad_request', 'Le dernier message doit être la question.');
  const key = String(userId(c));
  const wait = perMinute.retryAfter(key);
  if (wait) {
    c.header('Retry-After', String(wait));
    throw new HttpError(429, 'rate_limited', `Trop de questions pour l'instant : réessaie dans ${wait < 90 ? `${wait} s` : `${Math.ceil(wait / 60)} min`}.`);
  }
  perMinute.hit(key);

  const { system, messages, sources, mode } = prepare(input);
  const job = relay.enqueue(userId(c), { system, messages, sources, mode });
  if (!job) throw new HttpError(409, 'host_offline', "Ton ordinateur n'est pas en ligne : ouvre le site dessus et active « Servir mon iPad et mon iPhone ».");

  const enc = new TextEncoder();
  const signal = c.req.raw.signal;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
      try {
        send({ type: 'sources', sources });
        for await (const ev of relay.stream(job, signal)) send(ev);
      } catch (e) {
        if (!signal.aborted) send({ type: 'error', message: e instanceof Error ? e.message : 'Erreur du relais.' });
      } finally {
        try {
          controller.close();
        } catch {
          /* le navigateur a déjà fermé la connexion */
        }
      }
    }
  });
  return c.body(stream, 200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
});
