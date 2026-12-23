import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { config } from './config.ts';
import { csrfGuard, type AppEnv } from './auth/session.ts';
import { HttpError } from './http.ts';
import { one } from './db.ts';
import { admin } from './routes/admin.ts';
import { mcpAccess } from './routes/mcpAccess.ts';
import { oauth } from './routes/oauth.ts';
import { ai } from './routes/ai.ts';
import { assistant } from './routes/assistant.ts';
import { auth } from './routes/auth.ts';
import { content } from './routes/content.ts';
import { express } from './routes/express.ts';
import { board } from './routes/leaderboard.ts';
import { carnets } from './routes/carnets.ts';
import { notifications } from './routes/notifications.ts';
import { papers } from './routes/papers.ts';
import { planning } from './routes/planning.ts';
import { study } from './routes/study.ts';

export function buildApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        // 'wasm-unsafe-eval' : compiler le moteur WebAssembly du modèle de l'assistante (jamais eval() de JavaScript).
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        // KaTeX pose des styles en ligne ; aucun script en ligne n'est autorisé.
        styleSrc: ["'self'", "'unsafe-inline'"],
        // Les miniatures des vidéos viennent du CDN d'images de YouTube.
        imgSrc: ["'self'", 'data:', 'https://i.ytimg.com'],
        fontSrc: ["'self'", 'data:'],
        // Le modèle de l'assistante se télécharge une fois depuis Hugging Face, puis reste dans le cache du navigateur. « Mon ordinateur » :
        // le PC de l'étudiant, joint par un lien HTTPS Tailscale ou Cloudflare Tunnel (seulement ces deux domaines).
        connectSrc: ["'self'", 'https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co', 'https://*.ts.net', 'https://*.trycloudflare.com', 'http://127.0.0.1:*', 'http://localhost:*'],
        // Aucun plugin (Flash, applet…) : les PDF s'ouvrent dans une iframe, pas dans <object>.
        objectSrc: ["'none'"],
        // Lecteur vidéo intégré : seulement le domaine « nocookie », et seulement quand on clique.
        frameSrc: ["'self'", 'https://www.youtube-nocookie.com'],
        frameAncestors: ["'self'"], // le lecteur de PDF s'ouvre dans un panneau de la même origine
        baseUri: ["'self'"],
        formAction: ["'self'"]
      },
      xFrameOptions: 'SAMEORIGIN',
      /** Ignoré en HTTP, actif dès que le site est derrière HTTPS : le navigateur ne revient plus en clair. */
      strictTransportSecurity: 'max-age=31536000; includeSubDomains',
      referrerPolicy: 'same-origin',
      // Le micro n'est permis qu'à ce site : l'assistant vocal l'utilise (le navigateur demande l'autorisation).
      permissionsPolicy: { camera: [], microphone: ['self'], geolocation: [] }
    })
  );

  const api = new Hono<AppEnv>();
  api.use('*', csrfGuard);
  api.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  /**
   * Sonde de disponibilité : elle ne dit rien du contenu ni des comptes, seulement que le
   * processus répond **et** que la base est lisible. C'est ce que Docker et les plateformes
   * d'hébergement interrogent ; c'est pour cela qu'elle est la seule route publique de l'API.
   */
  api.get('/health', (c) => {
    try {
      one('SELECT 1');
    } catch {
      return c.json({ ok: false, db: 'unreadable' }, 503);
    }
    return c.json({ ok: true });
  });

  api.route('/auth', auth);
  api.route('/', content);
  api.route('/', express);
  api.route('/', study);
  api.route('/', planning);
  api.route('/', papers);
  api.route('/', board);
  api.route('/', notifications);
  api.route('/', ai);
  api.route('/', assistant);
  api.route('/', carnets);
  api.route('/', mcpAccess);
  api.route('/', admin);
  api.notFound((c) => c.json({ error: 'not_found', message: 'Route inconnue.' }, 404));
  app.route('/api', api);
  // Accès des IA (ChatGPT, Claude, Gemini) : à la racine du site, là où les clients MCP et OAuth les cherchent.
  app.route('/', oauth);

  /**
   * Filet de l'API : une route `/api/…` inconnue doit répondre en JSON, jamais par la page du
   * site. Sans cette ligne, une session valide traversait les middlewares sans qu'aucune route
   * ne corresponde, et la requête retombait sur le repli `index.html` : un chemin mal orthographié
   * renvoyait **200 + du HTML** à un client qui attendait du JSON.
   */
  app.all('/api/*', (c) => c.json({ error: 'not_found', message: 'Route inconnue.' }, 404));

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.code, message: err.message }, err.status);
    console.error(err);
    return c.json({ error: 'internal', message: 'Erreur interne.' }, 500);
  });

  // Production : le serveur sert aussi le front compilé (une seule commande, un seul port).
  if (existsSync(join(config.webDist, 'index.html'))) {
    app.use('/assets/*', async (c, next) => {
      await next();
      // Les fichiers produits par Vite portent une empreinte dans leur nom : ils ne changent jamais.
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    });
    app.use('/sw.js', async (c, next) => {
      await next();
      // Le service worker, lui, doit être relu à chaque visite : sans cela un navigateur peut
      // garder l'ancienne version des mois et servir une application périmée.
      c.header('Cache-Control', 'no-cache');
    });
    // `npm start` lance le serveur depuis server/ : la racine des fichiers statiques doit donc être calculée
    // par rapport au dossier courant, pas écrite en dur (sinon les .js sont servis comme du HTML : page noire).
    const staticRoot = relative(process.cwd(), config.webDist).split(sep).join('/') || '.';
    app.use('*', serveStatic({ root: staticRoot }));
    // Routes du front (React Router) : index.html est relu à chaque requête, un nouveau build est donc pris en compte sans redémarrage.
    app.get('*', (c) => c.html(readFileSync(join(config.webDist, 'index.html'), 'utf8')));
  }
  return app;
}
