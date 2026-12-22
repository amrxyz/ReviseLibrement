// Pages Function : l'accès des IA (serveur MCP, OAuth, métadonnées) est relayé vers le Durable Object, comme /api/*.
// _routes.json (web/public) limite ces fonctions aux seuls chemins concernés : le reste du site reste du statique pur.
interface Env {
  APP: DurableObjectNamespace;
}

const FORWARDED = /^\/(mcp|oauth\/|\.well-known\/)/;

export const onRequest: PagesFunction<Env> = ({ request, env, next }) => {
  const { pathname } = new URL(request.url);
  if (FORWARDED.test(pathname)) return env.APP.get(env.APP.idFromName('main')).fetch(request);
  return next();
};
