import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Code de récupération de compte : remis UNE fois à l'inscription, seul moyen de rouvrir un compte dont on a perdu
 * le mot de passe (il n'y a plus d'adresse e-mail). 20 caractères tirés dans un alphabet de 32 sans caractères
 * ambigus (ni 0/O ni 1/I) : 100 bits d'entropie, donc un simple SHA-256 suffit à le stocker (aucun dictionnaire possible).
 */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LENGTH = 20;

/** Un code tout neuf, affiché par groupes de 4 : XXXX-XXXX-XXXX-XXXX-XXXX. */
export function generateRecoveryCode(): string {
  const bytes = randomBytes(LENGTH);
  let raw = '';
  for (let i = 0; i < LENGTH; i++) raw += ALPHABET[bytes[i]! % ALPHABET.length];
  return raw.match(/.{4}/g)!.join('-');
}

/** Tolère minuscules, espaces et tirets saisis à la main ; O et I sont lus comme 0 et 1... qui n'existent pas, donc rejetés. */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export const hashRecoveryCode = (code: string): string => createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');

/** Comparaison en temps constant du code saisi avec l'empreinte stockée. */
export function recoveryCodeMatches(input: string, storedHash: string | null | undefined): boolean {
  const normalized = normalizeRecoveryCode(input);
  if (!storedHash || normalized.length !== LENGTH) return false;
  const a = Buffer.from(hashRecoveryCode(normalized), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
