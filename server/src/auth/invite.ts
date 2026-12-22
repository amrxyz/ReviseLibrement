/**
 * Codes d'invitation : l'administrateur choisit combien de temps un code vaut et combien de personnes peuvent s'en servir.
 *
 * L'administrateur voit toujours le code en cours (page Administration). Dès qu'il est épuisé (le nombre de personnes
 * voulu est atteint), le suivant est fabriqué dans la foulée ; quand il atteint l'heure, le suivant l'est à la prochaine
 * consultation. Pas de tâche planifiée, donc rien qui puisse « rater » une rotation. Un seul code valable à la fois.
 *
 * Par défaut : une heure, une personne. Les réglages (durée, nombre de personnes) s'appliquent à chaque nouveau code.
 */
import { randomInt } from 'node:crypto';
import { all, one, run } from '../db.ts';

export interface InviteSettings {
  /** Durée de validité d'un code, en minutes. */
  ttlMinutes: number;
  /** Nombre de personnes qui peuvent s'inscrire avec un même code. */
  maxUses: number;
}

export const DEFAULT_INVITE_SETTINGS: InviteSettings = { ttlMinutes: 60, maxUses: 1 };
/** Bornes : de 5 minutes à 30 jours, de 1 à 100 personnes. Au-delà, ce n'est plus une invitation. */
export const INVITE_LIMITS = { ttlMinutes: { min: 5, max: 30 * 24 * 60 }, maxUses: { min: 1, max: 100 } } as const;

/** Sans 0/O ni 1/I/L : un code recopié à la main ne se trompe pas. 31 symboles, 8 positions ≈ 40 bits. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface Invite {
  /** Forme d'affichage : XXXX-XXXX. */
  code: string;
  createdAt: number;
  expiresAt: number;
  /** Nombre de personnes qui peuvent l'utiliser, et combien l'ont déjà fait. */
  maxUses: number;
  uses: number;
}

export interface InviteUse {
  code: string;
  usedAt: number;
  usedBy: string | null;
}

/** Ignore la casse, les espaces et les tirets : « abcd efgh » vaut « ABCD-EFGH ». */
export const normalizeInvite = (input: string): string => input.toUpperCase().replace(/[^A-Z0-9]/g, '');

const display = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

function fresh(): string {
  let out = '';
  for (let i = 0; i < 8; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

export function clampSettings(s: Partial<InviteSettings>): InviteSettings {
  const clamp = (v: number | undefined, lim: { min: number; max: number }, fallback: number): number =>
    Math.min(lim.max, Math.max(lim.min, Math.round(Number.isFinite(v) ? (v as number) : fallback)));
  return {
    ttlMinutes: clamp(s.ttlMinutes, INVITE_LIMITS.ttlMinutes, DEFAULT_INVITE_SETTINGS.ttlMinutes),
    maxUses: clamp(s.maxUses, INVITE_LIMITS.maxUses, DEFAULT_INVITE_SETTINGS.maxUses)
  };
}

export function getInviteSettings(): InviteSettings {
  const row = one<{ v: string }>("SELECT v FROM kv WHERE k = 'invite_settings'");
  if (!row) return { ...DEFAULT_INVITE_SETTINGS };
  try {
    return clampSettings(JSON.parse(row.v) as Partial<InviteSettings>);
  } catch {
    return { ...DEFAULT_INVITE_SETTINGS };
  }
}

export function setInviteSettings(s: Partial<InviteSettings>): InviteSettings {
  const clean = clampSettings({ ...getInviteSettings(), ...s });
  run("INSERT INTO kv (k, v) VALUES ('invite_settings', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", JSON.stringify(clean));
  return clean;
}

interface Row { code: string; created_at: number; expires_at: number; max_uses: number; uses: number }
const toInvite = (r: Row): Invite => ({ code: display(r.code), createdAt: r.created_at, expiresAt: r.expires_at, maxUses: r.max_uses, uses: r.uses });

/** Le code en cours ; en fabrique un s'il n'y en a plus de valable. */
export function currentInvite(now = Date.now()): Invite {
  const row = one<Row>('SELECT code, created_at, expires_at, max_uses, uses FROM invite_codes WHERE uses < max_uses AND expires_at > ? ORDER BY created_at DESC LIMIT 1', now);
  if (row) return toInvite(row);
  // Nettoyage : on garde l'historique d'une semaine (qui est entré avec quel code), pas davantage.
  run('DELETE FROM invite_codes WHERE expires_at < ?', now - 7 * 86_400_000);
  const { ttlMinutes, maxUses } = getInviteSettings();
  const code = fresh();
  const expiresAt = now + ttlMinutes * 60_000;
  run('INSERT INTO invite_codes (code, created_at, expires_at, max_uses, uses) VALUES (?,?,?,?,0)', code, now, expiresAt, maxUses);
  return { code: display(code), createdAt: now, expiresAt, maxUses, uses: 0 };
}

/**
 * Invalide le code en cours et en fabrique un nouveau (code transmis à la mauvaise personne, ou simplement envie d'en
 * changer). Les réglages passés en paramètre deviennent ceux de ce code et des suivants.
 */
export function rotateInvite(settings?: Partial<InviteSettings>, now = Date.now()): Invite {
  if (settings) setInviteSettings(settings);
  run('UPDATE invite_codes SET expires_at = ? WHERE uses < max_uses AND expires_at > ?', now, now);
  return currentInvite(now);
}

/** Ce code est-il valable en ce moment ? (Sans le consommer.) */
export function inviteIsValid(input: string, now = Date.now()): boolean {
  const code = normalizeInvite(input);
  if (code.length !== 8) return false;
  return !!one('SELECT 1 FROM invite_codes WHERE code = ? AND uses < max_uses AND expires_at > ?', code, now);
}

/**
 * Consomme une place du code pour ce compte. À appeler dans la transaction qui crée le compte : l'UPDATE conditionnel
 * est atomique, donc deux inscriptions simultanées ne dépassent jamais le nombre de places.
 */
export function consumeInvite(input: string, userId: number, now = Date.now()): boolean {
  const code = normalizeInvite(input);
  if (code.length !== 8) return false;
  const taken = run('UPDATE invite_codes SET uses = uses + 1 WHERE code = ? AND uses < max_uses AND expires_at > ?', code, now).changes === 1;
  if (!taken) return false;
  run('INSERT INTO invite_uses (code, used_at, user_id) VALUES (?,?,?)', code, now, userId);
  // Dernière place prise : le code est épuisé (on garde la trace de qui l'a pris en dernier) et le suivant est fabriqué tout de suite.
  run('UPDATE invite_codes SET used_at = ?, used_by = ? WHERE code = ? AND uses >= max_uses', now, userId, code);
  currentInvite(now);
  return true;
}

/** Les dernières utilisations, pour que l'administrateur voie qui est entré. */
export function recentInviteUses(limit = 8): InviteUse[] {
  return all<{ code: string; used_at: number; name: string | null }>(
    `SELECT i.code, i.used_at, u.display_name AS name FROM invite_uses i LEFT JOIN users u ON u.id = i.user_id
      ORDER BY i.used_at DESC, i.id DESC LIMIT ?`,
    limit
  ).map((r) => ({ code: display(r.code), usedAt: r.used_at, usedBy: r.name }));
}
