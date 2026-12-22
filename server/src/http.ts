import type { Context } from 'hono';
import type { ZodType } from 'zod';
import { config } from './config.ts';

/**
 * Taille maximale d'un corps JSON. Le plus gros message légitime du site fait quelques
 * kilo-octets (signalement d'erreur limité à 1000 signes, réponse de QCM) : on refuse
 * bien avant, sinon une seule requête peut remplir la mémoire du serveur.
 */
export const MAX_BODY_BYTES = 64 * 1024;

export class HttpError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429;
  code: string;
  constructor(status: HttpError['status'], code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function clientIp(c: Context): string {
  if (config.trustProxy) {
    // Cloudflare pose CF-Connecting-IP ; les autres proxys, X-Forwarded-For.
    const cf = c.req.header('cf-connecting-ip')?.trim();
    if (cf) return cf;
    const xff = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (xff) return xff;
  }
  // Serveur Node : l'adresse de la socket (ce que lisait getConnInfo de @hono/node-server).
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress ?? 'unknown';
}

/**
 * Lit un flux en refusant de dépasser `max` octets (413). On ne fait pas confiance à
 * `Content-Length` : il peut manquer (transfert en morceaux) ou mentir.
 */
export async function readCapped(stream: ReadableStream<Uint8Array> | null, max: number): Promise<string> {
  if (!stream) return '';
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new HttpError(413, 'payload_too_large', 'Requête trop volumineuse.');
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** Lit et valide un corps JSON. Exige Content-Type: application/json (ce qui force un pré-vol CORS pour les sites tiers). */
export async function body<T>(c: Context, schema: ZodType<T, any, any>): Promise<T> {
  const ct = c.req.header('content-type') ?? '';
  if (!ct.toLowerCase().startsWith('application/json')) throw new HttpError(400, 'bad_content_type', 'Corps JSON attendu.');
  const declared = Number(c.req.header('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new HttpError(413, 'payload_too_large', 'Requête trop volumineuse.');
  let raw: unknown;
  try {
    raw = JSON.parse(await readCapped(c.req.raw.body, MAX_BODY_BYTES));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'bad_json', 'JSON invalide.');
  }
  const res = schema.safeParse(raw);
  if (!res.success) {
    const first = res.error.issues[0];
    throw new HttpError(422, 'invalid', first ? `${first.path.join('.') || 'corps'} : ${first.message}` : 'Données invalides.');
  }
  return res.data;
}
