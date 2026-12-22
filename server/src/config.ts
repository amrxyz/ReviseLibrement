import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Sur Cloudflare, import.meta.url n'existe pas (et il n'y a pas de dossier de dépôt) : on retombe sur « / ». */
const here = (() => {
  try {
    return dirname(fileURLToPath(import.meta.url));
  } catch {
    return '/server/src';
  }
})();

/** Racine du dépôt (server/src -> ..). */
export const ROOT = resolve(here, '..', '..');

/** Charge .env (KEY=VALUE) sans dépendance ; les variables déjà définies gagnent. */
function loadDotenv(): void {
  // Les tests fixent leur propre configuration : un .env personnel ne doit pas les faire échouer.
  if (process.env.NODE_TEST_CONTEXT) return;
  const file = resolve(ROOT, '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    const [, key, raw] = m;
    if (key && process.env[key] === undefined) process.env[key] = raw!.replace(/^["']|["']$/g, '');
  }
}
loadDotenv();

const env = (k: string, d: string): string => process.env[k] ?? d;

export type SignupMode = 'closed' | 'invite' | 'open';

const inviteCode = process.env.INVITE_CODE?.trim() || '';
const requestedSignup = (process.env.SIGNUP ?? '').trim().toLowerCase();
/**
 * Qui peut se créer un compte :
 *  - closed : personne (défaut) — l'administrateur crée les comptes, l'accès reste réservé ;
 *  - invite : il faut le code d'invitation (INVITE_CODE) ;
 *  - open   : inscription libre.
 * Le tout premier compte est toujours accepté, sinon personne ne pourrait administrer le site.
 */
export const signupMode: SignupMode =
  requestedSignup === 'closed' || requestedSignup === 'invite' || requestedSignup === 'open'
    ? requestedSignup
    : inviteCode
      ? 'invite'
      : 'closed';

function nextJune(): string {
  const now = new Date();
  const year = now.getMonth() > 5 || (now.getMonth() === 5 && now.getDate() > 15) ? now.getFullYear() + 1 : now.getFullYear();
  return `${year}-06-15`;
}

export const config = {
  port: Number(env('PORT', '4000')),
  host: env('HOST', '127.0.0.1'),
  /** Base SQLite. */
  dbFile: resolve(ROOT, env('DB_FILE', 'data/revise.db')),
  /** Dossier des cours d'origine (PDF) : lu seulement, jamais modifié. */
  sourcesDir: resolve(ROOT, env('SOURCES_DIR', 'sources')),
  /** Texte extrait des PDF (cache reconstructible). */
  cacheDir: resolve(ROOT, env('CACHE_DIR', 'data/cache')),
  /** Contenu pédagogique versionné (YAML). */
  contentDir: resolve(ROOT, env('CONTENT_DIR', 'content')),
  /** Front compilé servi par le serveur en production. */
  webDist: resolve(ROOT, 'web', 'dist'),
  /** Si défini, l'inscription exige ce code (cours privés : à définir dès qu'on expose le site). */
  inviteCode,
  /** Mode d'inscription retenu au démarrage (voir SignupMode). */
  signupMode,
  sessionDays: Number(env('SESSION_DAYS', '30')),
  /** Cookie "Secure" : à activer derrière HTTPS. */
  secureCookies: env('SECURE_COOKIES', 'false') === 'true',
  /** À activer seulement derrière un proxy de confiance (lit X-Forwarded-For pour l'IP du client). */
  trustProxy: env('TRUST_PROXY', 'false') === 'true',
  /** Origines autorisées pour les requêtes qui modifient l'état (en plus de l'hôte courant). */
  allowedOrigins: env('ALLOWED_ORIGINS', 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  /** Adresse publique du site (ex. https://exemple.pages.dev) : celle que les IA reçoivent dans leurs métadonnées OAuth. À défaut, celle de la requête. */
  publicUrl: env('PUBLIC_URL', '').replace(/\/+$/, ''),
  isProd: env('NODE_ENV', 'development') === 'production',
  /** Premier jour des examens (AAAA-MM-JJ) : le planning compte les semaines qui restent. Défaut : le 15 juin qui vient. */
  partielsStart: /^\d{4}-\d{2}-\d{2}$/.test(env('EXAMENS_START', '')) ? env('EXAMENS_START', '') : nextJune()
};

/**
 * Contrôle de configuration à l'ouverture : ce qui, **en production**, rendrait le site
 * fragile ou dangereux. On avertit sans refuser de démarrer (on veut pouvoir tester un
 * conteneur avant de brancher TLS), mais l'avertissement reste dans les journaux.
 */
export function configWarnings(): string[] {
  if (!config.isProd) return [];
  const out: string[] = [];
  if (!config.secureCookies) {
    out.push("SECURE_COOKIES n'est pas à true : le cookie de session circulerait en clair. À activer dès que le site est derrière HTTPS.");
  }
  if (!config.trustProxy) {
    out.push("TRUST_PROXY n'est pas à true : derrière un proxy, toutes les requêtes portent l'adresse du proxy (limites de débit et journaux faussés).");
  }
  if (config.allowedOrigins.every((o) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o))) {
    out.push("ALLOWED_ORIGINS ne contient que des adresses locales : ajoute l'adresse publique (ex. https://revisions.exemple.fr) si le proxy réécrit l'en-tête Host.");
  }
  if (config.host === '127.0.0.1' || config.host === 'localhost') {
    out.push("HOST écoute sur la boucle locale : le site ne sera joignable qu'à l'intérieur de la machine (HOST=0.0.0.0 dans un conteneur).");
  }
  if (config.signupMode === 'open') {
    out.push("SIGNUP=open : n'importe qui peut ouvrir un compte et créer des comptes.");
  }
  if (config.inviteCode.length > 0 && config.inviteCode.length < 12) {
    out.push('INVITE_CODE fait moins de 12 caractères : un code long et aléatoire se devine beaucoup moins.');
  }
  return out;
}
