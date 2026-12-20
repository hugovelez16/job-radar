# Imagen de la web (Next.js). Contexto de build: raiz del repo.
#   docker build -f apps/web/Dockerfile -t job-radar-web .

# Etapa de build: dependencias completas y compilacion
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/db/package.json packages/db/package.json
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @job-radar/web

# Etapa final: solo dependencias de produccion y artefactos de build
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node apps/web/package.json apps/web/package.json
COPY --chown=node:node apps/worker/package.json apps/worker/package.json
COPY --chown=node:node packages/db/package.json packages/db/package.json
RUN npm ci --omit=dev -w @job-radar/web && npm cache clean --force && chown -R node:node /app
# next.config.ts se carga en runtime y Next necesita `typescript` para
# transpilarlo. Es devDependency, asi que se copia solo ese paquete (misma
# version del lockfile) desde la etapa de build.
COPY --from=build --chown=node:node /app/node_modules/typescript node_modules/typescript
COPY --from=build --chown=node:node /app/apps/web/.next apps/web/.next
# La web depende de @job-radar/db (main apunta a dist): se copia su compilado.
COPY --from=build --chown=node:node /app/packages/db/dist packages/db/dist
COPY --chown=node:node apps/web/next.config.ts apps/web/next.config.ts
# La pagina /novedades lee novedades.json (versiones, generado en CI por
# .github/scripts/generar-novedades.mjs); si falta, cae a CHANGELOG.md.
# El glob hace opcional novedades.json: si no existe, el COPY no falla.
COPY --chown=node:node CHANGELOG.md novedades.jso[n] /app/
# apps/web/public no existe todavia; cuando exista, anadir aqui su COPY.
# Identificadores de build para la pagina /novedades. Van al final para no invalidar la cache de capas.
ARG BUILD_SHA=""
ARG BUILD_FECHA=""
ENV BUILD_SHA=$BUILD_SHA BUILD_FECHA=$BUILD_FECHA
USER node
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["npx", "next", "start", "-p", "3000"]
