# Rollback de la migracion 0010_motivo_descarte_ofertas

Drizzle no genera migraciones inversas, asi que deshacer `0010_motivo_descarte_ofertas.sql` es manual.

Esta migracion solo anade la columna `motivo_descarte` (text, nullable) a `ofertas`. No modifica ni borra otras tablas ni columnas.

El rollback pierde el motivo de descarte guardado en cada oferta. El estado `descartada` de las ofertas no cambia.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` quita el registro de la migracion (`created_at` = `1797872804556`, campo `when` de la entrada 0010 en `drizzle/meta/_journal.json`).

```sql
BEGIN;
ALTER TABLE "ofertas" DROP COLUMN "motivo_descarte";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797872804556;
COMMIT;
```

Tras el rollback, el codigo que lee o escribe `motivoDescarte` (`queries/pasada.ts`, `queries/detalle-oferta.ts` y el detalle de la web) deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
