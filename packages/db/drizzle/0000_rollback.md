# Rollback de la migracion 0000_esquema_inicial

Drizzle no genera migraciones inversas, asi que deshacer `0000_esquema_inicial.sql` es manual. Hay dos caminos.

## Opcion A: base de desarrollo

Si la base de desarrollo no tiene datos que conservar, recrear el volumen y volver a migrar. Borra todos los datos de la base de desarrollo, por lo que hay que confirmarlo antes:

```bash
docker compose -f docker-compose.dev.yml down -v
docker compose -f docker-compose.dev.yml up -d
cd packages/db && npm run db:migrate
```

`db:migrate` necesita `DATABASE_URL` en el entorno (no se guarda en el repo).

## Opcion B: deshacer en SQL

El bloque deshace la migracion en orden inverso de dependencias (las tablas que referencian a otras primero), elimina los tres enums y borra la fila de la migracion en `drizzle.__drizzle_migrations`. El valor de `created_at` es el campo `when` de `drizzle/meta/_journal.json` (1797526632165 para la 0000).

```sql
DROP TABLE "ejecuciones";
DROP TABLE "puntuaciones";
DROP TABLE "estados_oferta";
DROP TABLE "ofertas";
DROP TABLE "empresas";
DROP TYPE "resultado_ejecucion";
DROP TYPE "estado_oferta";
DROP TYPE "estado_empresa";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797526632165;
```

Si la fila borrada era la unica de `drizzle.__drizzle_migrations`, tambien se puede eliminar el esquema entero con `DROP SCHEMA "drizzle" CASCADE;`.

Tras el rollback, volver a aplicar con `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida) recrea el esquema desde cero.
