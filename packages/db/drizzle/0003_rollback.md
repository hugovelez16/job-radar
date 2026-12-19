# Rollback de la migracion 0003_rechazada_por_agente

Drizzle no genera migraciones inversas, y PostgreSQL no permite quitar un valor de un enum con `ALTER TYPE`. Deshacer `0003_rechazada_por_agente.sql` es manual y tiene tres pasos.

Esta migracion solo anade el valor `rechazada_por_agente` al tipo `estado_oferta`. Es compatible con filas existentes: ninguna fila cambia al aplicarla. El rollback pierde la distincion de las ofertas rechazadas por el agente: pasan a `nueva`, que es el estado que tenian antes del filtro del agente.

## Deshacer en SQL

Ejecutar en una transaccion, en este orden:

```sql
-- (a) Mover las filas al estado que el tipo antiguo conserva.
UPDATE estados_oferta SET estado = 'nueva' WHERE estado = 'rechazada_por_agente';

-- (b) Recrear el tipo sin el valor y reasignar la columna.
ALTER TYPE estado_oferta RENAME TO estado_oferta_old;
CREATE TYPE estado_oferta AS ENUM ('nueva', 'interesa', 'aplicada', 'entrevista', 'descartada');
ALTER TABLE estados_oferta ALTER COLUMN estado DROP DEFAULT;
ALTER TABLE estados_oferta ALTER COLUMN estado TYPE estado_oferta USING estado::text::estado_oferta;
ALTER TABLE estados_oferta ALTER COLUMN estado SET DEFAULT 'nueva';
DROP TYPE estado_oferta_old;

-- (c) Quitar el registro de la migracion (created_at = campo `when` de la entrada 0003 en drizzle/meta/_journal.json).
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797688341128;
```

Tras el rollback, el codigo que escribe `rechazada_por_agente` deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
