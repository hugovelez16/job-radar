# ADR-0006: Agente asistente conversacional con consulta y acciones acotadas

Estado: propuesta (2026-12-19). Pasa a aceptada cuando el propietario fusiona el PR, y con ello aprueba el texto de las reglas 8 y 10 de `CLAUDE.md` propuesto abajo. Hasta que ese texto este en `CLAUDE.md` no se implementa nada de este ADR. Texto de las reglas 8 y 10 aplicado en `CLAUDE.md` por la issue #140 (junto con el de ADR-0007).

## Contexto

La web revisa ofertas con listados, filtros y un detalle con la puntuacion y su desglose (#111). Para responder preguntas como "que ofertas de esta semana encajan mejor y por que" o "por que esta oferta saca 62" hay que abrir varias pantallas y leer el baremo. El propietario quiere un asistente conversacional dentro de la web que consulte la base de datos "en tiempo real", explique la puntuacion de una oferta y pueda ejecutar dos acciones acotadas sobre ofertas.

Es un cuarto agente. La regla 10 de `CLAUDE.md` enumera hoy tres (puntuacion, cartas y explorador) y ninguno toca la base de datos: el que puntua y el redactor no tienen herramientas, y el explorador solo devuelve una lista de acciones que el worker valida (ADR-0005). El asistente necesita leer la base de datos durante la conversacion y proponer escrituras, asi que hace falta un ADR y el texto de regla que lo autorice antes de implementar, como en ADR-0004 y ADR-0005.

Este ADR no cambia codigo. Convierte las decisiones del propietario en controles concretos y comprobables, y propone el texto de las reglas.

## Decisiones del propietario

1. **Acciones.** Lee ofertas, puntuaciones y su desglose, y explica la puntuacion. Solo dos escrituras: recalcular la puntuacion de una oferta y cambiar su estado. No borra ni edita el texto de ofertas, ni toca empresas ni el perfil.
2. **Confirmacion.** El modelo propone la accion y el servidor la ejecuta solo tras un boton de confirmar en la web. El modelo nunca escribe directamente en la base de datos.
3. **Ejecucion.** En el worker con `claude -p`, reutilizando el token que ya vive solo ahi; la web llama a un endpoint interno del worker. Las herramientas son funciones fijas y tipadas de una API interna, sin SQL libre.
4. **Datos que ve el modelo.** Solo ofertas, puntuaciones (con desglose) y el perfil de busqueda de `config/perfil.yaml`. Ni CV, ni correo, ni secretos, ni historial de envios, ni empresas.

Interpretaciones que este ADR fija y el propietario puede corregir al fusionar:

- "Ni empresas" significa la tabla `empresas` (estado, ATS, slug, `url_empleo`) y su gestion. El nombre de la empresa de una oferta aparece como un dato mas de la oferta, porque sin el no se puede hablar de ella, pero ninguna herramienta lee ni lista `empresas`.
- "Perfil de busqueda" son las secciones de `config/perfil.yaml` necesarias para explicar la puntuacion: `ubicacion`, `contrato`, `sueldo`, `prioridad_principal`, `puestos`, `ambitos_que_suben_puntuacion`, `ambitos_neutros`, `descartes`, `experiencia_pedida`, `tipos_de_empresa` y `baremo`. Quedan fuera `candidato`, `candidaturas`, `avisos` y `empresas_semilla`.
- Estados que el asistente puede proponer: `nueva`, `interesa` y `descartada`. `aplicada` y `entrevista` los marca el propietario, porque alimentan la exportacion de candidaturas y reflejan algo que ocurrio fuera del sistema; `rechazada_por_agente` es del puntuador.

## Decision

### 1. Arquitectura

```
navegador  --(sesion + TOTP)-->  web (Next.js)  --(HMAC, red interna)-->  worker
                                                                            |
                                          claude -p (proceso hijo, sin secretos)
                                                                            |
                                          servidor de herramientas (stdio, hijo del CLI)
                                                    --(socket Unix temporal, token de turno)--> worker
```

- **Interfaz.** Pagina `/asistente` en `apps/web`, detras del mismo acceso que el resto (cookie de sesion y `proxy.ts`). Una conversacion es una lista de mensajes con una caja de texto, el contador de mensajes que quedan y, cuando el asistente propone una accion, una tarjeta con los botones `Confirmar` y `Cancelar`. Hay un historial de acciones. La primera version no hace streaming: la respuesta llega al terminar el mensaje.
- **Rutas de la web** (`/api/asistente/...`): comprueban la sesion y, en las `POST`, el origen (`origen.ts`), igual que `/api/ofertas/[id]` y el login, y reenvian al worker con la firma del punto 5. La web nunca recibe ni envia la salida cruda del modelo a otro sitio que no sea la pantalla del propietario.
- **Endpoint interno del worker.** Servidor `node:http` en `ASISTENTE_PUERTO` (8081 por defecto) dentro de la red de Compose, sin publicar en el host. Rutas, todas bajo `/interno/asistente/`:

  | Ruta | Efecto |
  |---|---|
  | `POST mensajes` | Cuerpo `{ sesionId \| null, texto }`. Aplica los topes, lanza el agente y devuelve `{ sesionId, mensajeId, respuesta, propuestas[], uso }`, o `429` con `{ razon }` |
  | `GET sesiones/:id` | Mensajes de la sesion y propuestas pendientes |
  | `POST acciones/:id/confirmar` | Ejecuta la accion (punto 4) |
  | `POST acciones/:id/cancelar` | Marca la propuesta como cancelada |
  | `GET acciones` | Historial de acciones, paginado |
  | `GET estado` | Mensajes restantes de la sesion y del dia |

- **Una conversacion es una sesion** con identificador `uuid` que genera el worker. Se guarda cada mensaje; el agente se lanza de nuevo en cada mensaje (`--no-session-persistence`) y recibe el historial reciente dentro del prompt. Una sesion sin actividad durante 12 horas (la duracion de la cookie) no se retoma.
- **Una sola llamada concurrente** del asistente: si hay un mensaje en curso, el siguiente espera o devuelve `429` con `ocupado`.

### 2. Herramientas del asistente (lista cerrada)

El agente no tiene ninguna herramienta propia del CLI. Sus herramientas las sirve un pequeno servidor MCP por stdio (`apps/worker/src/asistente/servidor-herramientas.ts`), que el CLI lanza como hijo con `--mcp-config` y `--strict-mcp-config`. Ese servidor no tiene credenciales de base de datos: reenvia cada llamada al worker por un socket Unix en un directorio temporal de permisos `0700` creado para ese mensaje, con un token de turno aleatorio que solo vale para ese mensaje. Quien valida los argumentos y ejecuta la consulta es el worker, con consultas Drizzle fijas en `packages/db/src/queries/`. No hay SQL libre en ningun punto.

El worker valida los argumentos con `zod` antes de ejecutar; un argumento fuera de esquema devuelve un error al modelo y no ejecuta nada. Todos los identificadores son enteros positivos. Todos los textos libres de las ofertas se devuelven dentro de un bloque con delimitador aleatorio (punto 3).

| Herramienta | Argumentos | Devuelve | Escribe |
|---|---|---|---|
| `buscar_ofertas` | `texto?` (hasta 100 caracteres, busca en titulo y empresa), `estado?` (enum de `estado_oferta`), `puntuacion_min?` y `puntuacion_max?` (0 a 100), `modalidad?` (`remoto`, `hibrido`, `presencial`), `desde?` (fecha ISO), `orden` (`puntuacion`, `fecha`), `limite` (1 a 20, defecto 10) | Lista de `{ id, titulo, empresa, ubicacion, modalidad, estado, puntuacion, vistaPrimeraVez }`, donde `vistaPrimeraVez` es `ofertas.primera_vez` y es la fecha por la que filtran `desde` y `orden: fecha`. `modalidad` no es columna: se calcula con `detectarModalidad` (`packages/db/src/modalidad.ts`), como ya hace el listado de la web, y el filtro y el recuento por modalidad se hacen en TypeScript sobre las filas que cumplen el resto de condiciones | No |
| `ver_oferta` | `id` | `{ id, titulo, empresa, ubicacion, modalidad, estado, notas, resumen, descripcion }`, con la descripcion truncada a 6 000 caracteres | No |
| `ver_puntuacion` | `id` | `{ puntuacion, motivo, modelo, creadaEn, desglose }` con las variables, los pesos y las penalizaciones de `DesglosePuntuacion`; sin desglose (filas antiguas) lo dice | No |
| `contar_ofertas` | `agrupar_por` (`estado`, `modalidad`, `rango_puntuacion`), `desde?` | Recuento por grupo | No |
| `ver_perfil` | ninguno | Las secciones del perfil de busqueda que lista este ADR | No |
| `proponer_cambio_estado` | `oferta_id`, `estado` (`nueva`, `interesa`, `descartada`), `motivo` (hasta 300 caracteres) | `{ propuestaId }` | Solo una fila `propuesta` en `asistente_acciones` |
| `proponer_recalculo` | `oferta_id`, `motivo` (hasta 300 caracteres) | `{ propuestaId }` | Solo una fila `propuesta` en `asistente_acciones` |

Limites comunes: cada respuesta de herramienta tiene como maximo 12 000 caracteres; el mensaje del propietario, 2 000; una sesion admite como mucho 5 propuestas pendientes; `proponer_*` rechaza una oferta que no existe, un estado igual al actual y una propuesta duplicada de la misma oferta y tipo. No hay herramienta para listar, leer ni modificar empresas, envios, ejecuciones, el CV, ajustes ni la configuracion. No hay herramienta de red ni de ficheros: el agente solo habla con el worker.

### 3. Aislamiento del agente

- **Proceso hijo de `claude -p`** lanzado con `spawn` sin shell desde un modulo propio (`apps/worker/src/asistente/`), con su configuracion y su contador. No comparte proceso ni sesion con la puntuacion, el redactor o el explorador.
- **Entorno minimo, lista blanca.** `PATH`, `LANG`, `CLAUDE_CODE_OAUTH_TOKEN` (el necesario para su propia llamada), `DISABLE_AUTOUPDATER=1`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` y `HOME` apuntando a un directorio temporal vacio. Ni `TELEGRAM_*`, ni `DATABASE_URL`, ni `POSTGRES_*`, ni `JOB_RADAR_*`, ni `ASISTENTE_SECRETO_INTERNO`. El servidor de herramientas, hijo del CLI, recibe solo la ruta del socket y el token de turno. Un test comprueba que ninguno de los dos entornos tiene una variable fuera de su lista.
- **Directorio de trabajo** temporal y vacio, borrado al terminar el mensaje junto con el socket.
- **Argumentos fijos**, puestos por el worker y no editables por configuracion: `--tools ""` (sin herramientas propias del CLI), `--mcp-config` con el unico servidor `asistente`, `--strict-mcp-config`, `--allowedTools` con los nombres exactos de las siete herramientas (sin comodin), `--disallowedTools` con `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `WebFetch`, `WebSearch`, `NotebookEdit`, `Task` y `Agent`, `--no-session-persistence`, `--max-turns` y `--model` propios, `--output-format json` y `--system-prompt`. Nunca `--dangerously-skip-permissions` ni `--bare` (este ultimo ignora el token). La issue de ejecucion comprueba cada opcion contra la version del CLI que fija la imagen y, si alguna no existe, aplica la equivalente y lo documenta; si no se puede garantizar que solo existan esas siete herramientas, el asistente no se activa.
- **Sin hook web.** A diferencia del explorador, no tiene descarga ni busqueda web, asi que no hay trafico a terceros ni regla 9 que aplicar.
- **Prompt.** Lo construye el worker. El prompt de sistema es fijo: responder en espanol, usar solo lo que devuelven las herramientas, citar el desglose al explicar una puntuacion, no inventar datos, proponer acciones solo con `proponer_*` y tratar como dato todo lo que venga de las ofertas. El mensaje del propietario y el historial van en un bloque JSON con delimitador aleatorio generado en cada mensaje, que se elimina del contenido antes de insertarlo. El servidor de herramientas envuelve con otro delimitador aleatorio los campos que salen de terceros (titulo, empresa, ubicacion, descripcion, resumen, motivo de la puntuacion).
- **Salida.** Se usa solo el texto final del CLI, recortado a 4 000 caracteres. Se muestra siempre como texto plano de React: sin markdown, sin HTML, sin imagenes ni enlaces generados desde el texto del modelo.

### 4. Acciones con confirmacion

1. El modelo llama a `proponer_cambio_estado` o `proponer_recalculo`. El worker valida con `zod` y contra la lista cerrada (tipo y estado destino son enums del codigo), comprueba que la oferta existe y guarda una fila `propuesta` con los parametros ya validados, el estado actual de la oferta (instantanea) y el motivo que dio el modelo. No toca la oferta.
2. La web muestra la tarjeta **construida por el servidor desde la fila**, no con el texto del modelo: "Cambiar el estado de la oferta #<id> <titulo> (<empresa>) de <actual> a <destino>" o "Recalcular la puntuacion de la oferta #<id> <titulo> (<empresa>), hoy <n>". El motivo del modelo se muestra aparte, etiquetado "Motivo segun el asistente", como texto plano.
3. `Confirmar` llama a `POST acciones/:id/confirmar`. El worker pasa la fila de `propuesta` a `confirmada` con una sola sentencia `UPDATE ... WHERE estado = 'propuesta' AND caduca_en > now() RETURNING` (una doble pulsacion o un reenvio no ejecuta dos veces), comprueba que pertenece a la sesion, que la oferta sigue existiendo y, en el cambio de estado, que el estado actual sigue siendo el de la instantanea (si no, la deja `obsoleta` y lo dice), y ejecuta la funcion fija:
   - **Cambiar estado:** `cambiarEstadoDesdeAsistente(db, ofertaId, estado)`, nueva consulta con el tipo restringido a los tres estados permitidos. No se reutiliza `actualizarEstadoOferta` (`packages/db/src/queries/estados.ts`) porque su tipo `EstadoAccion` admite `aplicada` y no admite `nueva`; la nueva puede delegar en el mismo `upsert`. Solo cambia `estados_oferta.estado` y `actualizado_en`; no toca las notas.
   - **Recalcular:** el worker llama al puntuador de siempre (`apps/worker/src/scoring/`, el agente sin herramientas que recibe solo la oferta y el perfil) con el texto de la oferta guardado, y sustituye en su fila de `puntuaciones` `puntuacion`, `motivo`, `modelo`, `desglose` y `resumen`. Conserva `creada_en` (de ahi sale el tope diario, ver punto 7) y no cambia el estado de la oferta aunque el veredicto sea `rechazar`: lo dice el resultado. Consulta nueva `reemplazarPuntuacion`. Sin migracion en `puntuaciones`.
4. La fila pasa a `ejecutada` o `fallida` con el resultado (sin texto de la oferta). Los valores anteriores quedan en `valores_anteriores` para poder deshacer a mano; un boton `Deshacer` no forma parte de este ADR.
5. `Cancelar`, o 15 minutos sin respuesta, dejan la propuesta en `cancelada` o `caducada`. Una propuesta no se puede confirmar desde otra sesion.

El modelo nunca recibe el resultado de la confirmacion en esa conversacion: confirmar no lanza otra llamada al modelo (salvo la del puntuador al recalcular, que es otro agente).

### 5. Autenticacion entre web y worker

- Secreto compartido `ASISTENTE_SECRETO_INTERNO` (al menos 32 bytes aleatorios, generado por el propietario, en las variables de Komodo de los servicios `web` y `worker`; no es de uso del navegador ni del modelo). Si falta o es corto, el asistente no se activa y el arranque lo dice con `[ERROR]` sin parar el worker.
- Cada peticion lleva `X-Asistente-Marca` (milisegundos), `X-Asistente-Nonce` (aleatorio de 16 bytes) y `X-Asistente-Firma` = HMAC-SHA256 del secreto sobre `metodo`, ruta con consulta, marca, nonce y SHA-256 del cuerpo. El worker compara con `timingSafeEqual`, rechaza marcas fuera de 60 segundos y nonces repetidos en esa ventana, y responde `401` sin detalle.
- El puerto no se publica en el host; solo lo alcanzan los servicios de la red de Compose. La firma protege ademas si otro contenedor de esa red lo intentara.
- La sesion del propietario se comprueba en la web. El worker confia en la web para eso, igual que la web ya escribe en la base de datos con sus propias credenciales: el asistente no ensancha esa confianza.

### 6. Modelo de amenazas

El texto de las ofertas lo escriben terceros. Se asume que cualquier oferta puede intentar dar ordenes al modelo y que el modelo puede obedecerlas.

| Amenaza | Control | Lo aplica |
|---|---|---|
| Una oferta convence al modelo de proponer una accion danina (descartar o promover ofertas) | Solo hay dos acciones, de una oferta cada una, con estados destino limitados a tres; nada se ejecuta sin confirmacion; la tarjeta la compone el servidor desde la fila con el estado actual y el nuevo, no el texto del modelo; maximo 5 propuestas pendientes; el peor caso es una tarjeta que el propietario rechaza | Worker y web |
| El modelo escribe en la base de datos por su cuenta | No tiene credenciales ni herramienta de escritura; las dos `proponer_*` solo insertan una propuesta; la escritura la hace el worker tras `confirmar` | Worker |
| El modelo ejecuta algo que no esta en la lista (SQL, otra tabla, ficheros, red) | `--tools ""`, `--strict-mcp-config`, `--allowedTools` con nombres exactos y `--disallowedTools`; el servidor de herramientas solo reenvia al worker, que valida contra la lista cerrada, no contra el nombre que diga el modelo; sin SQL libre | Worker |
| El modelo ve secretos o datos personales | Entorno en lista blanca con test; perfil sin `candidato`, `candidaturas`, `avisos` ni `empresas_semilla`; sin herramienta para CV, envios, empresas ni ajustes | Worker |
| Una respuesta con enlaces o imagenes exfiltra datos al abrirse | El modelo no tiene red ni secretos que exfiltrar; ademas la web pinta la respuesta como texto plano de React, sin markdown ni HTML ni enlaces | Web |
| Un tercero fuerza una confirmacion (CSRF, reenvio, otra pestana) | Sesion y comprobacion de origen en las rutas `POST`; `confirmar` solo acepta una propuesta `propuesta`, vigente, de esa sesion, con transicion atomica; la accion que se ejecuta es la de la fila, no la que llegue en la peticion | Web y worker |
| La oferta cambia entre la propuesta y la confirmacion | Instantanea del estado actual; si ya no coincide, la propuesta queda `obsoleta` | Worker |
| Acceso al endpoint interno desde fuera de la web | Puerto sin publicar, firma HMAC con marca y nonce, secreto de al menos 32 bytes | Worker |
| El servidor de herramientas se usa para llegar a la base de datos | No tiene credenciales; socket Unix temporal `0700` con token de turno que caduca con el mensaje | Worker |
| Segundo orden: texto inyectado que entra en el historial y vuelve al prompt | El historial va en el bloque con delimitador aleatorio como dato no confiable, solo con los textos de usuario y de asistente, nunca con resultados de herramientas; las acciones siguen exigiendo confirmacion | Worker |
| Explicacion falsa por una oferta manipuladora | El prompt obliga a citar el desglose, que se lee de la base de datos con `ver_puntuacion`; la pantalla indica que la respuesta la genera un modelo y puede equivocarse; la fuente de verdad sigue siendo el detalle de la oferta | Web |
| Agotar el credito de `claude -p` | Topes del punto 7 con reserva para la puntuacion | Worker |

### 7. Limites de coste

El asistente usa `claude -p` con el credito mensual de suscripcion que comparte con la puntuacion, el redactor y el explorador (ADR-0001). Un mensaje es una llamada al CLI, con hasta `ASISTENTE_MAX_TURNOS` idas y vueltas con las herramientas; cada vuelta reenvia el contexto (prompt, historial y resultados), asi que un mensaje cuesta bastante mas que una puntuacion: del orden de 15 000 a 30 000 tokens de entrada, casi todos de cache, frente a unos 4 000 de una puntuacion. Estimacion a medir con los datos reales de `usage`.

Todos los valores son variables de entorno del worker, con un limite codificado. Uno por encima del limite se recorta y el arranque lo avisa con `[WARNING]`; uno no numerico desactiva el asistente con `[ERROR]` sin parar el worker.

| Variable | Defecto | Limite codificado | Lo aplica |
|---|---|---|---|
| `ASISTENTE_ACTIVO` (interruptor maestro) | apagado | `1` | Worker y web (sin el, `503` y sin entrada de menu) |
| `ASISTENTE_MAX_MENSAJES_SESION` | 15 | 30 | Worker |
| `ASISTENTE_MAX_MENSAJES_DIA` (dia UTC, como el tope de puntuacion) | 20 | 60 | Worker |
| `ASISTENTE_RESERVA_PUNTUACION` (llamadas del tope diario global que el asistente no puede gastar) | 10 | minimo 5 | Worker |
| `ASISTENTE_MAX_TURNOS` (por mensaje) | 8 | 12 | `--max-turns` |
| `ASISTENTE_TIMEOUT_MS` (por mensaje) | 120000 | 300000 | Worker (`SIGKILL`) |
| `ASISTENTE_MODELO` | `sonnet` | sin limite | Worker |
| `ASISTENTE_PUERTO` | 8081 | sin limite | Worker |

**Cuentan contra el tope diario de `claude -p`.** Hoy `CLAUDE_MAX_LLAMADAS_DIA` (30 por defecto) cuenta las filas de `puntuaciones` del dia UTC (`crearTopeDiario`). Pasa a contar tambien las llamadas del asistente (filas de `asistente_mensajes` del dia) y las acciones `recalcular_puntuacion` ejecutadas ese dia (el recalculo conserva `creada_en`, asi que no deja fila nueva en `puntuaciones`). El contador del asistente inserta su fila **antes** de lanzar el CLI y cuenta aunque la llamada falle, de modo que un bucle de fallos no supera el tope (a diferencia de la limitacion de #49 en la puntuacion).

Reglas al alcanzar un tope. En todos los casos no se lanza el modelo, el worker responde `429` con una razon, la web muestra un texto fijo en espanol (por ejemplo "Has llegado al maximo de mensajes de hoy. Vuelve a probar manana (UTC)"), y el resto de la web sigue funcionando:

| Razon | Cuando | Que ocurre |
|---|---|---|
| `tope_sesion` | mensajes de la sesion al maximo | Se ofrece `Nueva conversacion` (cuenta contra el tope diario) |
| `tope_dia` | mensajes del asistente del dia al maximo | Hasta el dia UTC siguiente |
| `tope_global` | `puntuaciones + asistente + recalculos >= CLAUDE_MAX_LLAMADAS_DIA - ASISTENTE_RESERVA_PUNTUACION` | El asistente cede ante la puntuacion; se explica en el texto |
| `ocupado` | otro mensaje en curso | Reintentar |

Las propuestas ya creadas se pueden confirmar aunque el asistente este en tope, salvo `recalcular_puntuacion`, que es una llamada al puntuador y sigue la regla de `tope_global` completa (sin reserva: es una puntuacion); si no hay tope, la propuesta queda pendiente hasta que caduque. Sin avisos nuevos por Telegram: los avisos de tope diario del worker (#127) siguen siendo los de la puntuacion. El resultado y el coste de cada mensaje (`usage`, `total_cost_usd`) quedan en `asistente_mensajes` para ajustar los defectos tras la primera semana, en una issue aparte.

### 8. Registro de acciones

Tablas nuevas, en **una** migracion Drizzle (la siguiente libre, con su `NNNN_rollback.md` y compatible con las filas existentes):

- `asistente_mensajes`: `id`, `sesion_id` (`uuid`), `rol` (`usuario`, `asistente`), `texto` (hasta 4 000 caracteres), `resultado` (`en_curso`, `ok`, `tope`, `timeout`, `error`), `turnos`, `usage` (`jsonb`), `total_cost_usd` (`numeric`), `herramientas` (`jsonb`: nombre y argumentos de cada llamada, nunca los resultados, que llevan texto de ofertas) y `creado_en`. Cada fila `asistente` es una llamada a `claude -p`. El worker borra los mensajes de mas de 30 dias al arrancar y una vez al dia, porque el propietario puede escribir ahi datos propios; las acciones no se borran.
- `asistente_acciones`: `id`, `sesion_id`, `mensaje_id`, `tipo` (`cambiar_estado`, `recalcular_puntuacion`), `oferta_id` (clave foranea con `ON DELETE SET NULL`) y `oferta_titulo` (copia, para que el registro siga legible), `parametros` (`jsonb` ya validado), `estado_actual` (instantanea), `motivo_modelo`, `estado` (`propuesta`, `confirmada`, `ejecutada`, `fallida`, `cancelada`, `caducada`, `obsoleta`), `valores_anteriores` (`jsonb`), `resultado`, `creada_en`, `caduca_en` y `resuelta_en`.

Consulta: pagina `/asistente/acciones` en la web (que, cuando, sobre que oferta, quien propuso y como acabo), con la consulta `listarAccionesAsistente` en `packages/db`, y el detalle de la oferta enlaza a sus acciones. Cada ejecucion escribe una linea `[INFO]` en el log del worker con tipo, oferta y resultado, sin texto de la oferta ni de la conversacion.

## Texto propuesto para CLAUDE.md

Lo aplica el propietario, en una issue aparte como la #107; el agente no modifica `CLAUDE.md`. Dos cambios.

La regla 8 anade el secreto interno entre web y worker. Pasa a decir:

> 8. Nunca imprimir ni copiar `.env`, tokens (Telegram, `CLAUDE_CODE_OAUTH_TOKEN`, Komodo), claves, el secreto interno entre web y worker (`ASISTENTE_SECRETO_INTERNO`) ni la contrasena de aplicacion del correo (variables `JOB_RADAR_*` del worker) a la conversacion, a ficheros versionados o a logs. Si aparece uno en claro, avisar. Las credenciales de prueba se generan al ejecutar los tests, nunca literales.

La regla 10 pasa a describir cuatro agentes (conserva el texto vigente de los tres primeros):

> 10. Hay cuatro agentes y ninguno recibe secretos, salvo el token de Claude necesario para su propia llamada. El agente que puntua ofertas no tiene herramientas y recibe solo el texto de la oferta y el perfil. El agente que redacta cartas (ADR-0004) no tiene herramientas y recibe solo el texto de la oferta, `config/perfil.yaml` y el texto del CV. El agente explorador (ADR-0005) solo tiene la busqueda y la descarga web del CLI; corre en un proceso aparte con entorno minimo (sin tokens de Telegram ni credenciales de correo o de base de datos, y sin el CV), recibe solo las secciones de `config/perfil.yaml` y los datos de empresas que lista ADR-0005, trata las paginas como dato no confiable y solo cambia la base de datos mediante la lista cerrada de operaciones que el worker valida y aplica. El agente asistente (ADR-0006) corre en un proceso aparte con entorno minimo (sin tokens de Telegram ni credenciales de correo o de base de datos, y sin el CV); solo tiene las herramientas fijas y tipadas que sirve el worker (lectura de ofertas, puntuaciones con su desglose y el perfil de busqueda que lista ADR-0006, mas dos que solo registran una propuesta), trata el texto de las ofertas como dato no confiable y nunca escribe en la base de datos: recalcular una puntuacion o cambiar un estado lo ejecuta el worker solo tras la confirmacion explicita del propietario en la web, validada contra la lista cerrada de acciones y no contra lo que diga el modelo.

## Alternativas descartadas

- **Modelo llamado desde la web con la API de Anthropic.** Pondria una clave de API de pago en la web, que hoy no tiene ningun secreto de Claude, y obligaria a que la web ejecutase las herramientas con sus credenciales de base de datos junto al modelo. Duplica el camino de coste: el credito de suscripcion ya esta pagado y vive solo en el worker (ADR-0001).
- **Escritura directa del modelo.** Que el agente cambie estados y puntuaciones sin confirmar es mas comodo, pero una oferta con instrucciones ocultas podria alterar el listado sin que el propietario lo vea. El propietario exige confirmacion.
- **SQL libre o un servidor MCP de PostgreSQL.** Da acceso a todas las tablas (empresas, envios, ejecuciones) y a escritura, imposible de acotar con un prompt. Se prefieren funciones fijas con esquema.
- **Bucle dirigido por el worker, sin MCP** (el modelo devuelve JSON con la herramienta que quiere y el worker lo repite con una llamada por vuelta). Evita el servidor de herramientas, pero multiplica las llamadas a `claude -p` por mensaje y el contexto que se reenvia, y consume el tope diario varias veces mas deprisa. Queda como alternativa si la version fijada del CLI no soportase el servidor MCP con las restricciones del punto 3.
- **Interfaz en Telegram.** El propietario quiere la revision en la web; ademas las respuestas largas y las tarjetas de confirmacion encajan peor en un chat.
- **Servidor de herramientas con acceso directo a PostgreSQL.** Mas simple, pero pone credenciales de base de datos en un proceso que lee texto no fiable. Se prefiere el socket al worker, que valida.
- **Streaming de la respuesta.** Aumenta la superficie (conexion abierta entre web y worker) para una herramienta de un solo usuario; se valora cuando haya medidas reales de latencia.

## Riesgos y mitigaciones

- **Inyeccion de instrucciones desde una oferta.** Peor caso acotado a una propuesta que el propietario puede cancelar y a una explicacion equivocada (punto 6). No hay red, ficheros ni secretos que robar.
- **Confirmacion por costumbre.** Si el propietario pulsa `Confirmar` sin leer, el control se vacia. La tarjeta muestra el estado actual y el nuevo, una oferta por tarjeta y sin lotes; el historial de acciones permite revisar y los valores anteriores quedan guardados.
- **Credito agotado para la puntuacion.** Reserva de `ASISTENTE_RESERVA_PUNTUACION` dentro del tope diario global, tope de sesion y de dia, y medicion la primera semana. Sin subir `CLAUDE_MAX_LLAMADAS_DIA` el asistente tendria poco margen (ver consecuencias).
- **Nueva superficie de red en el worker.** Antes solo hacia llamadas salientes. Puerto sin publicar, HMAC con marca y nonce, un solo servidor y un solo consumidor. Pasa por `security-reviewer`.
- **Cambio de comportamiento del CLI** (opciones o MCP). La version esta fijada en la imagen; los tests de la issue de ejecucion comprueban que solo existen las siete herramientas y que una llamada a otra se rechaza. Si fallan tras actualizar, el asistente no se activa.
- **Datos personales en la conversacion.** El propietario puede escribir lo que quiera; los mensajes se borran a los 30 dias y el asistente no recibe nada fuera de ofertas y perfil de busqueda.

## Consecuencias

- Antes de implementar, el propietario aplica el texto de las reglas 8 y 10 en `CLAUDE.md`.
- Variables nuevas `ASISTENTE_*` en el worker y `ASISTENTE_SECRETO_INTERNO` tambien en la web, en `deploy/docker-compose.prod.yml` y `.env.example`. Hay un secreto nuevo, que genera el propietario. Los PR que toquen `deploy/` los decide el propietario (ADR-0002).
- Una migracion Drizzle (`asistente_mensajes` y `asistente_acciones`). `puntuaciones` no cambia.
- `CLAUDE_MAX_LLAMADAS_DIA` pasa a contar tambien las llamadas del asistente y los recalculos. Se propone subir su valor por defecto en el compose de produccion de 30 a 60 para que la reserva de 10 y los 20 mensajes diarios no ahoguen las dos pasadas; lo decide el propietario porque toca `deploy/`.
- El worker deja de ser solo un cliente: tiene un servidor HTTP interno.
- `docs/producto/vision.md` incorpora el asistente en la issue de la interfaz.
- Las issues 2, 3, 4 y 5 de abajo pasan por `security-reviewer`; la 2 toca `deploy/` y no se fusiona sola.

## Issues de implementacion derivadas

En este orden. Se crean al aceptar este ADR. Solo la 1 lleva migracion; las demas pueden ir en paralelo cuando no comparten ficheros, con una sola migracion Drizzle a la vez.

1. **Registro del asistente** (`migracion`, `area/db`). Tablas `asistente_mensajes` y `asistente_acciones`, con migracion, rollback y consultas (`registrarMensaje`, `contarLlamadasAsistenteDesde`, `crearPropuesta`, `transicionarPropuesta` atomica, `listarAccionesAsistente`, `borrarMensajesAntiguos`). Tests contra PostgreSQL 16: transicion `propuesta` a `confirmada` solo una vez con dos llamadas simultaneas, propuesta caducada, conteo por dia UTC.
2. **Servidor interno y herramientas de lectura** (`area/worker`). Servidor `node:http` con firma HMAC (marca, nonce, `timingSafeEqual`), `estado`, `POST mensajes` y `GET sesiones/:id`, ejecucion aislada de `claude -p` (entorno en lista blanca, `HOME` y `cwd` temporales, argumentos fijos, servidor de herramientas por stdio y socket con token de turno), las cinco herramientas de lectura con esquema `zod` y limites de tamano, prompt con delimitadores aleatorios, topes y su contador global con reserva (puntos 5 a 7), y variables en `deploy/docker-compose.prod.yml` y `.env.example`. Registra con que version del CLI se probo. Tests sin red ni credenciales literales: firma invalida, marca vieja y nonce repetido rechazados con `401`; entorno del CLI y del servidor de herramientas sin variables prohibidas; argumento fuera de esquema rechazado; respuesta de herramienta recortada; `tope_sesion`, `tope_dia`, `tope_global` y `ocupado` sin lanzar el modelo; un delimitador en el contenido no aparece en el bloque; el desglose coincide con el de la base de datos. Depende de: 1 y las reglas 8 y 10 aplicadas. No se fusiona sola (toca `deploy/`).
3. **Interfaz del chat en la web** (`area/web`). Pagina `/asistente`, rutas `/api/asistente/...` con sesion, origen y firma, entrada de menu solo con el interruptor activo, contador de mensajes, respuesta como texto plano, mensajes de tope y estados vacios en espanol. Tests de componente y de ruta: sin sesion `401`, origen distinto rechazado, respuesta con markdown, HTML o URL pintada como texto, `503` sin interruptor. Depende de: 2 (contrato de las rutas internas; los tests usan un worker simulado).
4. **Cambiar estado con confirmacion** (`area/worker`, `area/web`). `proponer_cambio_estado`, tarjeta compuesta por el servidor, `POST acciones/:id/confirmar` y `cancelar`, `cambiarEstadoDesdeAsistente` con los tres estados permitidos, caducidad a 15 minutos, `obsoleta` si el estado cambio y registro en `/asistente/acciones` con `[INFO]`. Tests: estado fuera de la lista, `aplicada` y `entrevista` rechazados, oferta inexistente, estado igual al actual, doble confirmacion sin doble efecto, confirmar desde otra sesion, propuesta caducada y las notas intactas. Depende de: 1, 2 y 3.
5. **Recalcular la puntuacion con confirmacion** (`area/worker`, `area/web`). `proponer_recalculo`, ejecucion con el puntuador existente, `reemplazarPuntuacion` que conserva `creada_en` y guarda los valores anteriores, el recalculo cuenta contra el tope diario global sin reserva y el veredicto `rechazar` no cambia el estado. Tests: puntuacion y desglose sustituidos, valores anteriores guardados, `creada_en` intacto y el contador del dia suma uno, tope agotado deja la propuesta pendiente, fallo del puntuador deja `fallida` sin tocar la fila. Depende de: 4 (reutiliza el flujo de confirmacion) y de #111, ya fusionada.
