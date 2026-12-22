// Pages Function : tout /api/* est relayé vers le Durable Object du Worker « reviselibre-api » (base, comptes, PDF).
// Le reste du site (front compilé) est servi par Pages directement.
interface Env {
  APP: DurableObjectNamespace;
}

export const onRequest: PagesFunction<Env> = ({ request, env }) => env.APP.get(env.APP.idFromName('main')).fetch(request);
