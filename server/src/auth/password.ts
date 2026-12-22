import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const N = 2 ** 15;
const R = 8;
const P = 1;
const KEYLEN = 64;
const OPTS: ScryptOptions = { N, r: R, p: P, maxmem: 128 * N * R * 2 };

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((res, rej) => scryptCb(password, salt, keylen, opts, (e, k) => (e ? rej(e) : res(k))));
}

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Format : scrypt$N$r$p$sel$hash (base64). Les paramètres voyagent avec le hash → migrables. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEYLEN, OPTS);
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, saltB64, hashB64] = stored.split('$');
  if (alg !== 'scrypt' || !n || !r || !p || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const opts: ScryptOptions = { N: Number(n), r: Number(r), p: Number(p), maxmem: 128 * Number(n) * Number(r) * 2 };
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, opts);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Mot de passe provisoire : 96 bits aléatoires, 16 caractères. Remis une seule fois à l'intéressé,
 * qui le change à sa première connexion. Utilisé par l'administration et par `npm run user:create`.
 */
export const temporaryPassword = (): string => randomBytes(12).toString('base64url');

/** Hash factice, calculé une fois : on le vérifie quand le pseudo est inconnu pour ne pas révéler son existence par le temps de réponse. */
let dummy: Promise<string> | null = null;
export function dummyVerify(password: string): Promise<boolean> {
  dummy ??= hashPassword('dummy-password-for-timing');
  return dummy.then((h) => verifyPassword(password, h)).then(() => false);
}

const COMMON = new Set([
  'password', 'password1', 'motdepasse', 'azerty123', 'azertyuiop', '12345678', '123456789', '1234567890',
  'qwertyuiop', 'azerty1234', 'iloveyou'
]);

export function passwordProblem(password: string, username: string): string | null {
  if (password.length < PASSWORD_MIN) return `Le mot de passe doit faire au moins ${PASSWORD_MIN} caractères.`;
  if (password.length > PASSWORD_MAX) return `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX} caractères.`;
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'Ce mot de passe est trop courant.';
  const local = username.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return 'Le mot de passe ne doit pas contenir ton pseudo.';
  if (/^(.)\1+$/.test(password)) return 'Le mot de passe est trop répétitif.';
  return null;
}
