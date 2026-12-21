# Migraciones de la base de datos en produccion

Las migraciones de Drizzle (`packages/db/drizzle/`) se aplican solas en cada despliegue del stack `job-radar` de Komodo, antes de que arranquen `web` y `worker`. No se usa `drizzle-kit` (es dependencia de desarrollo y no esta en las imagenes): el migrador es `packages/db/src/migrar.ts`, que llama a `migrate()` de `drizzle-orm`.

## Orden de despliegue

Definido en `deploy/docker-compose.prod.yml`:

1. `postgres` arranca y pasa su healthcheck (`pg_isready`).
2. `migrate`, servicio de un solo uso con la imagen del worker, ejecuta `node packages/db/dist/migrar-cli.js` y termina.
3. `web` y `worker` arrancan solo si `migrate` termino con codigo 0 (`condition: service_completed_successfully`).

Se eligio un servicio separado en lugar de llamar a `migrate()` al arrancar cada aplicacion porque:

- Hay un unico ejecutor: `web` y `worker` no compiten por aplicar la misma migracion.
- Si una migracion falla, no arranca ninguno de los dos y no entran en un bucle de reinicios (`restart: "no"` en `migrate`).
- La imagen del worker ya trae `drizzle-orm`, `pg` y el compilado de `packages/db`; solo hay que copiar `packages/db/drizzle` (lo hace `apps/worker/Dockerfile`). La imagen de la web no cambia.

Ademas, el migrador toma un bloqueo consultivo de PostgreSQL (`pg_try_advisory_lock`), asi que dos ejecuciones simultaneas tampoco repiten una migracion. La espera por el bloqueo es acotada: reintenta cada segundo durante 60 segundos como maximo y, si no lo obtiene, termina con `[ERROR] no se pudo obtener el bloqueo de migraciones ...` y codigo 1 (hay otra ejecucion del migrador activa o una sesion colgada que lo retiene; `SELECT pid, state FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE l.locktype = 'advisory';` la localiza).

El servicio `migrate` corre sin capacidades de Linux (`cap_drop: [ALL]`) y con `no-new-privileges`: abre una conexion TCP a `postgres` y, solo si falla una migracion, una peticion HTTPS a `api.telegram.org` para avisar; la imagen ya usa el usuario `node`.

## Aviso por Telegram de una migracion fallida

Como `worker` depende de que `migrate` termine bien, un fallo de migracion impide que el worker arranque y avise. Por eso `migrate` avisa por si mismo (`packages/db/src/avisar-migracion.ts`, llamado desde `ejecutarCli` tras escribir el `[ERROR]`):

- Envia un unico mensaje de texto fijo: `[ERROR] Fallo en las migraciones de la base de datos` y una linea que remite a los logs de `migrate`. No incluye el detalle del error, SQL, la URL de la base ni ningun secreto; el detalle solo esta en los logs.
- Solo avisa cuando falla la aplicacion de migraciones, no en `--registrar-hasta`, ni con `DATABASE_URL` ausente ni con argumentos invalidos.
- Nunca cambia el resultado: si Telegram falla o tarda mas de 10 s, escribe un `[WARNING]` generico (sin el mensaje del error, que puede llevar el token en la URL) y el proceso termina igualmente con codigo 1.
- Sin `TELEGRAM_BOT_TOKEN` o `TELEGRAM_CHAT_ID` no avisa y el comportamiento es el de siempre.
- Ademas del aviso, registra una incidencia `worker.migracion` (ADR-0007) con el codigo de error de PostgreSQL si lo hay, sin texto del error ni secretos; la web la sirve al agente cuando vuelve a arrancar.

Decision sobre la credencial (CLAUDE.md regla 8): `migrate` recibe `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` por variables de entorno, las mismas que ya tiene `worker`, tomadas de los secretos de Komodo del stack; no se usa fichero ni secreto aparte. Se acepta ampliar los secretos de este servicio porque es de un solo uso, no escucha en ningun puerto, no ejecuta codigo de ofertas ni de modelos, solo envia un texto fijo y el token solo permite escribir a ese chat. Mitigaciones: el token nunca se escribe en logs ni en el mensaje, y `cap_drop: [ALL]` y `no-new-privileges` siguen activos. La alternativa de que otro servicio observe `migrate` (por ejemplo un contenedor extra con el token) anade una pieza permanente y mas superficie.

## Que hace el migrador

- Lee `packages/db/drizzle/meta/_journal.json` y aplica en orden las migraciones posteriores a la ultima registrada en `drizzle.__drizzle_migrations`. Sobre una base vacia aplica `0000_esquema_inicial` y despues `0001_envios` (y las que se anadan).
- Es idempotente: si no hay nada pendiente escribe `[INFO] no hay migraciones pendientes` y termina con 0.
- Todas las migraciones pendientes se aplican en una sola transaccion. Si una sentencia falla, se deshace todo, el proceso escribe `[ERROR] fallo al aplicar las migraciones: <mensaje de PostgreSQL> (codigo <SQLSTATE>)` y termina con codigo 1.
- Nunca escribe la URL de conexion ni la contrasena: si aparecen en un mensaje de error se sustituyen por `***`.
- Si la base tiene tablas en `public` pero el registro de Drizzle esta vacio, no aplica nada y termina con `[ERROR]` (ver la seccion siguiente).

Consultar la salida del ultimo despliegue (en el host, con el mismo proyecto y entorno que usa Komodo para el stack):

```bash
docker compose -f deploy/docker-compose.prod.yml logs migrate
```

## Base con el esquema aplicado a mano (sin registro de Drizzle)

Si el propietario aplico `0000_esquema_inicial.sql` con `psql` antes del primer despliegue, la base tiene las tablas pero `drizzle.__drizzle_migrations` no existe o esta vacia. Sin proteccion, Drizzle intentaria aplicar `0000` otra vez y fallaria con `type "estado_empresa" already exists`.

### Como se detecta

El migrador lo comprueba antes de aplicar nada y termina con un error como:

```text
[ERROR] la base ya tiene tablas en el esquema public (ejecuciones, empresas, ...) pero drizzle.__drizzle_migrations no tiene ninguna migracion registrada; probablemente el esquema se aplico a mano con psql. ...
```

`web` y `worker` no arrancan y la base no se modifica.

### Como alinearla

1. Comprobar que migraciones estan realmente aplicadas. `0000_esquema_inicial` crea `empresas`, `ofertas`, `puntuaciones`, `estados_oferta` y `ejecuciones`; `0001_envios` crea `envios`. Con `psql` sobre la base de produccion: `\dt public.*`.
2. Registrar como aplicadas, sin ejecutarlas, las migraciones hasta la ultima que ya este en la base. Lo normal es solo `0000`:

   ```bash
   docker compose -f deploy/docker-compose.prod.yml run --rm migrate \
     node packages/db/dist/migrar-cli.js --registrar-hasta 0000_esquema_inicial
   ```

   Si tambien se aplico `0001` a mano, usar `--registrar-hasta 0001_envios`. La orden es idempotente (no duplica filas) y se niega a registrar nada si la base no tiene tablas.
3. Volver a desplegar el stack en Komodo. `migrate` aplicara solo las migraciones posteriores (por ejemplo `0001_envios`) y despues arrancaran `web` y `worker`.

Alternativa sin el contenedor, en SQL: cada fila del registro es el SHA-256 del fichero `.sql` y el campo `when` de esa migracion en `_journal.json` (1797526632165 para la `0000`). El hash se obtiene con `sha256sum packages/db/drizzle/0000_esquema_inicial.sql` desde el commit desplegado.

```sql
CREATE SCHEMA IF NOT EXISTS "drizzle";
CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
  id SERIAL PRIMARY KEY,
  hash text NOT NULL,
  created_at bigint
);
INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at")
VALUES ('<sha256 de 0000_esquema_inicial.sql>', 1797526632165);
```

Comprobar el registro en cualquier momento:

```sql
SELECT id, hash, created_at FROM "drizzle"."__drizzle_migrations" ORDER BY created_at;
```

## Recuperacion si falla una migracion

1. Leer el `[ERROR]` de `docker compose ... logs migrate`: incluye el mensaje y el SQLSTATE de PostgreSQL.
2. La transaccion se ha deshecho: la base queda como antes del despliegue y el registro no cambia. `web` y `worker` no arrancan con la imagen nueva.
3. Para recuperar el servicio sin la migracion, volver a desplegar el SHA anterior (`IMAGE_TAG` con el SHA corto previo) o revertir el PR en `main`. La imagen anterior no trae la migracion fallida y `migrate` terminara con `no hay migraciones pendientes`.
4. Corregir la causa en un PR nuevo. Si el fallo es por datos (por ejemplo una restriccion `UNIQUE` o `NOT NULL` que los datos existentes incumplen), arreglar los datos o la migracion antes de reintentar. Nunca editar una migracion que ya este aplicada en produccion: se anade otra.
5. Para deshacer una migracion que si se aplico, seguir su nota `packages/db/drizzle/NNNN_rollback.md` (no hay rollback automatico).

## Uso local

Con `DATABASE_URL` definida en el entorno (no se guarda en el repo):

```bash
npm run build -w @job-radar/db
npm run db:migrar -w @job-radar/db
npm run db:migrar -w @job-radar/db -- --registrar-hasta 0000_esquema_inicial
```

Los tests de integracion (`packages/db/tests/migrar.test.ts`) se ejecutan con `TEST_DATABASE_URL` apuntando a una base de prueba, nunca a la de desarrollo ni a la de produccion.
