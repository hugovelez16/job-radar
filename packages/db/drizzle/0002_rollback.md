# Rollback de la migracion 0002_desglose_puntuacion

Drizzle no genera migraciones inversas, asi que deshacer `0002_desglose_puntuacion.sql` es manual.

Esta migracion solo anade la columna `desglose` (jsonb, nullable, sin default) a `puntuaciones`. Es compatible con las filas existentes: quedan con `desglose` = null y la puntuacion y el motivo no cambian. El rollback solo pierde los desgloses guardados desde esta migracion; las puntuaciones, motivos y el resto del esquema no se ven afectados.

## Deshacer en SQL

El bloque elimina la columna `desglose` y la fila correspondiente en `drizzle.__drizzle_migrations` (`created_at` = `1797683511111`, campo `when` de `drizzle/meta/_journal.json`).

```sql
ALTER TABLE "puntuaciones" DROP COLUMN "desglose";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797683511111;
```

Tras el rollback, volver a aplicar con `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
