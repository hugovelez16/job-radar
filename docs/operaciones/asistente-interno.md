# Servidor interno del asistente (ADR-0006)

Guia operativa del servidor interno del worker y de las herramientas de lectura del asistente. El diseno y el modelo de amenazas estan en `docs/decisiones/ADR-0006-agente-asistente.md`; este documento recoge lo que hay que saber para activarlo y comprobarlo.

Alcance de esta version: servidor interno, ejecucion aislada de `claude -p`, cinco herramientas de lectura y las dos herramientas de propuesta, `proponer_cambio_estado` (issue 145) y `proponer_recalculo` (issue 146), ambas con confirmacion en la web.

## Activacion

El asistente esta apagado por defecto. Para activarlo:

1. Genera un secreto de al menos 32 bytes (`openssl rand -hex 32`) y guardalo en los secretos de Komodo como `ASISTENTE_SECRETO_INTERNO`, el mismo valor en `web` y `worker`. No se imprime ni se guarda en el repositorio.
2. Pon `ASISTENTE_ACTIVO=1` en el worker (y en la web).
3. Reinicia el worker y comprueba en el registro `[INFO] Asistente activo en el puerto <n>`.

Sin secreto valido, sin `CLAUDE_CODE_OAUTH_TOKEN` o con una variable numerica no valida, el worker sigue funcionando y el asistente no se activa; el arranque lo dice con `[ERROR]`. Un valor por encima del limite codificado se recorta con `[WARNING]`.

## Variables

| Variable | Defecto | Limite codificado |
|---|---|---|
| `ASISTENTE_ACTIVO` | `0` | `1` activa |
| `ASISTENTE_SECRETO_INTERNO` | vacio | al menos 32 bytes (secreto) |
| `ASISTENTE_PUERTO` | `8081` | 1 a 65535 |
| `ASISTENTE_MAX_MENSAJES_SESION` | `15` | 30 |
| `ASISTENTE_MAX_MENSAJES_DIA` (dia UTC) | `20` | 60 |
| `ASISTENTE_RESERVA_PUNTUACION` | `10` | minimo 5 |
| `ASISTENTE_MAX_TURNOS` | `8` | 12 |
| `ASISTENTE_TIMEOUT_MS` | `120000` | 300000 |
| `ASISTENTE_MODELO` | `sonnet` | sin limite |

El puerto no se publica en el host: solo lo alcanzan los servicios de la red de Compose. El worker usa `CLAUDE_EJECUTABLE` y `CLAUDE_CODE_OAUTH_TOKEN` igual que la puntuacion.

## Rutas internas

Todas bajo `/interno/asistente/`, con las cabeceras `X-Asistente-Marca`, `X-Asistente-Nonce` y `X-Asistente-Firma` (HMAC-SHA256 del secreto sobre metodo, ruta con consulta, marca, nonce y SHA-256 del cuerpo). Firma invalida, marca fuera de 60 segundos y nonce repetido responden `401` sin detalle.

| Ruta | Efecto |
|---|---|
| `GET estado` (`?sesion=<uuid>` opcional) | Mensajes restantes de la sesion y del dia |
| `POST mensajes` | Cuerpo `{ sesionId \| null, texto }`. Lanza el agente o responde `429` con `tope_sesion`, `tope_dia`, `tope_global` u `ocupado` sin lanzarlo |
| `GET sesiones/:id` | Mensajes de la sesion y propuestas pendientes (con su `tarjeta`) |
| `POST acciones/:id/confirmar` | Cuerpo `{ sesionId }`. Pasa la propuesta a `confirmada` de forma atomica y aplica el cambio de estado de la fila: `200` ejecutada; `404` inexistente o de otra sesion; `410` caducada; `409` `no_pendiente` u `obsoleta` (el estado de la oferta cambio); `502` fallida. No lanza el modelo |
| `POST acciones/:id/cancelar` | Cuerpo `{ sesionId }`. `200` cancelada; mismos `404`, `410` y `409` |

## Ejecuciones manuales

Mismo servidor, misma firma y mismos `401`. Solo existen con el asistente activo (`ASISTENTE_ACTIVO=1`) y la puntuacion disponible. Ambas rutas son `POST`, no leen el cuerpo y responden en cuanto aceptan o rechazan el trabajo; la ejecucion sigue en segundo plano.

| Ruta | Efecto |
|---|---|
| `POST ejecuciones/pasada-completa` | Ciclo entero (conectores, filtro previo, extraccion y puntuacion). Cuenta contra el tope diario de pasadas (`PASADAS_MAX_DIA`, regla 9); las interrumpidas por un reinicio no cuentan. `202` `lanzada`; `409` `en_curso`; `429` `limite` con `hechas` y `maximo` |
| `POST ejecuciones/puntuar-pendientes` | Retoma con Claude las ofertas con `estado_extraccion = 'pendiente'`. No llama a ningun conector, no cuenta para el cupo de pasadas y respeta `CLAUDE_MAX_LLAMADAS_DIA`. `202`, `409` o `503` `no_disponible` (sin puntuacion) |

Las pasadas programadas y las manuales comparten un candado en memoria: solo hay una ejecucion a la vez (`409` `en_curso` si no). La fila de `puntuar pendientes` en `ejecuciones` lleva una marca (`puntuar-pendientes`) en `errores`, sin migracion: `contarEjecucionesDesde` la excluye del cupo y el listado la muestra con `tipo: puntuacion` y sin esa marca entre los errores. La web ofrece los botones en `/ejecuciones` (con confirmacion) por `POST /api/ejecuciones/lanzar`; el descubrimiento semanal no se lanza a mano. Una pasada completa lanzada a mano en la franja de la manana tambien envia el resumen diario, como la programada.

## Herramientas de propuesta

Ademas de las cinco de lectura, el agente tiene `proponer_cambio_estado` (`oferta_id`, `estado` en `nueva`, `interesa` o `descartada`, `motivo` de hasta 300 caracteres). Solo guarda una fila `propuesta` (caduca a los 15 minutos) y devuelve `{ propuestaId }`; rechaza una oferta inexistente, un estado igual al actual, una propuesta duplicada y mas de 5 pendientes por sesion. Nada cambia hasta que el propietario confirma en la web. La tarjeta que se muestra se compone en el worker desde la fila, no con el motivo del modelo. Cada ejecucion escribe `[INFO] Asistente: accion tipo=... oferta=<id> resultado=...` sin titulo ni motivo. `proponer_recalculo` (`oferta_id`, `motivo` de hasta 300 caracteres) solo guarda una fila `propuesta` de tipo `recalcular_puntuacion`, con las mismas reglas de caducidad y de limite de pendientes, y rechaza ademas una oferta sin puntuacion. Al confirmarla, el worker vuelve a puntuar la oferta con el mismo puntuador y sustituye la puntuacion y el desglose, guardando los valores anteriores en la accion; `creada_en` no cambia y el estado de la oferta no se toca. Con el tope diario agotado la propuesta queda pendiente y la web responde `tope_global`.

El CLI se lanza con `--allowedTools` de exactamente siete herramientas y el arranque comprueba que el servidor MCP anuncia esas siete.

## Contador del tope diario

`CLAUDE_MAX_LLAMADAS_DIA` cuenta las puntuaciones del dia UTC y tambien las llamadas del asistente (filas de `asistente_mensajes` con rol `asistente`, de cualquier resultado). La fila se registra antes de lanzar el CLI, de modo que un bucle de fallos no supera el tope. El asistente deja de responder con `tope_global` cuando quedan `ASISTENTE_RESERVA_PUNTUACION` llamadas o menos. Cada recalculo de puntuacion confirmado desde el asistente cuenta tambien contra el tope diario global, sin reserva: consume una llamada al ejecutarse y, tras un reinicio, se recuenta desde las acciones `recalcular_puntuacion` ejecutadas hoy. La reserva `ASISTENTE_RESERVA_PUNTUACION` no se aplica a los recalculos, que se permiten mientras quede una llamada.

## Aislamiento

- `claude -p` corre como hijo sin shell, con `HOME` y directorio de trabajo temporales y vacios (modo 0700, se borran al terminar el mensaje) y entorno en lista blanca: `PATH`, `LANG`, `CLAUDE_CODE_OAUTH_TOKEN`, `DISABLE_AUTOUPDATER`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` y `HOME`. Sin `TELEGRAM_*`, `DATABASE_URL`, `POSTGRES_*`, `JOB_RADAR_*` ni `ASISTENTE_SECRETO_INTERNO`.
- El servidor de herramientas (hijo del CLI, por stdio) recibe solo `ASISTENTE_SOCKET` y `ASISTENTE_TOKEN_TURNO`, no importa nada de la base de datos y reenvia cada llamada al worker por un socket Unix temporal (0600, dentro del directorio 0700 del mensaje) con un token de turno que solo vale para ese mensaje. Valida y ejecuta el worker, con consultas fijas.
- Argumentos fijos del CLI: `--tools ""`, `--mcp-config` con el unico servidor `asistente`, `--strict-mcp-config`, `--allowedTools` con los nombres exactos de las herramientas (sin comodin), `--disallowedTools` con las herramientas propias del CLI, `--no-session-persistence`, `--max-turns`, `--model`, `--output-format json` y `--system-prompt`. Nunca `--dangerously-skip-permissions` ni `--bare`.
- Al arrancar el worker lanza el servidor de herramientas de verdad, le pide `tools/list` y comprueba que el conjunto es exactamente la lista cerrada. Si no coincide, el asistente no se activa.

## Version del CLI con la que se probo

`claude` 2.1.353 (Claude Code). Es la constante `VERSION_CLI_PROBADA` de `apps/worker/src/asistente/tipos.ts`. Si la version instalada es otra, el arranque registra `[WARNING]` y el asistente se activa igualmente: tras actualizar el CLI de la imagen hay que repetir la comprobacion de abajo y actualizar la constante y este apartado.

La imagen del worker fija hoy `@anthropic-ai/claude-code@2.1.351` (`apps/worker/Dockerfile`): mientras no se suba a 2.1.353 o se repita la comprobacion con ella, el arranque del asistente registra ese `[WARNING]`.

Comprobacion de las opciones fijas contra esa version:

- Aparecen en `claude --help`: `--tools`, `--mcp-config`, `--strict-mcp-config`, `--allowedTools`, `--disallowedTools`, `--no-session-persistence`, `--model`, `--output-format` y `--system-prompt`.
- `--max-turns` no aparece en la ayuda de esa version; la puntuacion ya lo usa en produccion (`apps/worker/src/scoring/claude.ts`).

Pendiente antes de activarlo en produccion: una prueba de humo con el CLI real y el token de suscripcion (un mensaje que llame a `contar_ofertas`). No se hizo al implementar porque el entorno de desarrollo no tiene `CLAUDE_CODE_OAUTH_TOKEN`; los tests usan un CLI falso que conecta de verdad con el servidor MCP y el socket. Si el CLI rechazase alguna opcion fija o no cargase el servidor MCP, el mensaje falla con `502` y el registro del worker lo indica; el asistente no escribe nada en la base de datos en ningun caso.

## Retencion

Al arrancar y una vez al dia el worker borra los mensajes del asistente de mas de 30 dias. Las acciones no se borran.
