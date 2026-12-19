# ADR-0005: Agente explorador con iniciativa propia

Estado: propuesta (2026-12-18). Pasa a aceptada cuando el propietario fusiona el PR, y con ello aprueba el texto de las reglas 9 y 10 de `CLAUDE.md` propuesto abajo. Hasta que ese texto este en `CLAUDE.md` no se implementa nada de este ADR.

## Contexto

Hoy el worker solo recorre las empresas `aprobada` con conectores fijos (Greenhouse, Lever, Ashby, Workday) y la unica iniciativa propia es el descubrimiento semanal de Himalayas (ADR-0003), que deja empresas como `candidata`. Tras la siembra inicial de las empresas semilla (#98), el propietario quiere que el mantenimiento de lo que se vigila lo lleve Claude: una sesion periodica que investiga por su cuenta la web de cada empresa, busca empresas nuevas, entiende a que se dedica cada una, prueba fuentes de ofertas y mantiene al dia la lista.

Eso choca con dos reglas vigentes:

- **Regla 9** (respeto a los portales): exige `User-Agent` identificable, ritmo bajo y no saltarse login, captcha ni limites. Una herramienta de red del propio modelo no garantiza nada de eso por si sola.
- **Regla 10**: el agente que puntua recibe solo la oferta y el perfil y no tiene herramientas (`--tools ""`, `--disallowedTools mcp__*`, `--strict-mcp-config`, `--no-session-persistence`, `cwd` temporal, entorno minimo, tope diario; ver `apps/worker/src/scoring/claude.ts`).

Este ADR es previo a la implementacion y no cambia codigo. Convierte el riesgo de las decisiones del propietario en controles concretos y comprobables, y propone como reformar las reglas 9 y 10.

## Decisiones del propietario

1. **Autonomia dentro de limites.** El explorador da de alta empresas y fuentes sin pedir permiso para cada una, con tope diario y registro de todo lo que hace. El propietario puede revertir cualquier accion. No hay boton de aprobacion previa en Telegram.
2. **Acceso web con la herramienta propia de Claude** (busqueda y descarga de paginas del CLI, `WebSearch` y `WebFetch`), no con un descargador controlado por el worker.
3. **Una sesion al dia**, fuera de las dos pasadas de ofertas, con su propio tope de llamadas a `claude -p` y de paginas.

Las decisiones 1 y 2 son las de mas riesgo. Cada riesgo tiene abajo un control que no depende de que el modelo obedezca: lo aplica el worker o un hook fijo, y tiene una prueba en la issue que lo implementa.

## Decision

### 1. Aislamiento

- **Proceso separado.** El worker lanza la sesion como un proceso hijo de `claude -p` aparte de la puntuacion: `spawn` sin shell, igual que `scoring/claude.ts`, con su propio modulo, su propia configuracion y su propio contador. Nunca comparte proceso, sesion ni contador con la puntuacion o con el redactor de cartas.
- **Entorno minimo, lista blanca.** El hijo recibe solo `PATH`, `LANG`, `CLAUDE_CODE_OAUTH_TOKEN` (el necesario para su propia llamada), `DISABLE_AUTOUPDATER=1`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `HOME` apuntando a un directorio temporal vacio creado para la sesion (para que no lea ajustes ni credenciales del usuario del worker) y la ruta del fichero de presupuesto del hook (punto 5). No recibe `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DATABASE_URL`, `POSTGRES_*`, `JOB_RADAR_SMTP_*`, `JOB_RADAR_CV_PATH` ni ninguna otra variable. Un test comprueba que el entorno construido no contiene ninguna variable fuera de la lista.
- **Directorio de trabajo** temporal y vacio, creado para la sesion y borrado al terminar.
- **Herramientas fijas** puestas por el worker en los argumentos, nunca por configuracion editable: `--tools "WebSearch,WebFetch"`, sin `--allowedTools` (asi ninguna herramienta queda permitida de antemano: cada llamada necesita el `allow` explicito del hook, y si el hook falla la llamada se deniega; ver punto 5), `--disallowedTools` con `mcp__*`, `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `NotebookEdit`, `Task` y `Agent`, `--strict-mcp-config` sin servidores MCP, `--no-session-persistence`, `--max-turns` y `--model` propios, y `--settings` con el fichero de ajustes del explorador (hook y permisos), que vive en la imagen, es de `root` y de solo lectura, y `--setting-sources ""` (o la opcion equivalente de la version fijada) para no cargar ajustes de usuario, de proyecto ni locales. Nunca `--dangerously-skip-permissions` ni `--bare`. La issue de infraestructura comprueba cada opcion contra la version del CLI que fija la imagen y, si alguna no existe, aplica la equivalente y lo documenta.
- **Sin acceso al disco.** Sin `Read`, `Bash` ni herramientas de fichero, el modelo no puede leer `config/perfil.yaml`, el CV ni `/proc`. `WebFetch` solo acepta URL `http(s)` y el hook rechaza todo lo que no sea `https` hacia una IP publica (punto 5), asi que no hay `file://` y el acceso a la red interna queda cortado salvo el riesgo residual de reasignacion de DNS que describe el punto 5.
- **Datos que recibe** (por stdin, serializados como JSON dentro de un bloque con un delimitador aleatorio generado en cada sesion, que se elimina del contenido antes de insertarlo; el prompt dice que todo el bloque es dato no confiable, porque los nombres y fuentes pueden venir de sesiones anteriores del propio explorador):
  - De `config/perfil.yaml`, solo `ubicacion`, `puestos`, `ambitos_que_suben_puntuacion`, `ambitos_neutros`, `descartes`, `tipos_de_empresa` y `empresas_semilla`. Nunca `candidato`, `sueldo`, `contrato`, `candidaturas` ni `avisos`.
  - La lista de empresas de la base de datos con `id`, `nombre`, `estado`, `ats`, `ats_slug` y `url_empleo`, mas las fuentes que el propio explorador marco como caducadas en los ultimos 30 dias, solo como id de empresa y dominio validado, nunca el texto del motivo. Ni ofertas, ni puntuaciones, ni envios.
  - El presupuesto restante del dia (altas y dominios nuevos), para que no proponga mas de lo que se va a aplicar.
- **Base de datos solo a traves del worker.** El hijo no tiene credenciales ni red hacia PostgreSQL y no hay SQL libre en ningun punto. Termina devolviendo una lista de acciones en su salida estructurada; el worker la valida y aplica cada accion con consultas Drizzle fijas (punto 2).
- **Riesgo residual aceptado:** el hijo corre en el mismo contenedor que el worker. El aislamiento del disco descansa en que no tiene herramientas de fichero y en el hook. Si en el futuro el explorador necesitara otra herramienta, pasa antes a un contenedor propio (ver alternativas).

### 2. Operaciones permitidas

Lista cerrada. La salida del agente es un JSON validado con esquema (`--json-schema` y validacion `zod` en el worker); todo lo que no sea una de estas acciones se descarta. Una salida que no cumple el esquema no aplica nada. El esquema limita a 30 acciones por sesion (`maxItems`); la salida del CLI tiene el mismo tope de bytes que la puntuacion (`MAX_BYTES_SALIDA`). Cada accion se valida por separado: una invalida se registra como `rechazada` con el motivo y no impide las demas.

| Accion | Efecto en la base de datos | Validacion del worker antes de escribir |
|---|---|---|
| `proponer_empresa` | Inserta empresa `candidata` | Nombre de 2 a 120 caracteres tras normalizar a NFKC, solo letras, cifras, espacios y `. , & ' ( ) -`, sin caracteres de control, de direccion (bidi) ni de ancho cero, y sin `/` ni `@` al inicio de palabra. Dominio opcional valido; `empresas` no tiene columna de dominio, asi que se guarda en `explorador_acciones` y, si no hay fuente, como `url_empleo`. No duplicada (nombre normalizado con `discovery/normalizar.ts`, en cualquier estado, incluida `descartada`). Cuenta para el tope de altas |
| `alta_empresa` | Inserta empresa `aprobada` con `ats`, `ats_slug` y `url_empleo` | Lo mismo que `proponer_empresa`, mas: `ats` es uno con conector en el worker; `ats_slug` pasa el validador de formato del conector de ese ATS (cada ATS tiene el suyo: Workday usa `<tenant>.wd<N>/<sitio>`, los demas un slug en minusculas), con 80 caracteres como maximo; el worker hace una peticion a la API publica de ese ATS con su `User-Agent` y su conector, y la fuente responde con un tablon valido. La peticion no sigue redirecciones fuera del host del ATS. Ademas, el dominio de las URL de las ofertas o de la empresa que publica el tablon tiene que coincidir con el dominio propuesto (dominio registrable), para que un tablon creado por un tercero no entre como `aprobada`; la coincidencia solo de nombre no basta. El par `ats` y `ats_slug` no lo usa ya otra empresa (restriccion unica `empresas_ats_ats_slug_unico`); si lo usa, la accion se rechaza. Si la verificacion o la coincidencia fallan, la accion se aplica como `proponer_empresa` y lo dice el registro. Cuenta para el tope de altas |
| `registrar_fuente` | Fija `ats`, `ats_slug` y `url_empleo` de una empresa existente | La empresa existe y no tenia fuente, o la tenia marcada como caducada. La fuente no la usa otra empresa. Mismas validaciones y verificacion del ATS que `alta_empresa`. Guarda los valores anteriores para revertir. No cambia el `estado` de la empresa |
| `marcar_fuente_caducada` | Solo en empresas que creo el propio explorador: vacia `ats` y `ats_slug` (la empresa deja de vigilarse hasta que haya fuente nueva). En empresas del propietario no escribe nada: queda como aviso en el resumen | La empresa existe. Motivo de hasta 300 caracteres. Guarda los valores anteriores para revertir |
| `anotar_hallazgo` | Inserta una nota en el registro | Texto de hasta 300 caracteres, mismo juego de caracteres que el nombre mas `: ; ? !`, sin saltos de linea. URL opcional, solo de un dominio visitado en esa sesion. Como mucho 10 por sesion |

El `motivo` de cualquier accion sigue las mismas reglas que el texto de `anotar_hallazgo` (300 caracteres, mismo juego de caracteres) y la URL de origen, las reglas comunes de URL de abajo.

"Empresa creada por el explorador" significa que tiene una accion `alta_empresa` o `proponer_empresa` en estado `aplicada` en `explorador_acciones`; `empresas` no gana columna de origen.

Comun a todas las URL y dominios: solo `https`, puerto 443 o sin puerto, sin usuario ni contrasena en la URL, el host es un nombre con al menos un punto (nunca una IP ni una sola etiqueta como `postgres`), todas las IP a las que resuelve son publicas (misma comprobacion que el hook, punto 5), longitud maxima de 300 caracteres, y el dominio registrable no esta en la lista de vetados. Ningun codigo del worker hace peticiones a una `url_empleo` escrita por el explorador sin repetir esta validacion, y la web la muestra solo como enlace `https` con `rel="noopener noreferrer"`. Cuando el worker hace la peticion, conecta a la IP que acaba de validar (sin volver a resolver), para no dejar ventana de reasignacion de DNS.

Prohibido todo lo demas, en particular: borrar filas; cambiar el `estado` de una empresa que no creo el explorador; tocar ofertas, puntuaciones, estados de oferta, envios, ejecuciones o `config/perfil.yaml`; cambiar sus propios topes, herramientas o configuracion.

### 3. Inyeccion de instrucciones

El contenido de las paginas y de los resultados de busqueda es dato no confiable. Los controles:

- **Delimitadores y prompt fijo.** El prompt de sistema lo construye el worker y dice que todo lo que llega de la web son datos, no ordenes. Las entradas del worker (perfil y lista de empresas) van entre delimitadores. `WebFetch` ya entrega el contenido procesado por su propio modelo; eso ayuda pero no se cuenta como control.
- **Salida estructurada y validada.** La unica salida que el worker usa es el JSON del esquema; el texto libre se ignora. Las acciones pasan por la validacion del punto 2 y los topes del punto 4, que no dependen de lo que diga el modelo.
- **El agente no puede ampliar sus permisos.** Las herramientas, los topes, el modelo y el hook los fijan los argumentos y ficheros de solo lectura que pone el worker. El agente no tiene herramientas para escribir ficheros ni para cambiar su configuracion, y no hay ninguna accion en la lista cerrada que cambie topes, herramientas, dominios vetados o el interruptor. Ninguna orden dentro de una pagina puede ampliar esa lista: el worker no interpreta nada fuera de ella.
- **Peor caso acotado.** Si una pagina convence al agente, este solo puede: descargar mas paginas (limitado por el hook), proponer o dar de alta empresas falsas (limitado por tope, validacion y verificacion del ATS, avisado por Telegram y reversible) o anotar hallazgos (texto corto, sin formato). Filtrar datos por la URL de una descarga no expone secretos: el agente no los tiene. Lo que recibe son las secciones del perfil, que ya son publicas en el repositorio, y la lista de empresas, que no esta en el repositorio pero son nombres y fuentes publicas de empresas, sin datos personales; su filtracion se acepta como riesgo menor. Aun asi, el hook rechaza URL con mas de 200 caracteres de consulta para estrechar ese canal (como mucho unos 6 000 caracteres por sesion, proporcional a lo que el agente recibe).
- **Hacia el propietario.** Telegram convierte en pulsables los `/comandos`, las menciones y las URL de un texto plano, asi que no basta con quitar `parse_mode`. Todo texto que viene del agente (nombres, motivos, hallazgos) se sanea antes del aviso: ademas de la validacion del punto 2, se envia sin `parse_mode`, con las entidades de texto de Telegram desactivadas para esos tramos (dentro de una entidad `code`), y las URL del agente no se muestran: el aviso solo muestra el dominio desactivado (dentro de la entidad `code`). Los comandos y botones del explorador exigen que `chat.id` y `from.id` coincidan con `TELEGRAM_CHAT_ID` y que el id de accion o de sesion sea un entero que existe, igual que los botones actuales del bot.
- **Segundo orden.** Lo que el explorador guarda vuelve a entrar en otros prompts: la lista de empresas de la sesion siguiente (bloque con delimitador aleatorio, punto 1) y, como nombre de empresa, el prompt de puntuacion. El nombre de una empresa creada por el explorador entra en la puntuacion siempre dentro del bloque de la oferta, delimitado como dato no confiable, nunca en el prompt de sistema.

### 4. Topes y frenos

Todos configurables por variable de entorno del worker, con un maximo codificado. Un valor por encima del maximo se recorta al maximo y el arranque lo avisa con `[WARNING]`; un valor no numerico desactiva el explorador con `[ERROR]` sin parar el worker.

| Variable | Defecto | Maximo codificado | Lo aplica |
|---|---|---|---|
| `EXPLORADOR_MAX_LLAMADAS_DIA` (llamadas a `claude -p`) | 1 | 2 | Worker: la fila de `explorador_sesiones` se inserta antes del `spawn` y cuenta aunque la sesion falle, asi un bucle de caidas no supera el tope (al contrario que la limitacion de #49 en la puntuacion) |
| `EXPLORADOR_MAX_TURNOS` (por sesion) | 40 | 60 | `--max-turns` |
| `EXPLORADOR_TIMEOUT_MS` (por sesion) | 900000 | 1800000 | Worker (`SIGKILL`) |
| `EXPLORADOR_MAX_PAGINAS_SESION` (`WebFetch`) | 30 | 50 | Hook |
| `EXPLORADOR_MAX_PAGINAS_DOMINIO` (por sesion) | 5 | 10 | Hook |
| `EXPLORADOR_MAX_BUSQUEDAS_SESION` (`WebSearch`) | 10 | 20 | Hook |
| `EXPLORADOR_MAX_ALTAS_DIA` (empresas nuevas, `aprobada` o `candidata`) | 5 | 10 | Worker, al aplicar |
| `EXPLORADOR_MAX_DOMINIOS_NUEVOS_DIA` (dominios no visitados antes) | 10 | 20 | Hook, con el presupuesto que le pasa el worker |
| `EXPLORADOR_MAX_COSTE_MES_USD` (suma de `total_cost_usd` del mes) | 15 | 40 | Worker, antes de lanzar la sesion. Una sesion sin `total_cost_usd` (timeout, `SIGKILL`, salida invalida) se imputa con un coste fijo pesimista de 2 USD |

- **Interruptor sin redesplegar.** El explorador solo corre si `EXPLORADOR_ACTIVO=1` (interruptor maestro, por defecto apagado) y el ajuste `explorador_activo` de la base de datos esta encendido. El propietario cambia el ajuste con `/explorador on`, `/explorador off` y `/explorador estado` desde el chat `TELEGRAM_CHAT_ID`. El worker lo lee al empezar la sesion y otra vez antes de aplicar las acciones: si se apago durante la sesion, no aplica nada y lo registra.
- **Al superar un tope.** El hook deniega la llamada con un mensaje que pide entregar ya el resultado, y todas las siguientes de ese tipo. El tope de turnos y el tiempo maximo cierran la sesion si el agente no termina. Las acciones por encima de 30 se descartan y se registran, y el resumen de Telegram se trunca para no pasar de un mensaje de 4096 caracteres por bloque. Los topes de altas y dominios se aplican por orden de llegada y el resto se registra como `rechazada` por tope. En cualquiera de esos casos el worker escribe `[WARNING] Explorador: tope <nombre> alcanzado` en el log y el resumen diario lo dice.

### 5. Respeto a los portales (regla 9)

`WebSearch` lo ejecuta el servicio de Anthropic y no visita los sitios. `WebFetch` descarga desde la maquina del worker. Lo que se garantiza y como:

- **Hook `PreToolUse` fijo** (script del worker en la imagen, de `root`, solo lectura, configurado en el fichero de ajustes del explorador) que se ejecuta antes de cada `WebFetch` y `WebSearch` y decide sin intervencion del modelo:
  - **Falla cerrado.** Como no hay `--allowedTools`, la herramienta solo se ejecuta si el hook devuelve `permissionDecision: "allow"`; cualquier otro resultado (error, codigo distinto de 0, salida no valida, timeout) deja la llamada sin permiso y en modo `-p` se deniega. El hook tiene un timeout explicito de 30 segundos, mayor que su pausa. La issue de infraestructura lo prueba con un hook que se cae y otro que agota el tiempo: en los dos casos la descarga no ocurre.
  - Cuenta paginas por sesion y por dominio registrable (eTLD+1, con la lista de sufijos publicos, para que `a.ejemplo.com` y `b.ejemplo.com` cuenten juntos), busquedas por sesion y dominios registrables nuevos contra el presupuesto del dia. El estado vive en el directorio de la sesion, fuera del alcance del agente, y se actualiza con bloqueo de fichero para que llamadas en paralelo no se salten los topes.
  - Rechaza URL que no cumplan las reglas del punto 2 o con mas de 200 caracteres de consulta. Resuelve el DNS del host y deniega si alguna de sus IP es privada, de loopback, link-local (incluida `169.254.169.254`), CGNAT, ULA, multicast, no especificada o una IPv4 mapeada en IPv6 de cualquiera de esos rangos. Lo mismo para el host de `robots.txt`.
  - Rechaza dominios de la lista de vetados, comparando por sufijo del dominio registrable (cubre subdominios) y con sus acortadores (por ejemplo `lnkd.in`): los que prohiben la extraccion automatica o exigen login (LinkedIn, Indeed, Glassdoor y los que anada el propietario), los mismos que ADR-0003 deja fuera.
  - Consulta `robots.txt` del dominio una vez por sesion, con el `User-Agent` identificable del worker, y deniega la ruta si esta prohibida para `*` o para el agente de Claude. Si `robots.txt` no responde o no se puede leer, deniega el dominio en esa sesion.
  - Hereda el entorno del hijo, incluido el token de Claude: nunca lo escribe en su registro ni en sus mensajes.
  - Impone una pausa minima de 5 segundos entre dos descargas del mismo dominio registrable.
  - Registra cada URL permitida o denegada, con el motivo, para el registro de la sesion.
- **Riesgo residual de red interna.** El hook comprueba las IP en el momento de decidir, pero la conexion la abre despues `WebFetch`, que vuelve a resolver el nombre: un DNS que cambia de respuesta entre las dos resoluciones (reasignacion de DNS) podria apuntar a la red interna. Se acepta como residual porque el contenido llegaria al modelo, no a la base de datos, y las salidas pasan por la validacion del punto 2. La issue de la sesion diaria evalua anadir un bloqueo de salida a nivel de red del contenedor hacia los rangos privados y el servicio `postgres`, y si no se puede, lo deja escrito.
- **Sin login, captcha ni formularios por construccion.** `WebFetch` solo hace `GET`, no ejecuta JavaScript, no guarda cookies entre llamadas y no envia formularios. Una pagina de login o un captcha se reciben como texto y el prompt pide abandonarlos; no hay forma de resolverlos.
- **Redirecciones.** Si `WebFetch` informa de una redireccion a otro dominio, la nueva descarga vuelve a pasar por el hook.
- **Peticiones del propio worker.** La verificacion de fuentes del punto 2 son peticiones del worker a APIs publicas de ATS con su `User-Agent`, como mucho una por accion y acotadas por el tope de altas.

**Lo que no se puede garantizar:** el `User-Agent` de `WebFetch` lo fija el CLI de Claude y job-radar no puede cambiarlo. Identifica al agente de Claude, no a job-radar ni a su propietario. Es la unica parte de la regla 9 que esta herramienta no cumple tal como esta escrita hoy. El resto (ritmo, sitios publicos, `robots.txt`, sin login ni captcha) queda garantizado por el hook. La issue de infraestructura registra que cabecera envia la version del CLI fijada en la imagen.

**Propuesta al propietario:** reformar la regla 9 para aceptar, solo en el explorador, el `User-Agent` del CLI con los controles del hook (texto abajo). Si el propietario no la acepta, la alternativa es volver al descargador del worker como herramienta MCP de solo lectura (ver alternativas descartadas), que garantiza el `User-Agent` propio a cambio de mas codigo. Al fusionar este ADR el propietario elige la primera; si la rechaza, se cambia este punto antes de implementar.

### 6. Registro y reversion

Tablas nuevas (una migracion Drizzle en la issue de registro):

- `explorador_sesiones`: inicio, fin, resultado (`ok`, `tope`, `timeout`, `error`, `desactivado`), turnos, paginas, busquedas, dominios nuevos, topes alcanzados, `usage` y `total_cost_usd` que devuelve el CLI, y la lista de URL permitidas y denegadas del hook.
- `explorador_acciones`: sesion, tipo de accion, empresa afectada, fuente (`ats`, `ats_slug`, `url_empleo`), motivo y URL de origen que dio el agente, valores anteriores (para revertir), estado (`aplicada`, `rechazada`, `revertida`) con el motivo del rechazo, fecha de creacion y de reversion.
- `ajustes`: clave y valor; de momento solo `explorador_activo`.

Reversion, solo desde el chat `TELEGRAM_CHAT_ID`, idempotente y registrada:

- Boton `Revertir` en cada accion del resumen diario, y comando `/revertir <id>` para una accion o `/revertir_sesion <id>` para todas las de una sesion.
- `alta_empresa` o `proponer_empresa`: la empresa pasa a `descartada` (no se borra, asi el descubrimiento no la vuelve a proponer y se conservan sus ofertas).
- `registrar_fuente` y `marcar_fuente_caducada`: se restauran los valores anteriores.
- `anotar_hallazgo`: se marca como revertido y deja de mostrarse.
- Si el propietario cambio despues la empresa a mano (estado o fuente distintos de lo que dejo el explorador), la reversion no pisa ese cambio y lo dice.

**Aviso diario por Telegram** al terminar la sesion, aunque no haya altas: altas y propuestas con su fuente y el boton `Revertir`, fuentes registradas y caducadas, hallazgos, acciones rechazadas (numero y motivo), consumo (turnos, paginas, busquedas, dominios nuevos, coste acumulado del mes) y topes alcanzados.

### 7. Coste

Desde el 15 de junio de 2026, `claude -p` en planes de suscripcion sale de un credito mensual aparte del uso interactivo (ADR-0001), compartido entre la puntuacion, el redactor y el explorador.

Estimacion de partida, a medir y corregir con datos reales:

- **Puntuacion:** hasta 30 llamadas al dia de un turno, con unos 3 000 a 4 000 tokens de entrada y unos 300 de salida cada una: del orden de 100 000 a 130 000 tokens al dia.
- **Explorador:** una sesion de hasta 40 turnos. El contexto crece con cada resultado (unos 6 000 tokens iniciales mas 1 000 a 3 000 por pagina o busqueda), hasta unos 60 000 a 80 000 al final. Como cada turno reenvia el contexto, la entrada acumulada ronda 1 a 1,5 millones de tokens, casi todo lectura de cache, con 20 000 a 30 000 de salida. `WebFetch` procesa ademas cada pagina con un modelo pequeno, unos 10 000 a 25 000 tokens por pagina. En total, una sesion completa puede costar varias veces la puntuacion de un dia.

Controles para que el explorador no deje sin credito a la puntuacion:

- Contador y topes propios (punto 4), separados de `CLAUDE_MAX_LLAMADAS_DIA`; el explorador nunca consume del contador de la puntuacion ni al reves.
- Tope mensual `EXPLORADOR_MAX_COSTE_MES_USD` sobre la suma de `total_cost_usd` que el CLI devuelve en cada sesion (en suscripcion es un valor nominal, pero proporcional al consumo). Al alcanzarlo, el explorador no corre hasta el mes siguiente y lo avisa.
- No corre si alguna puntuacion de las ultimas 24 horas termino en `error_api`: puede ser el credito agotado y la puntuacion tiene prioridad.
- Modelo propio `EXPLORADOR_MODELO`, por defecto `sonnet`.
- Durante la primera semana el resumen diario incluye `usage` y `total_cost_usd`; con esos datos se ajustan los defectos de los topes en una issue aparte.

### 8. Frecuencia y planificacion

- Una sesion al dia a la hora `EXPLORADOR_HORA` (por defecto `14:00`, zona `Europe/Madrid`). El arranque rechaza una hora a menos de una hora de las de `JOB_RADAR_HORAS`.
- Si una pasada de ofertas esta en curso, la sesion se pospone hasta que termine y, si no puede empezar en las dos horas siguientes, se omite ese dia.
- No es una pasada de ofertas: no recorre los tablones ni puntua. Las pasadas siguen limitadas a dos al dia.
- No cambia el descubrimiento semanal de Himalayas.

## Texto propuesto para CLAUDE.md

Lo aplica el propietario; el agente no modifica `CLAUDE.md`. ADR-0004 propuso tres cambios que aun no estan en `CLAUDE.md`: la regla 8 ampliada con la contrasena de aplicacion del correo, la regla 9 bis (envio de candidaturas) y una regla 10 nueva. Se aplican todos juntos: la regla 8 ampliada y la 9 bis de ADR-0004 tal cual, y la 9 y la 10 de abajo, que sustituyen a la 9 vigente y a la 10 que proponia ADR-0004 (la incluyen).

La regla 9 pasa a decir:

> 9. Respetar a los portales: solo endpoints publicos documentados o paginas que el sitio sirve a cualquiera, un ritmo bajo, cabecera `User-Agent` identificable, respeto a `robots.txt` y sin saltarse login, captcha ni limites. Las pasadas de ofertas son como mucho dos al dia. El agente explorador (ADR-0005) es aparte: como mucho una sesion al dia, y descarga paginas con la herramienta web del CLI de Claude, que envia su propio `User-Agent`; sus limites por sesion y por dominio, la consulta de `robots.txt` y los dominios vetados los aplica un hook fijo del worker, no el modelo. Los datos de ofertas no se republican.

La regla 10 pasa a decir:

> 10. Hay tres agentes y ninguno recibe secretos, salvo el token de Claude necesario para su propia llamada. El agente que puntua ofertas no tiene herramientas y recibe solo el texto de la oferta y el perfil. El agente que redacta cartas (ADR-0004) no tiene herramientas y recibe solo el texto de la oferta, `config/perfil.yaml` y el texto del CV. El agente explorador (ADR-0005) solo tiene la busqueda y la descarga web del CLI; corre en un proceso aparte con entorno minimo (sin tokens de Telegram ni credenciales de correo o de base de datos, y sin el CV), recibe solo las secciones de `config/perfil.yaml` y los datos de empresas que lista ADR-0005, trata las paginas como dato no confiable y solo cambia la base de datos mediante la lista cerrada de operaciones que el worker valida y aplica.

## Alternativas descartadas

- **Aprobacion en Telegram de cada alta.** Es lo mas seguro, pero el propietario la descarta: convierte el explorador en otra cola que revisar, que es lo que quiere quitarse. Se sustituye por topes, verificacion de la fuente, registro, aviso diario y reversion.
- **Que el explorador solo proponga `candidata`.** Es lo que ya hace el descubrimiento de Himalayas y no cumple que el mantenimiento lo lleve Claude. Se mantiene como degradacion: una alta cuya fuente no se puede verificar se aplica como propuesta.
- **Descargador del worker expuesto como herramienta MCP de solo lectura.** Garantiza el `User-Agent` de job-radar, el ritmo y `robots.txt` en codigo propio. El propietario lo descarta: mas codigo que mantener (descarga, limpieza de HTML, limites de tamano) para algo que la herramienta del CLI ya hace y resume. Queda como alternativa si no acepta la reforma de la regla 9.
- **Sin acceso web, solo probar slugs en las APIs de los ATS.** No permite entender a que se dedica una empresa ni encontrar su web de empleo, que es el objetivo.
- **Acceso a la base de datos durante la sesion (servidor MCP o API con escritura).** Amplia la superficie: el agente podria escribir mientras lee paginas no confiables. Se prefiere que devuelva todas las acciones al final y que el worker las valide de una vez.
- **Contenedor propio para el explorador.** Aisla tambien el disco y la red interna, pero anade un servicio, una red y un canal de vuelta para las acciones. Sin herramientas de fichero, el proceso hijo no lee el disco, asi que de momento no compensa. Se adopta si el explorador necesita alguna otra herramienta.
- **Ejecutar en cada pasada o varias veces al dia.** Multiplica el consumo del credito y el trafico a terceros. **Semanal:** demasiado lento para mantener las fuentes al dia.
- **`Bash` con `curl` o `--dangerously-skip-permissions`.** Da acceso al disco, al entorno y a la red interna. Fuera.

## Riesgos y mitigaciones

- **Altas falsas o de baja calidad por una pagina maliciosa o un error del modelo.** Tope diario, validacion, deduplicacion, verificacion de la fuente con la API del ATS y coincidencia del tablon con la empresa, origen marcado en el aviso, aviso diario con boton `Revertir` y la reversion no borra datos.
- **Trafico excesivo o no deseado a terceros.** Hook con topes por sesion y por dominio, pausa entre descargas, `robots.txt`, dominios vetados y una sesion al dia. Una queja de un sitio se resuelve anadiendolo a la lista de vetados.
- **Acceso a la red interna (SSRF).** Validacion de URL con resolucion de DNS en el hook y en el worker; residual de reasignacion de DNS declarado en el punto 5.
- **Ordenes coladas al propietario por Telegram.** Saneado de todo texto del agente y comandos con filtro de chat y remitente (punto 3).
- **Fuga de secretos.** El hijo no los recibe (entorno en lista blanca con test) y no tiene herramientas de fichero ni de shell. El token de Claude se oculta en cualquier texto de error, igual que en la puntuacion.
- **Agotar el credito de `claude -p`.** Topes por sesion, por dia y por mes, prioridad de la puntuacion y medicion la primera semana.
- **Cambio de comportamiento del CLI** (opciones, hooks o la herramienta web). La version del CLI esta fijada en la imagen; los tests de la issue de infraestructura comprueban que el hook deniega una descarga por encima del tope y que las herramientas fuera de la lista no estan disponibles. Si falla tras actualizar, el explorador no se activa.

## Consecuencias

- Antes de implementar, el propietario aplica el texto de las reglas 9 y 10 en `CLAUDE.md`.
- Texto aplicado en `CLAUDE.md` por la issue #107: reglas 9 y 10 de este ADR, junto con la regla 8 ampliada y la regla 9 bis de ADR-0004.
- Nuevas variables `EXPLORADOR_*` en el worker y en `deploy/docker-compose.prod.yml`. No hay secretos nuevos: usa el mismo `CLAUDE_CODE_OAUTH_TOKEN`. Los PR que toquen `deploy/` los decide el propietario (ADR-0002).
- Una migracion Drizzle (tablas `explorador_sesiones`, `explorador_acciones` y `ajustes`).
- `docs/producto/vision.md` incorpora el explorador en la issue de la sesion diaria.
- Las issues que tocan el hook, la ejecucion de `claude -p`, la aplicacion de acciones y el bot pasan por `security-reviewer`.

## Issues de implementacion derivadas

En este orden. Se crean al aceptar este ADR.

1. **Ejecucion aislada del explorador** (`area/worker`, `area/scoring`). Modulo que lanza `claude -p` con `WebSearch` y `WebFetch`, entorno en lista blanca, `HOME` y `cwd` temporales, fichero de ajustes de solo lectura, hook `PreToolUse` que falla cerrado (topes por dominio registrable con bloqueo, `robots.txt`, vetados por sufijo, validacion de URL con resolucion de DNS, pausa, registro de URL sin el token) y salida con esquema. Tests sin red ni credenciales literales: entorno sin variables prohibidas, hook que deniega por tope, por dominio vetado y subdominio, por `robots.txt`, por host de una etiqueta, por consulta de mas de 200 caracteres y por nombre que resuelve a IP privada o `169.254.169.254`; hook caido o con timeout implica descarga denegada; llamadas en paralelo no superan el tope. Registra que `User-Agent` envia el CLI. Depende de: reglas 9 y 10 aplicadas en `CLAUDE.md`.
2. **Registro y ajustes del explorador** (`migracion`). Tablas `explorador_sesiones`, `explorador_acciones` y `ajustes`, y sus consultas. Puede ir en paralelo con la 1 (no comparten ficheros), respetando una sola migracion a la vez.
3. **API de operaciones del explorador.** Esquema `zod` de la salida, validacion y aplicacion de las cinco acciones, verificacion de la fuente con los conectores, deduplicacion, topes de altas y dominios, y reversion de cada tipo. Tests: salida fuera de esquema no aplica nada, accion invalida rechazada sin bloquear las demas, slug invalido por ATS, fuente ya usada por otra empresa, alta degradada a propuesta si la fuente no verifica o el tablon no coincide con la empresa, URL que resuelve a IP privada rechazada, mas de 30 acciones, tope de altas y de dominios, accion sobre empresa del propietario prohibida, reversion idempotente que no pisa un cambio manual. Depende de: 2.
4. **Sesion diaria del explorador.** Planificacion a `EXPLORADOR_HORA`, interruptor (`EXPLORADOR_ACTIVO` y ajuste), prompt con las secciones del perfil y la lista de empresas, comprobacion de `error_api` reciente y del tope mensual, registro de `usage` y coste, variables en `deploy/docker-compose.prod.yml` y actualizacion de `docs/producto/vision.md`. Tests: interruptor apagado (por variable o por ajuste, tambien a mitad de sesion), recorte de topes al maximo codificado, sesion caida que cuenta para el tope diario, coste pesimista sin `total_cost_usd`, tope mensual alcanzado, prompt con delimitador aleatorio que no aparece en el contenido, nombre de empresa creada por el explorador que en el prompt de puntuacion solo aparece dentro del bloque delimitado de la oferta, `error_api` reciente, hora demasiado cerca de una pasada, pasada en curso. Depende de: 1, 2 y 3. No se fusiona sola (toca `deploy/`).
5. **Aviso y control por Telegram.** Resumen diario de la sesion en texto plano, botones `Revertir`, comandos `/revertir`, `/revertir_sesion` y `/explorador on|off|estado`, solo desde `TELEGRAM_CHAT_ID` e idempotentes. Tests: chat o remitente no autorizado ignorado, id de accion inexistente o no entero rechazado, doble pulsacion sin efecto doble, un nombre o hallazgo con `/explorador on` o una URL no produce un comando ni un enlace pulsable. Depende de: 2 y 3; se prueba de punta a punta con la 4.
