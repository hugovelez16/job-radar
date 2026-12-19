# Rollback de la migracion 0004_resumen_oferta

Drizzle no genera migraciones inversas, asi que deshacer `0004_resumen_oferta.sql` es manual.

Esta migracion solo anade la columna `resumen` (text, nullable, sin default) a `puntuaciones`. Es compatible con las filas existentes: quedan con `resumen` = null y la puntuacion y el motivo no cambian. El rollback pierde los resumenes guardados desde esta migracion; las puntuaciones, motivos, desgloses y el resto del esquema no se ven afectados.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` quita el registro de la migracion (`created_at` = `1797689704331`, campo `when` de la entrada 0004 en `drizzle/meta/_journal.json`).

```sql
BEGIN;
ALTER TABLE puntuaciones DROP COLUMN resumen;
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797689704331;
COMMIT;
```

Tras el rollback, el codigo que escribe y lee `resumen` deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
