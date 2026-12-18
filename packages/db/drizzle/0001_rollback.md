# Rollback de la migracion 0001_envios

Drizzle no genera migraciones inversas, asi que deshacer `0001_envios.sql` es manual.

## Deshacer en SQL

El bloque elimina la tabla `envios`, los dos enums anadidos por esta migracion y la fila correspondiente en `drizzle.__drizzle_migrations` (`created_at` = `1797620302307`, campo `when` de `drizzle/meta/_journal.json`). No afecta al resto de tablas del esquema inicial.

```sql
DROP TABLE "envios";
DROP TYPE "origen_destinatario";
DROP TYPE "estado_envio";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797620302307;
```

Tras el rollback, volver a aplicar con `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
