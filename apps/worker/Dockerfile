# Imagen del worker. Contexto de build: raiz del repo.
#   docker build -f apps/worker/Dockerfile -t job-radar-worker .

# Etapa de build: dependencias completas y compilacion
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/db/package.json packages/db/package.json
RUN npm ci
COPY . .
RUN npm run build -w @job-radar/db -w @job-radar/worker

# Etapa final: solo dependencias de produccion y artefactos de build
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node apps/web/package.json apps/web/package.json
COPY --chown=node:node apps/worker/package.json apps/worker/package.json
COPY --chown=node:node packages/db/package.json packages/db/package.json
RUN npm ci --omit=dev -w @job-radar/worker -w @job-radar/db && npm cache clean --force && chown -R node:node /app
COPY --from=build --chown=node:node /app/apps/worker/dist apps/worker/dist
COPY --from=build --chown=node:node /app/packages/db/dist packages/db/dist
# SQL y journal de Drizzle para el servicio `migrate` del compose de produccion
# (node packages/db/dist/migrar-cli.js). Ver docs/operaciones/migraciones.md.
COPY --from=build --chown=node:node /app/packages/db/drizzle packages/db/drizzle
COPY --from=build --chown=node:node /app/config config
# El CLI se autentica con CLAUDE_CODE_OAUTH_TOKEN del entorno; no se usa --bare porque ignora ese token.
RUN npm install -g @anthropic-ai/claude-code@2.1.351 && npm cache clean --force
ENV DISABLE_AUTOUPDATER=1
# SHA del commit para las incidencias; al final del build para no invalidar la cache.
ARG BUILD_SHA=""
ENV BUILD_SHA=$BUILD_SHA
USER node
CMD ["node", "apps/worker/dist/index.js"]
