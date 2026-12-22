# Image de production : une seule commande, un seul port (4000).
# Le conteneur n’embarque ni base ni PDF : la base vit dans le volume /data,
# les supports sont montés en lecture seule sur /sources.
#
# Non testée sur la machine de développement (Docker absent) : à valider au premier
# déploiement — `docker compose up -d --build`, puis `curl localhost:4000/api/health`.

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY web web
RUN npm run build -w web

FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0 \
    DB_FILE=/data/revise.db \
    CACHE_DIR=/data/cache \
    SOURCES_DIR=/sources
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
# Dépendances d'exécution seulement : le serveur TypeScript est exécuté directement par Node.
RUN npm ci --omit=dev -w server && npm cache clean --force
COPY server server
COPY content content
COPY --from=build /app/web/dist web/dist
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:4000/api/health >/dev/null || exit 1
CMD ["node", "server/src/index.ts"]
