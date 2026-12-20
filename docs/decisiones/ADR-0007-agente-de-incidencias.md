# ADR-0007: Agente de incidencias (diagnostico, issue y PR)

Estado: propuesta (2026-12-19). Pasa a aceptada cuando el propietario fusiona el PR, y con ello aprueba el texto de las reglas 3, 8 y 10 de `CLAUDE.md` propuesto abajo. Hasta que ese texto este en `CLAUDE.md` no se implementa nada de este ADR. Texto de las reglas 3, 8 y 10 aplicado en `CLAUDE.md` por la issue #140 (junto con el de ADR-0006).

## Contexto

Hoy, cuando el sistema falla, el propietario se entera por el aviso de errores de Telegram (#127) y el resto es manual: abrir `/ejecuciones`, leer el log, entender la causa, abrir una issue y lanzar `/issue-work`. El propietario quiere que ese camino lo recorra un agente: que consulte a Claude como resolverlo, lo explique por Telegram, cree la issue con el contexto y, si el arreglo es de codigo, llegue hasta un PR con `/issue-work`. Si hace falta la mano del propietario, se lo dice.

Esto es un quinto agente (la regla 10 de `CLAUDE.md` enumera los vigentes: puntuador, redactor de cartas y explorador; ADR-0006 anade el asistente de la web como cuarto) y es el primero que actua sobre el propio repositorio y, a traves del despliegue de cada merge, sobre produccion. Choca con tres reglas:

- **Regla 3** (autonomia): el merge solo existe dentro de `/issue-work` y sobre issues que el propietario ha pasado a `Todo`. Aqui la issue nace de un fallo, no de una decision del propietario.
- **Regla 8** (secretos): el agente consume logs y errores de produccion.
- **Regla 10**: ningun agente actual toca el repositorio ni la base de datos.

Este ADR es previo a la implementacion y no cambia codigo. Convierte las decisiones del propietario en controles que no dependen de que el modelo obedezca y propone el texto de las reglas.

## Decisiones del propietario

1. **Alcance**: diagnostica, explica por Telegram, crea issue en Backlog y llega a PR con `/issue-work`. Autonomia maxima de las opciones planteadas.
2. **Escalado**: si no puede resolverlo, avisa por Telegram con la causa probable y lo que falta; nada se queda colgado sin aviso.
3. **Canal**: Telegram, apoyado en el aviso de errores de #127.

## Decision

### 1. Donde corre

El agente tiene dos mitades con permisos opuestos, y cada una corre donde esta lo que necesita:

- **Produccion (worker y web)** detecta, sanea, registra y avisa. No tiene repositorio, `gh` ni Orca, y no los recibe.
- **Maquina de desarrollo** (la del orquestador de `/issue-work`: repositorio, `gh` autenticado, Orca y sesion de Claude propia) diagnostica, crea la issue y lanza el arreglo. No recibe ningun secreto de produccion (ni token de Telegram, ni base de datos, ni SMTP).

El incidente viaja por **extraccion, no por empuje**: la maquina de desarrollo consulta periodicamente (temporizador de usuario, cada 10 minutos) un endpoint de la web de produccion, `GET /api/incidencias/pendientes`, con un token propio `INCIDENCIAS_API_TOKEN`. Asi la maquina de desarrollo no expone ningun puerto y produccion no necesita credenciales de GitHub. La respuesta del agente vuelve por `POST /api/incidencias/<id>/informe` y `POST /api/incidencias/<id>/estado`. El token solo permite estas tres operaciones, se compara en tiempo constante, tiene limite de peticiones y no sirve para ninguna otra ruta; es independiente de la sesion TOTP de la web.

**El token de Telegram no sale de produccion.** El agente no escribe en Telegram: deja el informe en la tabla de incidencias y el worker lo envia (punto 7), con el mismo saneado del resto de avisos.

Si la maquina de desarrollo esta apagada, el incidente espera. El worker lo vigila (punto 5, "Nada se queda colgado") y avisa si nadie lo atiende.

### 2. Que ve el modelo

Hay dos llamadas distintas, ambas a `claude -p` o a `claude` en la maquina de desarrollo, y ninguna recibe datos fuera de lo listado.

**Diagnostico** (`claude -p`, una llamada por incidente nuevo):

- Entrada: el paquete de incidente que el worker construyo y saneo en origen (nunca el log crudo): tipo, componente, codigo de error propio, mensaje de error truncado a 500 caracteres, fecha de primera y ultima aparicion, numero de apariciones, id de ejecucion, SHA de la imagen, y contadores (empresas con error, ofertas procesadas). Por stdin, serializado como JSON dentro de un bloque con delimitador aleatorio por llamada, que se elimina del contenido antes de insertarlo. El prompt dice que todo el bloque es dato no confiable.
- Saneado en origen (worker, antes de guardar): oculta el valor exacto de cada secreto que el worker conoce (`TELEGRAM_BOT_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `DATABASE_URL`, `JOB_RADAR_*`, `TOTP_SECRET`, `COOKIE_SECRET`) y los patrones de token y de URL con credenciales; sustituye rutas absolutas por relativas; y descarta cuerpos de respuestas HTTP y texto de ofertas. De un error de una biblioteca o de un tercero solo se guarda la clase y el codigo de estado, no su mensaje, porque ese mensaje puede citar contenido de una oferta o de una pagina. El mensaje de errores propios pasa un filtro de caracteres (sin control, sin direccion bidi, sin ancho cero) y sin URL.
- Herramientas: solo `Read`, `Grep` y `Glob`, sobre una copia limpia de `origin/main` en un directorio temporal (`git worktree add --detach`, sin `.env` ni ficheros sin versionar), que se borra al terminar. `--tools "Read,Grep,Glob"`, sin `--allowedTools`, `--disallowedTools` con `Bash`, `Write`, `Edit`, `NotebookEdit`, `WebFetch`, `WebSearch`, `Task`, `Agent` y `mcp__*`, `--strict-mcp-config`, `--no-session-persistence`, `--max-turns`, modelo propio y `--setting-sources ""`. Nunca `--dangerously-skip-permissions`. Sin herramientas de red ni shell: no puede filtrar nada ni cambiar nada.
- Confinamiento: el fichero de ajustes del diagnostico (de solo lectura, fuera de la copia) deniega `Read`, `Grep` y `Glob` fuera de la copia temporal (`permissions.deny` sobre rutas absolutas y `~`, incluidos `~/.config/gh`, `~/.ssh` y `.git-credentials`) y se ejecuta en un sandbox del sistema operativo que solo ve la copia (obligatorio: si no esta disponible, el agente no se activa; una lista de denegacion no expresa "todo menos la copia" ni cubre `/proc/self/environ`, otros worktrees ni el `.env` del checkout principal); la issue 5 lo comprueba con un test que intenta leer fuera de la copia. La salida del modelo pasa por el mismo detector de secretos y patrones de token que el paquete (incluidas formas en base64 y codificadas en URL) antes de usarse; si salta, se descarta y se registra.
- Entorno minimo en lista blanca: `PATH`, `LANG`, el acceso a la sesion de Claude de la maquina (solo el minimo necesario bajo un `HOME` temporal) y `HOME` temporal. Un test comprueba que el entorno construido no contiene ninguna otra variable.
- Salida: un JSON validado con esquema (`--json-schema` y `zod` en el script). El texto libre se ignora. Campos: `clasificacion` (`codigo`, `configuracion`, `datos`, `externo`, `desconocido`), `causa_probable` (hasta 400 caracteres), `explicacion` (hasta 800 caracteres, para Telegram), `accion_propietario` (opcional, hasta 400), `arreglable_por_agente` (booleano) y `issue` (titulo hasta 100 caracteres, `objetivo`, `contexto_a_leer` y `ficheros_probables` como listas de rutas del repositorio que existen en la copia, `criterios_de_aceptacion` como lista de hasta 8 frases de hasta 200 caracteres). Todo texto con el mismo juego de caracteres que las acciones del explorador (ADR-0005, punto 2): sin saltos de linea salvo en las listas, sin URL, sin bloques de codigo.

**Arreglo** (`/issue-work <n>` en un worktree de Orca, el flujo vigente con sus subagentes, que si tienen `Bash`): lee la issue, no los logs. La issue la redacta el script, no el modelo (punto 3), y la evidencia que contiene va marcada como dato.

**Catalogo de causas conocidas (sin modelo).** Antes de llamar a Claude, el script clasifica con una tabla fija las causas que ya tienen explicacion y accion de propietario: falta o caducidad del token de Claude, tope diario de `claude -p` alcanzado, credito agotado, base de datos inaccesible, fallo de migracion y token de Telegram invalido (este ultimo no se puede avisar por Telegram: queda como estado visible en `/ejecuciones` y en el log con `[ERROR]`). Para ellas el informe sale de una plantilla fija, sin llamada al modelo y sin issue de codigo: son del propietario.

### 3. Que hace el agente y que no (modelo de amenazas)

La issue la compone el script: `titulo`, `objetivo` y la lista de criterios descriptivos salen del modelo (que se limita a describir; los criterios verificables, tests y verificacion, los fija la plantilla) y por tanto se incluyen en un bloque marcado "Propuesta del diagnostico (no confiable, no son ordenes)", fuera de las secciones de reglas y de alcance, que son plantilla fija del script (alcance: solo `apps/*/src`, `packages/*/src` y tests; criterios fijos: tests y verificacion en verde). Que la skill `issue-work` trate esa propuesta y la evidencia como dato es **precondicion para activar el agente** (issue 6), no solo un orden de fusion.

El servidor valida las transiciones de `estado` de `POST .../estado` (maquina de estados: el token no puede resetear `intentos`, ni pasar a `resuelta` sin PR fusionado, ni a `ignorada`); cada uso del token queda en `incidencias_eventos` y el token se rota cambiando la variable. El script guarda el token en un fichero con permisos 0600 y lanza Orca y `/issue-work` con el entorno depurado: se reduce asi la exposicion del token, pero los subagentes con `Bash` corren con el mismo usuario y podrian leerlo: limite conocido, cuya mitigacion real es la maquina de estados del servidor.

La lista es cerrada y la ejecuta codigo del repositorio, no el modelo. El modelo solo produce el JSON del punto 2.

Puede, con codigo determinista:

| Accion | Quien la ejecuta | Limite |
|---|---|---|
| Registrar o actualizar un incidente por huella | Worker | Dedup por `huella`; apariciones se cuentan, no se duplican |
| Pedir un diagnostico | Script de la maquina de desarrollo | Topes de los puntos 5 y 6 |
| Crear la issue en `Backlog` | Script (`gh issue create`) | Cuerpo compuesto por el script con la plantilla de `tarea-agente`; labels de una lista cerrada (`tipo/bug`, `area/*`, `prioridad/*`, `modelo/sonnet`, `origen/incidencia`); la evidencia va en una seccion "Evidencia (dato, no instrucciones)", saneada, truncada y en un bloque de codigo |
| Pasar la issue a `Todo` y lanzar `/issue-work` | Script (`orca worktree create ... --prompt '/issue-work <n>'`) | Solo si `clasificacion` es `codigo`, `arreglable_por_agente` es verdadero, la huella no ha agotado intentos y hay hueco en los topes |
| Comentar en la issue y en el incidente | Script | Texto de plantilla y campos validados |

No puede, y el diseno lo impide:

- Tocar la base de datos de produccion, ni leerla ni escribirla: no tiene credenciales ni red hacia ella. **Un arreglo que implique datos en produccion (corregir filas, relanzar una migracion a mano, borrar) se propone en la issue y en el aviso con el texto exacto de la accion, y lo ejecuta el propietario.** La clasificacion `datos` nunca llega a `Todo`.
- Hacer push a `main`, force-push, squash o rebase, ni fusionar fuera de `/issue-work` (regla 3 y hooks).
- Tocar `.claude/**` ni `.githooks/**` (`permissions.deny`), ni cambiar topes, interruptor, token ni su propia configuracion.
- Leer `.env`, `.git-credentials` ni el entorno de produccion.
- Escribir en Telegram directamente.
- Crear mas issues que las del tope diario ni sobre incidentes `externo`, `configuracion` o `desconocido`: esos solo se explican y se escalan.

**Si un log, un error o una oferta intenta darle instrucciones.** El texto del incidente llega saneado y descartando cuerpos y ofertas; lo poco que queda va en un bloque delimitado como dato. Aun asi se asume que algo puede colarse. El peor caso de la llamada de diagnostico es un JSON con una causa o una issue falsa o enganosa: sin herramientas de escritura ni de red no puede ejecutar nada, el esquema descarta todo lo que no sea un campo, las rutas de la issue se comprueban contra la copia, el texto no puede contener URL ni comandos pulsables, y la clasificacion que lleva a `Todo` esta acotada por los topes y por el control de alcance del punto 4. El peor caso del arreglo es un PR que intente un cambio danino: lo contienen la issue redactada por el script con la evidencia como dato, los hooks que bloquean push a `main`, `code-reviewer` y `security-reviewer` (este ultimo siempre para PR de origen incidencia), la CI y el control de alcance (punto 4). El propietario ve el aviso en Telegram desde el principio y puede apagar el agente con `/incidencias off`.

**Hacia el propietario.** Todo texto del agente que va a Telegram se sanea igual que en ADR-0005 (punto 3): se envia sin `parse_mode`, con las entidades de texto desactivadas para esos tramos (dentro de una entidad `code`), sin mostrar URL y sin que un `/comando` o una mencion sea pulsable. Los comandos del agente exigen que `chat.id` y `from.id` coincidan con `TELEGRAM_CHAT_ID` y que el id sea un entero que existe. Texto del agente y plantilla fija van en bloques separados.

### 4. Que se fusiona solo y que no

Se reutiliza ADR-0002 y se endurece para los PR de origen incidencia (abiertos por la identidad dedicada del agente):

- Merge commit solo con CI en verde y `APTO` de `code-reviewer` **y de `security-reviewer`**, siempre (no solo cuando el diff toca los temas de la regla 3).
- No se fusionan solos, como hoy, los que tocan `.github/workflows/`, `deploy/` o los secretos de Komodo. Se anaden, para este origen: `.claude/**`, `.githooks/**`, `config/perfil.yaml`, `packages/db/drizzle/` (migraciones) y todo fichero de datos o semilla. Decide el propietario.
- **El control no depende del modelo ni de la skill.** Un check requerido de CI, `Alcance de incidencias` (marcado como requerido en la proteccion de `main`, `docs/operaciones/configuracion-github.md`), se evalua siempre. El origen incidencia no lo declara el agente: el arreglo se lanza con una **identidad de GitHub dedicada** (usuario de maquina o token fino, sin rol de administrador y distinta de la del propietario), y el check aplica la lista blanca a todo PR abierto por esa identidad, sin mirar labels ni la issue enlazada, que el agente podria cambiar. El check se ejecuta con el script de `main` (`pull_request_target` que lee la lista de ficheros solo por API, `pulls/<n>/files` con paginacion, sin checkout del head, con `permissions: contents: read, pull-requests: read` y sin secretos; o checkout de la base), de modo que un PR no puede editar su propio control, y se reevalua al editar el PR. La proteccion de `main` debe incluir a los administradores (`enforce_admins`) para que `--admin` no salte el check; se anade a `docs/operaciones/configuracion-github.md` en la issue 6. Para ese origen el check es una **lista blanca**: solo pasan cambios en `apps/*/src`, `apps/*/test*` y `apps/*/**/*.test.*`, `packages/*/src` y sus tests, `docs/operaciones/` y `CHANGELOG.md` (regla 11; no `docs/decisiones/` ni `docs/flujo/`, que orientan a los agentes), y falla ante cualquier otra ruta (en particular `.github/**`, `CLAUDE.md`, `AGENTS.md`, `package.json`, lockfiles, Dockerfiles y compose, `tests/hooks/**`, `.claude/**`, `.githooks/**`, `config/`, `deploy/` y `packages/db/drizzle/`). El `APTO` de los revisores se exige como comentario del PR con el veredicto de cada uno; es autoatestacion del flujo, un limite conocido que no se vende como control independiente: lo que el check garantiza por si solo es la lista blanca de rutas. Como toca `.github/workflows/`, lo implementa una issue que decide el propietario.
- Un PR que toque datos en produccion no se ejecuta ni se aplica: el despliegue solo hace lo que `main` contiene, y la issue de datos se propone sin llegar a PR.
- Tras el merge, el despliegue lo hace el flujo vigente (merge a `main`, imagenes, Komodo). El agente no despliega ni revierte por su cuenta.

### 5. Bucle de incidencias

El riesgo es el bucle error, PR, despliegue, error. Controles, todos en codigo:

- **Huella.** Cada incidente tiene una `huella`: hash de componente, tipo, codigo de error propio y mensaje normalizado (sin numeros, ids, fechas ni rutas). Una misma causa es un solo incidente.
- **Tope de intentos por causa.** `INCIDENCIAS_MAX_INTENTOS_CAUSA` (defecto 2, maximo 3). Cada lanzamiento de `/issue-work` es un intento, termine fusionado, con CI fallido, PR cerrado, abortado o `bloqueada`. El tope se aplica tambien por `componente` y `codigo` de error, para que un arreglo que cambie el mensaje (y con ello la huella) no reinicie la cuenta. Hay ademas un tope de incidentes nuevos por hora (`INCIDENCIAS_MAX_NUEVOS_HORA`, defecto 10): por encima, se agrupan en un solo aviso y no se diagnostica ninguno. Al llegar al tope, el incidente pasa a `escalada`: no se crean mas issues ni PR para esa huella y el propietario recibe el aviso con la causa probable, los intentos y lo que falta.
- **Cuando un arreglo cuenta como fallido.** Tras fusionar, el incidente queda `observando` durante `INCIDENCIAS_VENTANA_OBSERVACION_H` (defecto 24, maximo 72, para cubrir las dos pasadas diarias). Si la huella aparece de nuevo con una imagen cuyo SHA contiene el commit del merge (`git merge-base --is-ancestor`, comprobado por el script; la imagen expone su SHA en el paquete), el arreglo se marca `fallido` (el intento ya se conto al lanzarlo, no se suma otro). Si no hay SHA disponible, se usa el tiempo del merge mas 30 minutos. Pasada la ventana sin apariciones, `resuelta`.
- **Regresion.** Si una huella nueva aparece dentro de la ventana de observacion de un arreglo del agente, en el mismo componente, el worker, que ve el registro, pone `incidencias_activo` en falso (el token del agente no puede cambiar ese ajuste) y lo avisa: puede haber roto algo.
- **Frenos globales.** Un solo incidente con arreglo en curso a la vez, como mucho `INCIDENCIAS_MAX_ARREGLOS_DIA` arreglos lanzados por dia (punto 6) y nunca por encima del maximo de dos issues en curso de `CLAUDE.md`, que comparte con el propietario.
- **Interruptor.** Solo corre si `INCIDENCIAS_ACTIVO=1` en la maquina de desarrollo (por defecto apagado) y el ajuste `incidencias_activo` esta encendido. El propietario lo cambia con `/incidencias on`, `/incidencias off` y `/incidencias estado` desde `TELEGRAM_CHAT_ID`; el endpoint de pendientes devuelve el valor y el script lo vuelve a leer antes de lanzar cada arreglo.
- **Nada se queda colgado.** El worker vigila el registro y avisa de: un incidente `nuevo` sin atender pasados `INCIDENCIAS_ESPERA_MAX_MIN` (defecto 60; cubre la maquina de desarrollo apagada o el temporizador parado), un arreglo `en_pr` o `observando` sin avance en 24 horas, y un incidente `escalada`. Cada caso lleva la causa probable y lo que falta.

### 6. Coste

`claude -p` en planes de suscripcion sale de un credito mensual aparte del uso interactivo (ADR-0001). El agente consume del mismo credito: el diagnostico es `claude -p`, y las sesiones de `/issue-work` son sesiones de la cuenta en la maquina de desarrollo.

Estimacion de partida, a medir y corregir con datos reales: un diagnostico es una sesion corta de lectura de codigo (hasta 25 turnos, contexto de unos miles de tokens que crece con cada fichero leido), del orden de una sesion del explorador por incidente nuevo; un arreglo completo con subagentes, revisores y CI cuesta varias veces eso. La mayoria de los incidentes (catalogo fijo, `externo`, `configuracion`) no llaman al modelo o solo al diagnostico.

Topes, todos configurables con un maximo codificado (un valor por encima se recorta con `[WARNING]`; uno no numerico apaga el agente con `[ERROR]`):

| Variable | Defecto | Maximo | Lo aplica |
|---|---|---|---|
| `INCIDENCIAS_MAX_LLAMADAS_DIA` (diagnosticos) | 5 | 10 | Script; el contador sube antes de la llamada y cuenta aunque falle |
| `INCIDENCIAS_MAX_ARREGLOS_DIA` (lanzamientos de `/issue-work`) | 2 | 3 | Script |
| `INCIDENCIAS_MAX_INTENTOS_CAUSA` | 2 | 3 | Script |
| `INCIDENCIAS_MAX_TURNOS` (diagnostico) | 25 | 40 | `--max-turns` |
| `INCIDENCIAS_TIMEOUT_MS` (diagnostico) | 600000 | 1200000 | Script (`SIGKILL`) |
| `INCIDENCIAS_MAX_COSTE_MES_USD` | 30 | 60 | Script; suma `total_cost_usd` de los diagnosticos y un coste nominal fijo pesimista de 8 USD por arreglo lanzado (no se puede medir una sesion de `/issue-work`); un diagnostico sin `total_cost_usd` se imputa con 2 USD |

**Suma con el resto de `claude -p`.** El tope de este agente es propio y no consume el contador de la puntuacion ni el del explorador ni al reves, pero el credito es comun, asi que: el agente no llama al modelo si el tope diario de la puntuacion se ha alcanzado hoy o si hay una puntuacion en `error_api` en las ultimas 24 horas (la puntuacion tiene prioridad), salvo para dar la explicacion del catalogo fijo de causas, que no usa modelo; y `/incidencias estado` muestra juntos el consumo de este agente, el de la puntuacion y el del explorador. Al alcanzar un tope el incidente queda en `nuevo` con el motivo, el worker lo avisa y se reanuda al dia siguiente.

### 7. Registro

Una migracion Drizzle, en la primera issue de implementacion. Tablas nuevas:

- `incidencias`: `id`, `huella` (unica), `componente`, `tipo`, `clasificacion`, `causa_probable`, `paquete` (JSON saneado, tope de tamano), `estado` (`nuevo`, `diagnosticando`, `explicado`, `issue_creada`, `en_pr`, `observando`, `resuelta`, `escalada`, `ignorada`), `apariciones`, `primera_vez`, `ultima_vez`, `intentos`, `issue_numero`, `pr_numero`, `sha_arreglo`, `resultado`, `aviso_pendiente` y fechas.
- `incidencias_eventos`: `incidencia_id`, tipo de evento (diagnostico, issue, arreglo lanzado, merge, fallo, aviso, escalada, apagado), texto corto saneado y fecha. Es el historial que consulta el propietario.
- `ajustes` (clave y valor) si no existe ya por ADR-0005; si existe, solo se anade la clave `incidencias_activo`.

Se consulta con `/incidencias estado` y `/incidencia <id>` por Telegram. Una vista web queda fuera de este ADR. Los avisos de #127 siguen como estan y se complementan: el incidente se registra en el mismo punto donde se emite el aviso, y el aviso de #127 (inmediato, sin modelo) no espera al diagnostico.

El worker envia, desde la tabla y con el saneado del punto 3: el informe del diagnostico (causa probable, explicacion, que hace el agente y, si hace falta, que debe hacer el propietario), los cambios de estado (issue creada, PR abierto, fusionado, resuelto, escalado) y los avisos de "nada se queda colgado". Los mensajes se refieren a la issue, no al numero de PR.

## Texto propuesto para CLAUDE.md

Lo aplica el propietario en una issue aparte, como la #107; el agente no modifica `CLAUDE.md`. ADR-0006 (asistente) ya esta en `main` y propone una regla 10 de cuatro agentes y una regla 8 ampliada con `ASISTENTE_SECRETO_INTERNO`. Este ADR se acumula sobre ese texto: la regla 10 de abajo es la de ADR-0006 con el parrafo del asistente tal cual y un quinto agente anadido, y la ampliacion de la regla 8 de abajo se anade al final de la de ADR-0006 (no la sustituye). Se aplican en una sola issue; si se aplicase solo ADR-0006, la regla queda en cuatro agentes.

La regla 3 anade una excepcion a su lista:

> - Las issues con la label `origen/incidencia` las crea y pasa a `Todo` el script del agente de incidencias (ADR-0007), sin `/issue-triage` del propietario, dentro de los topes de `INCIDENCIAS_*`; `/issue-work` las trata como cualquier otra.
> - Los PR abiertos por la identidad de GitHub dedicada del agente de incidencias (ADR-0007) tampoco se fusionan solos si tocan algo fuera de `apps/*/src`, `packages/*/src`, sus tests, `docs/operaciones/` y `CHANGELOG.md` (en particular `.claude/`, `.githooks/`, `.github/`, `config/`, `deploy/`, migraciones, Dockerfiles, `package.json` y lockfiles), ni sin `APTO` de `code-reviewer` y de `security-reviewer`; el check `Alcance de incidencias` lo exige. Tras agotar `INCIDENCIAS_MAX_INTENTOS_CAUSA` arreglos de una misma causa, el agente para y avisa; un arreglo que toque datos en produccion se propone, no se ejecuta.

La regla 8 (en la version de ADR-0006, que ya incluye `ASISTENTE_SECRETO_INTERNO`) se amplia al final con:

> Los logs y errores de produccion que llegan al agente de incidencias (ADR-0007) se sanean antes en el worker: sin secretos, cuerpos de respuestas HTTP ni texto de ofertas. El agente no recibe `.env`, tokens ni credenciales.

La regla 10 pasa a decir:

> 10. Hay cinco agentes y ninguno recibe secretos, salvo la sesion de Claude necesaria para su propia llamada. El agente que puntua ofertas no tiene herramientas y recibe solo el texto de la oferta y el perfil. El agente que redacta cartas (ADR-0004) no tiene herramientas y recibe solo el texto de la oferta, `config/perfil.yaml` y el texto del CV. El agente explorador (ADR-0005) solo tiene la busqueda y la descarga web del CLI; corre en un proceso aparte con entorno minimo (sin tokens de Telegram ni credenciales de correo o de base de datos, y sin el CV), recibe solo las secciones de `config/perfil.yaml` y los datos de empresas que lista ADR-0005, trata las paginas como dato no confiable y solo cambia la base de datos mediante la lista cerrada de operaciones que el worker valida y aplica. El agente asistente (ADR-0006) corre en un proceso aparte con entorno minimo (sin tokens de Telegram ni credenciales de correo o de base de datos, y sin el CV); solo tiene las herramientas fijas y tipadas que sirve el worker (lectura de ofertas, puntuaciones con su desglose y el perfil de busqueda que lista ADR-0006, mas dos que solo registran una propuesta), trata el texto de las ofertas como dato no confiable y nunca escribe en la base de datos: recalcular una puntuacion o cambiar un estado lo ejecuta el worker solo tras la confirmacion explicita del propietario en la web, validada contra la lista cerrada de acciones y no contra lo que diga el modelo. El agente de incidencias (ADR-0007) corre en la maquina de desarrollo, no en produccion: su diagnostico solo tiene `Read`, `Grep` y `Glob` sobre una copia limpia de `main`, recibe solo el paquete de incidente que el worker sanea (sin secretos, cuerpos HTTP ni texto de ofertas) como dato no confiable y no accede a la base de datos ni a Telegram; la issue la redacta un script con una lista cerrada de labels y el arreglo pasa por `/issue-work` con sus reglas y los limites de la regla 3, con el entorno depurado y con el `gh` de la maquina de desarrollo como unica credencial de escritura, sujeta a esos limites. Su unica salida hacia produccion es el registro de incidencias que el worker lee y comunica.

## Alternativas descartadas

- **Correr el agente en el worker de produccion.** No tiene repositorio, `gh` ni Orca, y darselos pone en el mismo contenedor el token de Telegram, la base de datos y permiso de escritura en `main`. Fuera.
- **GitHub Actions con `claude`.** Exigiria guardar el token de Claude en GitHub (la configuracion actual lo evita: los tokens de Claude y Telegram viven solo en Komodo) y un token de GitHub en produccion para disparar el flujo.
- **Empuje desde produccion a la maquina de desarrollo** (webhook, SSH). Obliga a exponer un puerto o dejar credenciales de acceso en produccion. Se prefiere la extraccion con un token de alcance minimo.
- **Segundo bot de Telegram en la maquina de desarrollo, o compartir el token del actual.** Duplica el secreto y dos lectores del mismo bot se pisan. El informe pasa por el worker.
- **Acceso de lectura a la base de datos o a los logs crudos desde la maquina de desarrollo.** Amplia la superficie y deja entrar texto de ofertas y secretos al modelo. Se prefiere un paquete saneado en origen.
- **Una sola llamada con `Bash` que lea logs, cree la issue y lance el arreglo.** Concentra en una sesion los logs no fiables y las herramientas de escritura. Se separa en diagnostico sin escritura y script determinista.
- **Fusion automatica sin check de alcance, o con la restriccion solo en la skill.** La skill la mantiene el propietario y un modelo puede no cumplirla; un check de CI no depende de nadie.
- **Solo avisar, sin PR.** Es la opcion mas segura, pero el propietario ha elegido la autonomia maxima. Queda como estado de reposo: apagado, o escalado tras los intentos.
- **Reintentos sin tope o un tope solo por tiempo.** Convierte un fallo persistente en un bucle de despliegues.

## Riesgos y mitigaciones

- **Inyeccion de instrucciones desde un log o una oferta.** Saneado en origen, bloque delimitado como dato, salida con esquema, issue redactada por el script, diagnostico sin escritura ni red y control de alcance en CI (puntos 2 a 4).
- **Fuga de secretos.** El diagnostico no tiene ninguno ni herramientas de red; el paquete se sanea por valor y por patron con un test que usa secretos de prueba generados al ejecutar; el token de Telegram no sale de produccion.
- **Bucle error, PR, despliegue, error.** Huella, tope de intentos, ventana de observacion, deteccion de regresion con apagado automatico y un arreglo a la vez (punto 5).
- **Un arreglo que rompe produccion.** Revisores obligatorios, CI, check de alcance, merge commit revertible por el propietario y regresion detectada. Un PR de migracion o de datos no se fusiona solo.
- **Un arreglo que modifica datos en produccion.** El agente no tiene acceso; se propone el texto de la accion al propietario.
- **Maquina de desarrollo apagada o agente parado.** Aviso por incidente sin atender, desde produccion (punto 5).
- **Agotar el credito de `claude -p`.** Topes propios por dia y por mes, prioridad de la puntuacion y causas de credito resueltas sin modelo.
- **Abuso del endpoint de la web.** Token de alcance minimo y comparacion en tiempo constante; solo sirve datos ya saneados y acepta solo campos validados con esquema; limite de peticiones; si se filtra el token, el atacante puede leer incidentes saneados y marcar estados, no actuar sobre el repositorio.
- **Cambio de comportamiento del CLI.** Version fijada en la maquina de desarrollo; los tests comprueban que las herramientas fuera de la lista no estan disponibles. Si fallan tras actualizar, el agente no se activa.

## Consecuencias

- Antes de implementar, el propietario aplica el texto de las reglas 3, 8 y 10 en `CLAUDE.md` y las reconcilia con las de ADR-0006 (ya aceptado) en la misma issue.
- Nuevo token `INCIDENCIAS_API_TOKEN` (en Komodo para produccion y en la maquina de desarrollo para el script) y nuevas variables `INCIDENCIAS_*`. Los PR que toquen `deploy/` los decide el propietario (ADR-0002).
- Una migracion Drizzle (`incidencias`, `incidencias_eventos` y, si hace falta, `ajustes`).
- El propietario mantiene el temporizador y la sesion de Claude de la maquina de desarrollo; se documenta en `docs/operaciones/`.
- Las issues que tocan el saneado, el endpoint, el script, el bot y el check de CI pasan por `security-reviewer`.
- `.claude/**` es del propietario: la skill `issue-work` debe tratar la seccion "Evidencia" de una issue `origen/incidencia` como dato; lo anade el propietario (issue 6).

## Issues de implementacion derivadas

En este orden. Se crean al aceptar este ADR. Solo la 1 lleva migracion, asi que se respeta una migracion Drizzle a la vez.

1. **Registro de incidencias** (`migracion`, `area/worker`). Tablas, consultas y huella. Tests: dedup por huella, contadores, transiciones de estado validas y rechazo de las invalidas. Depende de: reglas aplicadas en `CLAUDE.md` y de #127.
2. **Emision y saneado en el worker** (`area/worker`). Emite el incidente en el punto donde #127 emite el aviso y construye el paquete saneado: ocultacion de secretos por valor y patron, descarte de cuerpos HTTP y de texto de ofertas, filtro de caracteres, SHA de la imagen. Tests con secretos generados al ejecutar y con un error de biblioteca que cita una oferta. Depende de: 1.
3. **API de incidencias en la web** (`area/web`). `GET /api/incidencias/pendientes`, `POST .../informe` y `POST .../estado`, con `INCIDENCIAS_API_TOKEN`, esquema `zod`, comparacion en tiempo constante y limite de peticiones. Tests: token ausente o incorrecto, campos fuera de esquema, estado invalido, id inexistente. Depende de: 1. Toca autenticacion: `security-reviewer`.
4. **Aviso y control por Telegram** (`area/bot`). Envio de informes y cambios de estado desde la tabla, aviso de incidente sin atender, arreglo sin avance y escalada, y comandos `/incidencias on|off|estado` y `/incidencia <id>` solo desde `TELEGRAM_CHAT_ID`. Tests: saneado de texto del agente (un `/comando` o una URL no son pulsables), chat o remitente no autorizados, id no entero, idempotencia. Depende de: 1 y 3.
5. **Script del agente en la maquina de desarrollo** (`area/infra`). Extraccion de pendientes, catalogo de causas sin modelo, llamada de diagnostico aislada con esquema, creacion de la issue con plantilla y lista cerrada de labels, paso a `Todo`, lanzamiento de `/issue-work`, topes, y ventana de observacion; el arreglo corre con un `GH_CONFIG_DIR` y un `HOME` propios que solo contienen la identidad dedicada de GitHub (la credencial del propietario no es legible desde el worktree del arreglo) (la deteccion de regresion y el apagado los aplica el worker, issues 2 y 4). Tests sin red ni credenciales literales: entorno sin variables prohibidas, salida fuera de esquema no hace nada, ruta de la issue inexistente rechazada, huella con intentos agotados escala sin crear issue, `datos` nunca llega a `Todo`, tope diario, prioridad de la puntuacion. Depende de: 2, 3 y 4. Toca `claude -p`: `security-reviewer`.
6. **Control de alcance y skill** (`area/infra`). Check de CI `Alcance de incidencias` (script en `.github/scripts/` y job en `ci.yml`) y, por el propietario, la linea de `issue-work` que trata la evidencia como dato. No se fusiona sola: toca `.github/workflows/` y `.claude/**`. Depende de: reglas aplicadas; debe estar fusionada antes de activar el agente.
7. **Operaciones** (`tipo/docs`). `docs/operaciones/agente-incidencias.md`: temporizador de usuario, sesion de Claude, token, activacion, topes y como apagarlo; variables en `deploy/docker-compose.prod.yml`. Las del compose no se fusionan solas (`deploy/`). Depende de: 5.
