# Rollback de la migracion 0008_rechazar_experiencia_nivel

Drizzle no genera migraciones inversas, asi que deshacer `0008_rechazar_experiencia_nivel.sql` es manual.

Esta migracion solo anade a `ofertas` la columna `nivel_puesto` (text, nullable) y el CHECK `ofertas_nivel_puesto_valido`. No modifica ni borra columnas existentes. Es compatible con las filas existentes: quedan con `nivel_puesto` = null, y el CHECK pasa con valores null.

El rollback pierde los niveles de puesto extraidos por el agente de extraccion (`junior`, `medio`, `senior`, `direccion_tecnica`, `desconocido`). El resto del esquema y de los datos de extraccion no se ven afectados. El CHECK desaparece con la columna, por eso no hace falta quitarlo aparte.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` quita el registro de la migracion (`created_at` = `1797788682523`, campo `when` de la entrada 0008 en `drizzle/meta/_journal.json`).

```sql
BEGIN;
ALTER TABLE "ofertas" DROP COLUMN "nivel_puesto";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797788682523;
COMMIT;
```

Tras el rollback, el codigo que escribe y lee `nivel_puesto` (`queries/extraccion.ts`, `queries/limpieza.ts` y el agente de extraccion) deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
