# Rollback de la migracion 0009_borradores_candidatura

Drizzle no genera migraciones inversas, asi que deshacer `0009_borradores_candidatura.sql` es manual.

Esta migracion solo crea el tipo `estado_borrador_candidatura` y la tabla `borradores_candidatura` (con su FK a `ofertas`, el UNIQUE sobre `oferta_id` y el CHECK `borradores_candidatura_destinatario_normalizado`). No modifica ni borra tablas ni columnas existentes.

El rollback pierde los borradores de candidatura (asunto, cuerpo y estado de cada uno). No afecta a `envios`: los correos ya enviados y su destinatario quedan registrados alli. El UNIQUE, el CHECK y la FK desaparecen con la tabla, por eso no hace falta quitarlos aparte.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` quita el registro de la migracion (`created_at` = `1797806254615`, campo `when` de la entrada 0009 en `drizzle/meta/_journal.json`).

```sql
BEGIN;
DROP TABLE "borradores_candidatura";
DROP TYPE "public"."estado_borrador_candidatura";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797806254615;
COMMIT;
```

Tras el rollback, el codigo que usa los borradores (`queries/borradores.ts` y el gestor de candidaturas del worker) deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
