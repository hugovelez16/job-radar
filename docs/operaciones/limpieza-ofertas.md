# Limpieza de ofertas guardadas

Comando puntual que aplica las reglas del perfil (`config/perfil.yaml`) a las ofertas que ya estan guardadas con estado `nueva`, para sacar de la lista las que hoy se descartarian. Opcionalmente valora con `claude -p` las que siguen pendientes de extraer.

## Que hace

1. **Fase de reglas (siempre).** Lee las ofertas en estado `nueva` (incluidas las desaparecidas) y les aplica las reglas de descarte, ubicacion y sueldo y, si ya tienen extraccion, el filtro de experiencia y nivel de `experiencia_pedida` en `config/perfil.yaml` (`descartar_desde_anos` sobre `experiencia_anos_min` y `niveles_descartados` sobre `nivel_puesto`; una oferta sin dato no se rechaza). Por cada oferta que se descarta inserta una puntuacion 0 (sin modelo ni desglose) con el motivo `Rechazada por reglas de limpieza: <motivos>` solo si la oferta no tiene ninguna puntuacion, y pasa su estado a `rechazada_por_agente`. Solo cambia ofertas en `nueva`: un estado asignado por el propietario no se toca. Las senales debiles no cuentan como motivo.
2. **Fase de Claude (solo con `--claude`).** Valora con `claude -p` las ofertas `nueva`, no desaparecidas y con extraccion `pendiente`, de la mas reciente a la mas antigua. Reutiliza el mismo flujo de la pasada (filtro previo, extraccion, puntuacion y veredicto), pero sin recorrer empresas ni conectores. No crea filas en `ejecuciones`, asi que no gasta el tope diario de pasadas (`PASADAS_MAX_DIA`). La fase de reglas siempre va antes.

## Simulacion por defecto

Sin `--aplicar` no se escribe nada y no se llama a Claude. El informe indica cuantas ofertas se revisaron, cuantas se rechazarian por motivo (ubicacion, sueldo, titulo, experiencia, otro) y, con `--claude`, cuantas se valorarian.

## Opciones

| Opcion | Efecto |
|---|---|
| `--aplicar` | Escribe los cambios. Sin ella, simulacion. |
| `--claude` | Anade la fase de valoracion con Claude. Con `--aplicar` llama de verdad a `claude -p`. |
| `--max <n>` | Entero mayor que 0. Limita las ofertas a valorar con Claude. Por defecto, lo que quede del tope diario. |

## Como ejecutarlo

```bash
# En desarrollo, desde la raiz del repositorio (tras npm run build)
npm run limpiar-ofertas -w @job-radar/worker                       # simulacion
npm run limpiar-ofertas -w @job-radar/worker -- --aplicar          # solo reglas
npm run limpiar-ofertas -w @job-radar/worker -- --aplicar --claude --max 20

# En produccion, dentro del contenedor del servicio `worker` (terminal de Komodo o docker compose exec)
node apps/worker/dist/limpieza-ofertas.js
node apps/worker/dist/limpieza-ofertas.js --aplicar
node apps/worker/dist/limpieza-ofertas.js --aplicar --claude --max 20
```

Se recomienda lanzar siempre primero la simulacion. Usa las mismas variables que el worker (`DATABASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `JOB_RADAR_PERFIL`). Sin `DATABASE_URL` termina con `[ERROR]` y codigo 1. Si la puntuacion no esta disponible (sin token o configuracion invalida), la fase de Claude se omite con un `[WARNING]`.

## Consumo del tope diario

La fase de Claude comparte el tope diario de llamadas (`maxLlamadasDia`, dia UTC) con la pasada y el asistente. Sin `--max`, el numero de ofertas a valorar es el tope menos las extracciones y las llamadas del asistente de hoy, con minimo 0; si queda 0 no se llama. Con `--max` no se descuenta lo ya gastado hoy: el tope real lo sigue imponiendo la propia puntuacion, pero esta limpieza gasta el mismo cupo que la pasada del cron. Las ofertas que no entren se quedan pendientes y las recogen las pasadas normales.

## Idempotencia

Repetir el comando es seguro. La fase de reglas solo toca ofertas en `nueva`, asi que una segunda ejecucion rechaza 0 y no duplica puntuaciones. En la fase de Claude, las ofertas ya extraidas dejan de estar `pendiente` y no se repiten.

## Como revertir

- Una oferta: en la web, filtro "Rechazada por el agente" y boton "Pasar a nueva".
- Masivo, solo lo rechazado por la fase de reglas:

```sql
UPDATE estados_oferta
SET estado = 'nueva', actualizado_en = now()
WHERE estado = 'rechazada_por_agente'
  AND oferta_id IN (
    SELECT oferta_id FROM puntuaciones
    WHERE motivo LIKE 'Rechazada por reglas de limpieza:%'
  );
```

Esa consulta no revierte las ofertas que ya tenian una puntuacion con otro motivo ni las rechazadas por la fase de Claude: esas se pasan a `nueva` desde la web, una a una.

Las puntuaciones 0 insertadas se conservan; si se quieren volver a puntuar con Claude hay que borrarlas aparte, y eso se propone al propietario antes de ejecutarlo en produccion. No hay migracion que deshacer.
