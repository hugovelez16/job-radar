# Rollback de la migracion 0007_incidencias_registro

Drizzle no genera migraciones inversas, asi que deshacer `0007_incidencias_registro.sql` es manual.

Esta migracion solo crea las tablas `incidencias`, `incidencias_eventos` y `ajustes`, sus indices, restricciones y los tres enums nuevos (`estado_incidencia`, `clasificacion_incidencia`, `tipo_evento_incidencia`). No modifica tablas previas, asi que es compatible con las filas existentes.

El rollback pierde todo el registro de incidencias (filas, contadores de intentos y cronologia de eventos) y los ajustes guardados en `ajustes`. El resto del esquema no se ve afectado.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` quita el registro de la migracion (`created_at` = `1797784736350`, campo `when` de la entrada 0007 en `drizzle/meta/_journal.json`). El orden importa: primero las tablas (la de eventos antes que la de incidencias, por la clave foranea), despues los enums.

```sql
BEGIN;
DROP TABLE incidencias_eventos;
DROP TABLE incidencias;
DROP TABLE ajustes;
DROP TYPE tipo_evento_incidencia;
DROP TYPE clasificacion_incidencia;
DROP TYPE estado_incidencia;
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797784736350;
COMMIT;
```

Tras el rollback, el codigo que escribe y lee `incidencias`, `incidencias_eventos` y `ajustes` deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
