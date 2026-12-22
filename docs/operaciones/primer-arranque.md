# Primer arranque del worker y pasada a demanda

Un despliegue nuevo empieza a recoger ofertas sin pasos manuales. Este documento explica que hace el worker al arrancar, como lanzar una pasada sin esperar la hora programada y como respeta el tope diario de pasadas (regla 9 de `CLAUDE.md`).

## Que pasa al arrancar

Orden, despues de que el servicio `migrate` haya aplicado las migraciones (ver `migraciones.md`):

1. **Siembra de empresas.** El worker lee `empresas_semilla` de `config/perfil.yaml` (o de `JOB_RADAR_PERFIL`) y crea en la tabla `empresas` las que no existan.
2. **Planificador.** Programa las pasadas de `JOB_RADAR_HORAS` (por defecto 08:00 y 20:00, `Europe/Madrid`).
3. **Pasada de primer arranque.** Si la tabla `ejecuciones` esta vacia (base recien creada), lanza una pasada en ese momento y, con el bot activo, manda el resumen de Telegram. En los reinicios siguientes (cada despliegue reinicia el worker) ya hay ejecuciones y no se lanza ninguna pasada extra.

Un fallo en la siembra se registra con `[ERROR]` o `[WARNING]` y no impide que el worker arranque.

## Siembra de empresas semilla

Cada entrada de `empresas_semilla` es un nombre o un objeto con el ATS ya conocido:

```yaml
empresas_semilla:
  - Kyndryl
  - nombre: Airbus
    ats: workday
    ats_slug: ag.wd3/Airbus
    url_empleo: https://ag.wd3.myworkdayjobs.com/en-US/Airbus
```

`ats` y `ats_slug` van juntos; una entrada con solo uno de los dos se ignora con un `[WARNING]`. El formato de `ats_slug` es el del detector de ATS (por ejemplo `<tenant>.wd<N>/<sitio>` en Workday).

Estado con el que entra cada semilla. Las semillas las puso el propietario en su perfil, asi que una semilla con ATS conocido no necesita otra aprobacion:

| Caso | Estado | Aviso |
|---|---|---|
| `ats` y `ats_slug` en el perfil, con conector (Greenhouse, Lever, Ashby, Workday) | `aprobada`: entra en la siguiente pasada | No |
| `ats` en el perfil sin conector (por ejemplo Workable) | `candidata` con ese ATS | `[WARNING]` sin conector |
| Sin ATS en el perfil, y el sondeo lo encuentra | `candidata` con el ATS detectado; con el bot activo se manda a Telegram con los botones `Aprobar` y `Descartar` | No |
| Sin ATS en el perfil, y el sondeo no lo encuentra | `candidata` sin ATS | `[WARNING]` ATS no detectado |

El sondeo es el mismo del descubrimiento semanal (ADR-0003): como mucho dos slugs derivados del nombre contra las APIs publicas de Greenhouse, Lever y Ashby, con un segundo entre peticiones y `User-Agent` identificable. Un ATS detectado asi es una suposicion por el nombre, por eso queda como `candidata` hasta que el propietario lo confirme.

La siembra es idempotente: una semilla cuyo nombre (normalizado: sin mayusculas, tildes, puntuacion ni sufijos legales) ya existe en `empresas`, en cualquier estado, no se vuelve a crear ni a sondear, asi que un reinicio no duplica empresas. La unica modificacion que hace sobre una fila existente es completar el ATS vacio:

| Fila existente | Semilla del perfil | Resultado |
|---|---|---|
| `ats` y `ats_slug` nulos | `ats` y `ats_slug` | Se rellenan `ats`, `ats_slug` y `url_empleo` |
| Lo anterior, ATS con conector y estado `candidata` | idem | Ademas pasa a `aprobada` |
| Lo anterior, estado `descartada` o `aprobada` | idem | El estado no cambia |
| `ats` o `ats_slug` ya presentes | cualquiera | No se toca nada: nunca se sobrescribe |
| Cualquiera | `ats` + `ats_slug` ya usados por otra empresa (restriccion unica) | `[WARNING]` y no se modifica; el arranque sigue |

El `[INFO]` final de la siembra indica cuantas filas se han completado (`N completadas`). Cambiar un ATS ya presente (por ejemplo, corregir un `ats_slug` erroneo) sigue exigiendo editar la fila en la tabla `empresas`; el perfil no lo sobrescribe.

## Pasada a demanda

Lanza una pasada completa (recorrido de empresas aprobadas, puntuacion y resumen de Telegram) sin esperar la hora programada:

```bash
# En desarrollo, desde la raiz del repositorio (tras npm run build)
npm run pasada -w @job-radar/worker

# En produccion, dentro del contenedor del worker (terminal de Komodo o docker compose exec)
node apps/worker/dist/pasada-cli.js
```

Usa las mismas variables que el worker (`DATABASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `TELEGRAM_*`, `WEB_BASE_URL`, `RESUMEN_SIN_OFERTAS`, `JOB_RADAR_PERFIL`). No siembra empresas ni lanza el descubrimiento semanal.

## Tope diario de pasadas

`PASADAS_MAX_DIA` fija cuantas pasadas caben al dia: entero de `1` a `10`, por defecto `2`. Con un valor fuera de rango o no numerico el worker no arranca y escribe un `[ERROR]`. `JOB_RADAR_HORAS` admite como mucho ese numero de horas; sin `JOB_RADAR_HORAS`, con un tope de `1` solo se programa la de las 08:00.

Antes de cada pasada (programada, de primer arranque o a demanda) se cuentan las filas de `ejecuciones` con inicio desde las 00:00 del dia en `Europe/Madrid`. Si ya se alcanzo el tope, no se lanza y se escribe un `[WARNING]` con las pasadas hechas hoy y el maximo. La pasada a demanda termina entonces sin error.

No cuentan para el tope las ejecuciones de puntuar pendientes ni las cerradas como "Pasada interrumpida por un reinicio del worker". Las terminadas (`ok`, `parcial` o `error` por otra causa) si cuentan. La pasada de primer arranque solo se lanza si no hay ninguna ejecucion registrada, interrumpidas incluidas, para que un reinicio en bucle no repita pasadas contra los portales.

Consecuencia: una pasada a demanda o la del primer arranque consume una del tope, y una pasada programada posterior de ese dia puede omitirse.

La comprobacion no es atomica entre procesos: una pasada a demanda lanzada justo a la hora programada podria coincidir con la del worker. No lances la pasada a demanda en el minuto de una hora programada.

## Resumen de Telegram

Tras la pasada de primer arranque y la pasada a demanda se manda el resumen de las ofertas nuevas de esa pasada. Si no hay ofertas nuevas, se aplica `RESUMEN_SIN_OFERTAS`: con `mensaje` llega "Sin ofertas nuevas."; con `ninguno` no se manda nada. Las pasadas programadas siguen mandando el resumen solo en la de la manana.
