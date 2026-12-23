/** Carnets : la seule chose que le serveur fait pour eux, mettre en relation deux appareils d'un même compte (carnets/signal.ts). */
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { signaling } from '../carnets/signal.ts';
import { body, HttpError } from '../http.ts';

export const carnets = new Hono<AppEnv>();
carnets.use('/carnets/*', requireAuth);

const DeviceId = z.string().regex(/^[0-9a-f]{12}$/, "identifiant d'appareil invalide");
/** Seulement ce qu'il faut pour établir la connexion : rien d'autre ne peut passer par ici. */
const Signal = z.object({
  kind: z.enum(['offer', 'answer', 'bye']),
  session: z.string().regex(/^[0-9a-f]{32}$/),
  sdp: z.string().max(12_000).startsWith('v=0').optional()
}).strict();

carnets.post('/carnets/signal/poll', async (c) => {
  const b = await body(c, z.object({ device: z.object({ id: DeviceId, name: z.string().trim().min(1).max(60) }), known: z.array(DeviceId).max(16).default([]), tab: z.string().max(32).default('') }));
  return c.json(await signaling.poll(c.get('user').id, b.device, b.known, undefined, c.req.raw.signal, b.tab));
});

carnets.post('/carnets/signal/send', async (c) => {
  const b = await body(c, z.object({ from: DeviceId, to: DeviceId, data: Signal }));
  if (!signaling.send(c.get('user').id, b.from, b.to, b.data)) throw new HttpError(404, 'gone', "L'autre appareil n'est plus là.");
  return c.json({ ok: true });
});

carnets.post('/carnets/signal/leave', async (c) => {
  const b = await body(c, z.object({ device: DeviceId }));
  signaling.leave(c.get('user').id, b.device);
  return c.json({ ok: true });
});
