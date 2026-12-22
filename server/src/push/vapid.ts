import { one, run } from '../db.ts';

/**
 * Clés VAPID : l'identité du serveur auprès des services de notification (Apple, Google, Mozilla).
 * Elles sont créées au premier besoin et gardées dans la base (table `kv`) : aucune configuration à faire.
 * On peut les imposer avec VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (base64url) si on déplace le site.
 */
export interface Vapid {
  subject: string;
  /** Point P-256 non compressé (65 octets), en base64url : c'est ce que le navigateur reçoit pour s'abonner. */
  publicKey: string;
  /** Scalaire privé `d` (32 octets), en base64url. */
  privateKey: string;
}

const b64url = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
const fromB64url = (s: string): Uint8Array => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

let cached: Vapid | null = null;

export async function vapidKeys(): Promise<Vapid> {
  if (cached) return cached;
  const subject = process.env.VAPID_SUBJECT || 'https://exemple.pages.dev';
  const envPub = process.env.VAPID_PUBLIC_KEY;
  const envPriv = process.env.VAPID_PRIVATE_KEY;
  if (envPub && envPriv) return (cached = { subject, publicKey: envPub, privateKey: envPriv });

  const stored = one<{ v: string }>("SELECT v FROM kv WHERE k = 'vapid'");
  if (stored) {
    const k = JSON.parse(stored.v) as { publicKey: string; privateKey: string };
    return (cached = { subject, ...k });
  }
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as { privateKey: Parameters<typeof crypto.subtle.exportKey>[1]; publicKey: unknown };
  const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as { x?: string; y?: string; d?: string };
  const pub = new Uint8Array(65);
  pub[0] = 4;
  pub.set(fromB64url(jwk.x!), 1);
  pub.set(fromB64url(jwk.y!), 33);
  const keys = { publicKey: b64url(pub), privateKey: jwk.d! };
  // Deux requêtes simultanées ne doivent pas créer deux paires : la première écrite gagne.
  run("INSERT OR IGNORE INTO kv (k, v) VALUES ('vapid', ?)", JSON.stringify(keys));
  const winner = JSON.parse(one<{ v: string }>("SELECT v FROM kv WHERE k = 'vapid'")!.v) as typeof keys;
  return (cached = { subject, ...winner });
}

/** Pour les tests : oublie la paire gardée en mémoire. */
export function resetVapidCache(): void {
  cached = null;
}
