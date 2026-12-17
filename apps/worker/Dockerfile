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
USER node
CMD ["node", "apps/worker/dist/index.js"]
