import { serve } from '@hono/node-server';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from './app.ts';
import { purgeExpiredSessions } from './auth/session.ts';
import { purgeMcp } from './mcp/access.ts';
import { config, configWarnings } from './config.ts';
import { catalog } from './content/catalog.ts';
import { db } from './db.ts';
import { runNotificationTick } from './push/tick.ts';

const cat = catalog();
if (cat.problems.length) {
  console.warn(`⚠ ${cat.problems.length} problème(s) de contenu (npm run content:check pour le détail)`);
  for (const p of cat.problems.slice(0, 5)) console.warn(`  - ${p}`);
}

const purge = (): void => { purgeExpiredSessions(); purgeMcp(); };
purge();
setInterval(purge, 6 * 3_600_000).unref();

// Notifications : toutes les 15 minutes (sur Cloudflare, c'est le déclencheur planifié du Worker qui s'en charge).
const tick = (): void => void runNotificationTick().catch((e) => console.warn('notifications :', (e as Error).message));
setInterval(tick, 15 * 60_000).unref();

const app = buildApp();
const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`ReviseLibre — http://${info.address === '::' ? 'localhost' : info.address}:${info.port}`);
  console.log(`  ${cat.subjects.length} matières · ${cat.chapters.length} chapitres · ${cat.questions.size} questions · ${cat.exercises.size} exercices`);
  console.log(
    config.signupMode === 'open'
      ? "  inscription libre (définir INVITE_CODE ou SIGNUP=closed avant d'exposer le site)"
      : config.signupMode === 'invite'
        ? "  inscription sur code d'invitation"
        : '  inscription fermée : les comptes se créent depuis la page Administration'
  );
  for (const w of configWarnings()) console.warn(`  ⚠ ${w}`);
  if (!existsSync(join(config.webDist, 'index.html'))) console.warn('  ⚠ Site pas construit : les pages répondront « 404 ». Arrête (Ctrl+C), lance « npm run build », puis « npm start ».');
});

/**
 * Arrêt propre : sur `docker stop` (SIGTERM), on cesse d'accepter des requêtes, on laisse
 * finir celles en cours, puis on referme la base — c'est ce qui garantit que le fichier
 * SQLite (en mode WAL) est intact avant que le volume ne soit remonté ailleurs.
 */
let closing = false;
const shutdown = (signal: string): void => {
  if (closing) return;
  closing = true;
  console.log(`Arrêt (${signal})…`);
  const force = setTimeout(() => {
    console.warn('Arrêt forcé après 5 s.');
    process.exit(0);
  }, 5000);
  force.unref();
  server.close(() => {
    try {
      db.close();
    } catch {
      /* déjà fermée */
    }
    clearTimeout(force);
    process.exit(0);
  });
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
