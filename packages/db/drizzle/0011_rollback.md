# Rollback de la migracion 0011_consumo_claude

Drizzle no genera migraciones inversas, asi que deshacer `0011_consumo_claude.sql` es manual.

Esta migracion solo crea el tipo `finalidad_consumo`, la tabla `consumo_claude` y su indice `consumo_claude_creado_en_idx`. No modifica ni borra otras tablas ni columnas.

El rollback pierde el registro agregado de consumo de Claude (tokens y coste por llamada). No afecta a ofertas, puntuaciones ni al resto de datos.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` quita el registro de la migracion (`created_at` = `1797881290671`, campo `when` de la entrada 0011 en `drizzle/meta/_journal.json`).

```sql
BEGIN;
DROP TABLE "consumo_claude";
DROP TYPE "public"."finalidad_consumo";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797881290671;
COMMIT;
```

Tras el rollback, el codigo que escribe o lee `consumo_claude` (`queries/consumo.ts`) deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
