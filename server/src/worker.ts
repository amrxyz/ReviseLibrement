/**
 * Point d'entrée Cloudflare Workers.
 *
 *   navigateur ──► Worker ──┬─ /api/*  ──► Durable Object « ReviseDB » : toute l'application Hono,
 *                           │              sa base SQLite (SQL synchrone, comme node:sqlite) ; lit les PDF dans les assets
 *                           └─ le reste ──► fichiers statiques du front (web/dist)
 *
 * Un seul Durable Object porte toute la base : les requêtes y passent l'une après l'autre, ce qui
 * rend les transactions et les limites de débit en mémoire aussi sûres que sur un serveur unique.
 */
import { DurableObject } from 'cloudflare:workers';
import type { Param, Row, SqlBackend } from './db.ts';
import bundle from './generated/bundle.json' with { type: 'json' };

interface Env {
  APP: DurableObjectNamespace<ReviseDB>;
  ASSETS: Fetcher;
  [k: string]: unknown;
}

function sqliteBackend(storage: DurableObjectStorage): SqlBackend {
  const sql = storage.sql;
  sql.exec('CREATE TABLE IF NOT EXISTS _meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
  return {
    exec: (q) => void sql.exec(q).toArray(),
    get: (q, p: Param[]) => sql.exec(q, ...(p as SqlStorageValue[])).toArray()[0] as Row | undefined,
    all: (q, p: Param[]) => sql.exec(q, ...(p as SqlStorageValue[])).toArray() as Row[],
    run: (q, p: Param[]) => {
      sql.exec(q, ...(p as SqlStorageValue[])).toArray();
      const r = sql.exec('SELECT changes() AS c, last_insert_rowid() AS id').one() as { c: number; id: number };
      return { changes: r.c, lastId: r.id };
    },
    tx: (fn) => storage.transactionSync(fn),
    version: () => (sql.exec("SELECT v FROM _meta WHERE k = 'version'").toArray()[0] as { v: number } | undefined)?.v ?? 0,
    setVersion: (v) => void sql.exec("INSERT INTO _meta (k, v) VALUES ('version', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", v).toArray()
  };
}

export class ReviseDB extends DurableObject<Env> {
  private app!: { fetch(req: Request, env: unknown, ctx: unknown): Response | Promise<Response> };
  private ready!: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ready = ctx.blockConcurrencyWhile(async () => {
      // La configuration se lit dans process.env au chargement des modules : on la pose avant de les importer.
      for (const [k, v] of Object.entries(env)) if (typeof v === 'string') process.env[k] = v;

      const [{ migrate, useBackend }, { useContentBundle, catalog }, { useCacheBundle }, { useAssets }, { buildApp }, { purgeExpiredSessions }, { purgeMcp }] = await Promise.all([
        import('./db.ts'),
        import('./content/catalog.ts'),
        import('./sources/cache.ts'),
        import('./sources/store.ts'),
        import('./app.ts'),
        import('./auth/session.ts'),
        import('./mcp/access.ts')
      ]);
      const backend = sqliteBackend(ctx.storage);
      migrate(backend);
      useBackend(backend);
      useContentBundle(bundle.content);
      useCacheBundle({ caches: bundle.caches as never, manifest: bundle.manifest as never });
      useAssets(env.ASSETS);
      for (const p of catalog().problems.slice(0, 5)) console.warn(`⚠ contenu : ${p}`);
      purgeExpiredSessions();
      purgeMcp();
      this.app = buildApp();
    });
  }

  fetch(request: Request): Promise<Response> | Response {
    return this.app.fetch(request, this.env, this.ctx);
  }

  /** Appelé par le déclencheur planifié : rappels de révision, dépassements au classement, DS proches (voir push/tick.ts). */
  async tick(): Promise<{ sent: number; users: number }> {
    await this.ready;
    const { runNotificationTick } = await import('./push/tick.ts');
    return runNotificationTick();
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    const { pathname } = new URL(request.url);
    // /mcp, /oauth/* et /.well-known/* : l'accès des IA (voir routes/oauth.ts), servi par la même application que /api.
    if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/mcp' || pathname.startsWith('/oauth/') || pathname.startsWith('/.well-known/')) {
      return env.APP.get(env.APP.idFromName('main')).fetch(request);
    }
    // Les PDF des enseignants sont dans les assets mais ne se lisent que via l'API, après vérification de la session.
    if (pathname.startsWith('/_pdf/')) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },

  // Déclencheur planifié (toutes les 15 minutes, voir wrangler.jsonc) : réveille la base pour envoyer les notifications.
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const r = await env.APP.get(env.APP.idFromName('main')).tick();
    console.log(`notifications : ${r.sent} envoyée(s), ${r.users} compte(s)`);
  }
} satisfies ExportedHandler<Env>;
