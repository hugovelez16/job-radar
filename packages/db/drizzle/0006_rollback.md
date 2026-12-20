# Rollback de la migracion 0006_extraccion_estructurada

Drizzle no genera migraciones inversas, asi que deshacer `0006_extraccion_estructurada.sql` es manual.

Esta migracion solo anade a `ofertas` el enum `estado_extraccion_oferta`, 19 columnas nuevas, 9 CHECK, 4 indices y el contador `extraccion_intentos` (integer, not null, default 0). No modifica ni borra columnas existentes. Es compatible con las filas existentes: quedan con `estado_extraccion` = null, `extraccion_intentos` = 0 y el resto de columnas nuevas a null, y los CHECK pasan con valores null.

El rollback pierde todos los datos extraidos por el agente de extraccion (zona, ubicacion normalizada, modalidad, sueldos, experiencia, contrato, idiomas, requisitos, evidencias, metadatos de extraccion y contadores de intentos). El texto original de la oferta (`titulo`, `texto`, `ubicacion`, `sueldo`, `url`) y el resto del esquema no se ven afectados. Los CHECK y los indices de estas columnas desaparecen con ellas, por eso no hace falta quitarlos aparte.

## Deshacer en SQL

Ejecutar en una transaccion. El `DELETE` quita el registro de la migracion (`created_at` = `1797769336569`, campo `when` de la entrada 0006 en `drizzle/meta/_journal.json`). El orden importa: primero los indices y las columnas (el enum esta en uso por `estado_extraccion` hasta que se borra la columna), despues el tipo.

```sql
BEGIN;
DROP INDEX "ofertas_estado_extraccion_idx";
DROP INDEX "ofertas_zona_ubicacion_idx";
DROP INDEX "ofertas_modalidad_idx";
DROP INDEX "ofertas_sueldo_max_idx";
ALTER TABLE "ofertas" DROP COLUMN "estado_extraccion";
ALTER TABLE "ofertas" DROP COLUMN "extraida_en";
ALTER TABLE "ofertas" DROP COLUMN "modelo_extraccion";
ALTER TABLE "ofertas" DROP COLUMN "version_extraccion";
ALTER TABLE "ofertas" DROP COLUMN "extraccion_intentos";
ALTER TABLE "ofertas" DROP COLUMN "zona_ubicacion";
ALTER TABLE "ofertas" DROP COLUMN "ubicacion_normalizada";
ALTER TABLE "ofertas" DROP COLUMN "modalidad";
ALTER TABLE "ofertas" DROP COLUMN "sueldo_min";
ALTER TABLE "ofertas" DROP COLUMN "sueldo_max";
ALTER TABLE "ofertas" DROP COLUMN "sueldo_moneda";
ALTER TABLE "ofertas" DROP COLUMN "sueldo_periodo";
ALTER TABLE "ofertas" DROP COLUMN "experiencia_anos_min";
ALTER TABLE "ofertas" DROP COLUMN "experiencia_anos_max";
ALTER TABLE "ofertas" DROP COLUMN "contrato";
ALTER TABLE "ofertas" DROP COLUMN "idiomas_exigidos";
ALTER TABLE "ofertas" DROP COLUMN "requisitos_obligatorios";
ALTER TABLE "ofertas" DROP COLUMN "requisitos_deseables";
ALTER TABLE "ofertas" DROP COLUMN "evidencias_extraccion";
DROP TYPE "estado_extraccion_oferta";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1797769336569;
COMMIT;
```

Tras el rollback, el codigo que escribe y lee estas columnas (`queries/extraccion.ts` y el agente de extraccion) deja de funcionar: revertir tambien el commit de la aplicacion antes de volver a migrar. Para reaplicar, ejecutar `cd packages/db && npm run db:migrate` (con `DATABASE_URL` definida en el entorno).
