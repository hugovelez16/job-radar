# Rollback de la migracion 0005_asistente_registro

Drizzle no genera migraciones inversas, asi que deshacer `0005_asistente_registro.sql` es manual.

Esta migracion solo crea las tablas `asistente_mensajes` y `asistente_acciones`, sus indices y los cuatro enums nuevos (`rol_asistente`, `resultado_mensaje_asistente`, `tipo_accion_asistente`, `estado_accion_asistente`). No modifica tablas previas: `ofertas` solo recibe una clave foranea entrante desde `asistente_acciones`, que desaparece con la tabla. Es compatible con las filas existentes porque no toca ninguna.

El rollback pierde todo el registro del asistente: los mensajes guardados y las propuestas de acciones con su resolucion. El resto del esquema no se ve afectado.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` quita el registro de la migracion (`created_at` = `1797765580139`, campo `when` de la entrada 0005 en `drizzle/meta/_journal.json`). El orden importa: primero las tablas (la de acciones antes que la de mensajes, por la clave foranea), despues los enums.

```sql
BEGIN;
DROP TABLE asistente_acciones;
DROP TABLE asistente_mensajes;
DROP TYPE estado_accion_asistente;
DROP TYPE resultado_mensaje_asistente;
DROP TYPE rol_asistente;
DROP TYPE tipo_accion_asistente;
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797765580139;
COMMIT;
```

Tras el rollback, el codigo que escribe y lee `asistente_mensajes` y `asistente_acciones` deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
