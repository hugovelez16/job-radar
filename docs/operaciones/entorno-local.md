# Entorno local de desarrollo con recarga en caliente

Permite levantar toda la aplicacion (`postgres`, migraciones, datos de ejemplo, `web` y `worker`) con un solo comando desde la raiz del repositorio, sin copiar `.env` dentro de `apps/web`.

## 1. Preparar `.env` en la raiz

Copia `.env.example` a `.env` y rellena las tres variables obligatorias de desarrollo:

```bash
cp .env.example .env
```

Valores recomendados para local:

- `POSTGRES_PASSWORD`: contrasena aleatoria, por ejemplo `openssl rand -hex 16`. Actualiza tambien la contrasena dentro de `DATABASE_URL` si ejecutas comandos desde el host.
- `TOTP_SECRET`: secreto en base32 generado con `node scripts/generar-totp.mjs`. Anade el URI o QR a tu app de autenticacion (o genera el codigo al vuelo con el mismo secreto para pruebas).
- `COOKIE_SECRET`: firma de sesion de al menos 32 caracteres, por ejemplo `openssl rand -hex 32`.

Las variables de Telegram, Claude y SMTP son opcionales en local: si estan vacias, el worker arranca con avisos `[WARNING]` sin fallar. Si falta una variable obligatoria, Compose falla antes de arrancar con `[ERROR]` sin imprimir su valor.

## 2. Arrancar todo con un comando

```bash
docker compose -f docker-compose.dev.yml up --build
```

El orden de arranque es automatico:

1. `postgres` (PostgreSQL 16) pasa su healthcheck.
2. `migrate` aplica las migraciones pendientes de `packages/db/drizzle`.
3. `seed` ejecuta `npm run db:seed` e inserta empresas y ofertas ficticias (idempotente).
4. `web` arranca Next.js en modo desarrollo en `http://localhost:3000`.
5. `worker` arranca con `npm run dev -w @job-radar/worker` (`tsx watch`).

Para dejarlo en segundo plano: `docker compose -f docker-compose.dev.yml up -d --build`.

## 3. Recarga en caliente

Todos los montajes llevan el sufijo `:z` (compatible con SELinux y Podman rootless) y `node_modules` se mantiene dentro de la imagen para no mezclarse con el host:

- Editar un fichero en `apps/web/src` actualiza el navegador automaticamente.
- Editar un fichero en `apps/worker/src` o `packages/db/src` reinicia automaticamente el worker sin compilar a mano.

Si anades una dependencia nueva en `package.json`, reconstruye la imagen con `docker compose -f docker-compose.dev.yml up -d --build`.

## 4. Acceso en `http://localhost:3000/login`

1. Abre `http://localhost:3000/login`.
2. Introduce el codigo TOTP de 6 digitos correspondiente a `TOTP_SECRET`.
3. En `NODE_ENV=development` y origen `http://localhost` (o `127.0.0.1`), la cookie de sesion omite el atributo `Secure` para que los navegadores la guarden sin HTTPS. Con `x-forwarded-proto: https`, hosts no locales o en produccion, `Secure` sigue activo siempre.

## 5. Datos de ejemplo (siembra)

`npm run db:seed` (ejecutado automaticamente por el servicio `seed` en desarrollo) inserta empresas y ofertas ficticias (dominios `.example`) que cubren:

- Todos los estados (`nueva`, `interesa`, `aplicada`, `entrevista`, `descartada`, `rechazada_por_agente`).
- Ofertas con puntuacion, una oferta sin puntuar, una sin sueldo y una marcada como `desaparecida`.
- Candidaturas en estado `aplicada` y `entrevista` con fecha `CV enviado: AAAA-MM-DD` para probar el detalle y `GET /api/exportar`.

La siembra es idempotente (respeta cambios manuales previos en `estados_oferta`), rechaza ejecutarse si `NODE_ENV=production` y nunca forma parte de `deploy/docker-compose.prod.yml`.

## 6. Reiniciar la base de datos o ejecutar tests con `TEST_DATABASE_URL`

Para borrar los volumenes locales (`postgres_data` y `web_next`) y empezar desde cero:

```bash
docker compose -f docker-compose.dev.yml down -v
```

Para ejecutar los tests de integracion de `packages/db` sin tocar la base de desarrollo, crea una base aparte dentro del contenedor `postgres` (por ejemplo `radar_test`) y apunta `TEST_DATABASE_URL` a ella.
