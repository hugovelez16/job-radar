# Rollback de la migracion 0013_version_borrador

Drizzle no genera migraciones inversas, asi que deshacer `0013_version_borrador.sql` es manual.

Esta migracion solo anade la columna `version` (integer, NOT NULL, default 1) a `borradores_candidatura`. No modifica ni borra filas de otras tablas ni columnas existentes.

El rollback pierde el contador de version de cada borrador. Los borradores, sus cuerpos y sus estados no cambian. Sin la columna, los botones "Enviar" emitidos con version dejan de tener efecto: el codigo que consume la version (`queries/borradores.ts` y el gestor de candidaturas del worker) deja de funcionar.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` quita el registro de la migracion (`created_at` = `1797948587670`, campo `when` de la entrada 0013 en `drizzle/meta/_journal.json`).

```sql
BEGIN;
ALTER TABLE "borradores_candidatura" DROP COLUMN "version";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797948587670;
COMMIT;
```

Tras el rollback, revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).

## Al reaplicar

Al volver a migrar, la columna `version` empieza de nuevo en 1 en todos los borradores. Los botones "Enviar" que siguen visibles en Telegram de antes del rollback llevan versiones antiguas, y algunas pueden coincidir con la version nueva y volver a valer. Para invalidarlos, ejecutar tras reaplicar:

```sql
UPDATE "borradores_candidatura" SET "version" = 1000;
```
