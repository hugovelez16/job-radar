# Rollback de la migracion 0012_consumo_redaccion

Drizzle no genera migraciones inversas, asi que deshacer `0012_consumo_redaccion.sql` es manual.

Esta migracion solo anade el valor `redaccion` al tipo `finalidad_consumo`. No modifica ni borra tablas ni columnas.

PostgreSQL no permite quitar un valor de un tipo enum. Por eso el rollback crea un tipo nuevo sin `redaccion`, migra la columna a ese tipo, elimina el tipo viejo y renombra el nuevo. El rollback pierde el registro de consumo de la finalidad `redaccion` (las filas se borran). Las demas finalidades, ofertas, puntuaciones y el resto de datos no cambian.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` final quita el registro de la migracion (`created_at` = `1797886300267`, campo `when` de la entrada 0012 en `drizzle/meta/_journal.json`).

```sql
BEGIN;
DELETE FROM "consumo_claude" WHERE "finalidad" = 'redaccion';
CREATE TYPE "public"."finalidad_consumo_sin_redaccion" AS ENUM('extraccion', 'cribado', 'asistente', 'limpieza');
ALTER TABLE "consumo_claude" ALTER COLUMN "finalidad" TYPE "public"."finalidad_consumo_sin_redaccion" USING "finalidad"::text::"public"."finalidad_consumo_sin_redaccion";
DROP TYPE "public"."finalidad_consumo";
ALTER TYPE "public"."finalidad_consumo_sin_redaccion" RENAME TO "finalidad_consumo";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797886300267;
COMMIT;
```

Tras el rollback, el codigo que registra consumo con finalidad `redaccion` (`applications/redactor.ts`, y la web que muestra el resumen) deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
