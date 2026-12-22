/* Service worker de ReviseLibre (généré au build depuis web/sw.template.js : ne pas modifier dist/sw.js).
 *
 * - L'application (HTML, code, styles, polices, icônes) est en cache dès l'installation : elle s'ouvre sans réseau.
 * - Les pages : réseau d'abord, l'application en cache sinon.
 * - L'API et les PDF ne passent jamais par le cache de l'application. Une seule exception, hors connexion : les lectures
 *   (matières, chapitres, exercices, examens, PDF) sont servies par le « paquet hors connexion » que l'étudiant a téléchargé
 *   (src/offline.ts) : réseau d'abord, copie du paquet seulement si le réseau manque. Le paquet est rangé par compte et
 *   effacé à la déconnexion.
 */
const VERSION = '__VERSION__';
const CACHE = `revise-${VERSION}`;
const PRECACHE = __PRECACHE__;
/* Cache du paquet hors connexion : son nom ne commence pas par « revise- », donc l'activation ci-dessous ne le supprime pas. */
const PACK = 'offline-pack-v1';
const PACK_API = /^\/api\/(subjects|chapters|exercises|papers|training|fiches|labs|exams|overview|plan|projection|sources)(\/|$)/;
const fromPack = (req) => caches.open(PACK).then((c) => c.match(req.url));
/* Seul le cache de l'application est consulté, et jamais plus de 2,5 s : `caches.match()` sans nom parcourt TOUS les caches du site,
   dont celui du modèle de l'assistante (1,4 Go). Si ce stockage est endommagé (application fermée en pleine écriture), chaque fichier de
   l'application resterait en attente et la page resterait blanche. */
const fromApp = (req) =>
  Promise.race([caches.open(CACHE).then((c) => c.match(req)), new Promise((resolve) => setTimeout(() => resolve(undefined), 2500))]).catch(() => undefined);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('revise-') && k !== CACHE).map((k) => caches.delete(k).catch(() => false))))
      .catch(() => undefined)
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Lectures du contenu : réseau d'abord, copie du paquet hors connexion sinon (réponse en erreur ou réseau absent).
  if (url.origin === self.location.origin && PACK_API.test(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then((res) => (res.status >= 500 ? fromPack(req).then((hit) => hit || res) : res))
        .catch(() => fromPack(req).then((hit) => hit || Response.error()))
    );
    return;
  }
  // L'API et l'accès des IA (serveur MCP, OAuth, métadonnées) passent toujours par le réseau : jamais de réponse mise en cache.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || /^\/(mcp$|oauth\/|\.well-known\/)/.test(url.pathname)) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('/', copy));
          }
          return res;
        })
        .catch(() => fromApp('/').then((hit) => hit || Response.error()))
    );
    return;
  }

  event.respondWith(
    fromApp(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && url.pathname.startsWith('/assets/')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});
