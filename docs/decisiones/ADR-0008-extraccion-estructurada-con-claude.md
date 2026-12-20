# ADR-0008: Extraccion estructurada de ofertas con Claude

Estado: propuesta (2026-12-20). Pasa a aceptada cuando el propietario fusiona el PR y elige si aplica la actualizacion propuesta de la regla 10 de `CLAUDE.md` (y confirma el diseno de una llamada frente a dos).

## Contexto

Hoy el worker descarga las ofertas con los conectores de cada ATS, las inserta en bruto en `ofertas` (`guardarOferta` en `apps/worker/src/run.ts`) y despues ejecuta `puntuarCandidatas`:

1. `evaluarOferta` (`apps/worker/src/scoring/reglas.ts`) aplica filtros duros por codigo sobre titulo, `ubicacion` y `sueldo` en bruto.
2. Las ofertas que pasan el filtro llaman a `claude -p` (`puntuarLote` en `apps/worker/src/scoring/claude.ts` y `ESQUEMA_SALIDA_JSON` en `apps/worker/src/scoring/prompt.ts`), que devuelve siete clasificaciones cualitativas (`puesto`, `aprendizaje`, `tipo_empresa`, `contrato`, `idioma`, `region_contratacion`, `huso_horario`), `motivos`, `veredicto`, `motivo_veredicto` y `resumen`.
3. `calcularPuntuacion` (`apps/worker/src/scoring/baremo.ts`) combina esa clasificacion con cuatro variables calculadas por codigo a partir de listas y expresiones regulares: `ubicacion` (`apps/worker/src/scoring/ubicacion.ts` con `ubicacion.zonas` de `config/perfil.yaml`), `sueldo` (solo rango `min-max MON/periodo` del ATS; Workday no publica campo estructurado), `experiencia` (expresion regular +/- 40 caracteres alrededor de `experiencia`/`experience`) y `ambitos` (palabras clave sobre titulo y texto). Ademas, `packages/db/src/modalidad.ts` (`detectarModalidad`) deduce la modalidad por listas de palabras.

Este enfoque presenta fallos recurrentes en produccion:

- **Listas de ubicacion incompletas (#162):** en la oferta 73 (Airbus, `"Getafe"`), el codigo clasifico la ubicacion como `desconocida` (factor 0,4; 8 puntos) mientras el propio motivo de Claude decia `"Getafe (Madrid) implica mudanza"`. Ampliar listas de municipios espanoles y europeos es mantenimiento continuo que siempre deja huecos.
- **Sueldos y experiencia en prosa:** cuando el sueldo viene redactado en el cuerpo de la oferta (o sin formato `min-max MON`) se trata como `sin dato`; la expresion regular de experiencia confunde anos de trayectoria de la empresa con experiencia pedida o no detecta redacciones distintas.
- **Ausencia de datos estructurados consultables:** los requisitos obligatorios, los deseables y los idiomas exigidos no se extraen a columnas propias, lo que impide filtrar en SQL en `/ofertas`, mostrar una ficha estructurada fiable o calibrar variable a variable en #163.

El propietario quiere que los conectores sigan siendo codigo determinista que descarga la oferta en crudo, que Claude lea el texto completo y extraiga los campos estructurados **antes de guardarla estructurada** (conservando siempre el texto original para poder repetir la extraccion sin volver a descargar), y que el backend valide con esquema, inserte y aplique los filtros y el baremo de forma determinista. Todo ello respetando el tope diario `CLAUDE_MAX_LLAMADAS_DIA` (subido a 60 en #159, compartido con el asistente de ADR-0006 que reserva 10 llamadas), la regla 9 (pasadas <= 2/dia con ritmo bajo) y la regla 10 de `CLAUDE.md` (agente sin herramientas y oferta como dato no confiable).

Este ADR es solo documentacion y no modifica codigo ni `config/perfil.yaml`; una issue posterior llevara la unica migracion Drizzle necesaria.

## Decision

### 1. Flujo de entrada y decision con numeros: una llamada frente a dos

El flujo planteado inicialmente por el propietario separa el proceso en cuatro pasos: (1) el conector descarga la oferta en crudo, (2) llamada 1 a Claude para extraer los campos estructurados antes de guardar, (3) el worker valida e inserta en la base de datos, y (4) llamada 2 a Claude para valorar la oferta ya estructurada.

Se evalua ese flujo de **dos llamadas** frente a la alternativa de **una sola llamada** que devuelve en un unico JSON dos bloques independientes (`datos_extraidos` objetivos + `valoracion` cualitativa), ejecutada antes de insertar la oferta estructurada:

1. **Conector (codigo):** descarga las ofertas en crudo del ATS (sin cambios en los conectores).
2. **Deduplicacion previa a Claude (codigo):** consulta `(ats, ats_slug, id_externo)` en `ofertas`. Si la oferta ya existe y su `estado_extraccion` no es `'pendiente'`, solo actualiza `ultima_vez` y `desaparecida = false` (**0 llamadas a Claude**). Las ofertas ya guardadas no se vuelven a extraer en pasadas normales.
3. **Filtro previo barato (codigo):** sobre las ofertas nuevas, aplica solo descartes inequivocos sobre los campos en bruto del portal (punto 3). Las descartadas se guardan en crudo en `ofertas` con `estado_extraccion = 'descartada_previo'` y estado `'descartada'` (**0 llamadas a Claude**).
4. **Llamada unica a `claude -p` (extraccion + valoracion):** recibe el texto y campos en bruto de la oferta (delimitados como dato no confiable) y el perfil (sin `baremo` ni listas internas de `ubicacion`), sin herramientas, y devuelve `datos_extraidos` + `valoracion` en una sola respuesta con `--json-schema`.
5. **Validacion y persistencia (codigo):** el worker valida con `zod`.
   - Si la llamada falla (`timeout`, `fallo_ejecucion`, `error_api`, `tope_diario`, `salida_invalida`), la oferta **no se pierde**: se guarda en crudo en `ofertas` con `estado_extraccion = 'pendiente'` (conservando `titulo`, `texto`, `ubicacion` y `sueldo`) y se reintenta en las pasadas siguientes (punto 6).
   - Si valida, el worker inserta la oferta en `ofertas` con **el texto original y los campos en bruto siempre conservados**, junto con las columnas estructuradas y `estado_extraccion = 'extraida'`.
6. **Filtro duro post-extraccion y baremo determinista (codigo):** sobre las columnas ya validadas, el worker evalua el filtro duro (zona fuera de `ubicacion.aceptadas`, sueldo maximo bajo `minimo_orientativo` con mudanza). Si descarta, la oferta conserva sus columnas estructuradas en `ofertas` y recibe estado `'descartada'` (sin fila en `puntuaciones`). Si pasa, `calcularPuntuacion` calcula `puntuacion` y `desglose` y guarda la fila en `puntuaciones`.

#### Comparacion cuantitativa (1 llamada frente a 2 llamadas)

Supuestos conservadores basados en el estado actual del repo (`config/perfil.yaml`: 3 empresas Workday semilla activas — Airbus, BBVA y Santander — con tope de 300 ofertas por empresa en el conector de Workday; tope diario `CLAUDE_MAX_LLAMADAS_DIA = 60` en #159; reserva de `ASISTENTE_RESERVA_PUNTUACION = 10` en ADR-0006, lo que deja 50 llamadas/dia para ofertas cuando el asistente consume su cupo):

- El filtro previo barato (ubicacion en bruto fuera de Europa explicita + `descartes` en titulo) elimina ~50-65 % de un tablon multinacional de Workday (quedan ~105-150 ofertas de 300, redondeado a ~120).
- El filtro duro post-extraccion descarta un ~15-25 % adicional (~95 de 120 pasan a valoracion).
- En regimen estacionario (ofertas ya guardadas no se reextraen), las 3-10 empresas aprobadas aportan ~15-40 ofertas nuevas brutas al dia -> ~8-25 superan el filtro previo.

| Escenario | 1 llamada (extraccion + valoracion) | 2 llamadas (llamada 1 extrae, llamada 2 valora) | Impacto en `CLAUDE_MAX_LLAMADAS_DIA = 60` |
|---|---|---|---|
| **Primera pasada de 1 empresa Workday nueva** (300 ofertas -> ~120 pasan filtro previo, ~95 pasan post-extraccion) | **120 llamadas** | **~215 llamadas** (120 + 95) | 1 llamada: ~2 dias (2,4 dias con reserva de asistente). 2 llamadas: ~4 dias (4,3 dias con reserva). |
| **Primera pasada en frio de 3 empresas Workday** (900 ofertas -> ~360 pasan filtro previo, ~285 pasan post-extraccion) | **~360 llamadas** | **~645 llamadas** | 1 llamada: ~6-7 dias (cabe en la ventana `diasPendientes = 7`). 2 llamadas: ~11-13 dias (desborda `diasPendientes` y bloquea el tope casi dos semanas). |
| **Regimen estacionario diario** (~8-25 ofertas tras filtro previo; ~6-20 tras post-extraccion) | **8-25 llamadas/dia** | **14-45 llamadas/dia** (~1,7x-1,9x) | Con 1 llamada quedan >= 35 llamadas libres/dia para el asistente y picos. Con 2 llamadas los picos de 25 ofertas alcanzan 45 llamadas y dejan sin margen al asistente (tope efectivo 50). |
| **Tokens por oferta (texto completo leido en cada llamada)** | ~4 200 entrada + ~750 salida = **~5 000 tokens** | ~3 200+500 (L1) + ~4 200+350 (L2) = **~8 250 tokens** (+65 %) | La llamada 2 relee el mismo texto de la oferta y duplica casi la entrada y la latencia por oferta. |
| **Variante 2 llamadas sin reenviar texto en L2** (L2 solo recibe `datos_extraidos`) | ~5 000 tokens | ~3 700 (L1) + ~2 000 (L2) = **~5 700 tokens** (+14 %), pero **2 llamadas al tope** | Pierde matices del texto para juzgar `aprendizaje`, `tipo_empresa`, `resumen` y `veredicto`, y sigue duplicando el consumo del tope diario y la latencia del CLI. |
| **Variante 2 llamadas con Haiku (L1) + Sonnet (L2)** | ~5 000 tokens | Sigue consumiendo **2 llamadas al tope** | Arriesga errores de extraccion en municipios, sueldos en prosa e idiomas con un modelo menor y mantiene doble invocacion del CLI. |

**Decision recomendada:** **una sola llamada a `claude -p` por oferta nueva que supera el filtro previo barato**, con la salida dividida en dos bloques separados (`datos_extraidos` y `valoracion`).

Razones clave:
1. Reduce casi a la mitad el numero de llamadas al tope diario (#159) y evita un +65 % de gasto de tokens de la cuota mensual de suscripcion.
2. Mantiene la separacion conceptual que busca el propietario: `datos_extraidos` (hechos objetivos de la oferta) se guarda en `ofertas`, mientras `valoracion` (juicio dependiente de `config/perfil.yaml`) se guarda en `puntuaciones`. Si en el futuro cambian los pesos de `baremo`, se recalcula en codigo puro (**0 llamadas**). Si algun dia hiciera falta separar en dos llamadas (por ejemplo, modelos distintos), se cambia solo el modulo de scoring sin migracion de base de datos.

**Decision abierta para el propietario:** si tras ver los numeros el propietario prefiere igualmente el flujo estricto de dos llamadas (extraccion pura antes de guardar, y valoracion aparte), habra que elevar `CLAUDE_MAX_LLAMADAS_DIA` a 100-120 (o separar cupos) y aceptar el +65 % de consumo de cuota. Al fusionar este PR, el propietario confirma la recomendacion de una llamada.

---

### 2. Alcance de campos: lista cerrada, tipos y evidencias

Regla estricta: si la oferta no indica un dato, el modelo devuelve `null` (o `[]` en listas). **Nunca inventar ni deducir sin respaldo textual.**

#### Bloque `datos_extraidos` (objetivo, guardado en `ofertas`)

| Campo | Tipo JSON / Zod | Columna PostgreSQL | Valores permitidos / restricciones | Cuando `null` / vacio |
|---|---|---|---|---|
| `zona_ubicacion` | enum \| `null` | `zona_ubicacion` (`text`) | `granada`, `andalucia`, `espana`, `europa`, `remoto_espana`, `remoto_europa`, `remoto_global`, `fuera_de_europa`, `remoto_fuera_de_europa`. Misma regla de Europa geografica (incluidos Reino Unido y Suiza); si lista varias ubicaciones, gana la mas favorable dentro de Europa/Espana | No consta ubicacion ni ambito geografico |
| `ubicacion_normalizada` | `string` (1..120) \| `null` | `ubicacion_normalizada` (`text`) | Texto breve limpio, ej. `"Getafe, Madrid, Espana"` | No consta ubicacion |
| `modalidad` | enum \| `null` | `modalidad` (`text`) | `presencial`, `hibrido`, `remoto`. En el baremo y filtro duro, `null` se trata como presencial a efectos de zona geografica, pero en la web se muestra como sin indicar | No consta ni en campos ni en texto |
| `sueldo_min` | `integer` (1..10 000 000) \| `null` | `sueldo_min` (`integer`) | Importe bruto minimo en la unidad de `sueldo_periodo`. Si da una cifra unica, `sueldo_min = sueldo_max` | No publica sueldo |
| `sueldo_max` | `integer` (1..10 000 000) \| `null` | `sueldo_max` (`integer`) | Importe bruto maximo. Invariante: `sueldo_min <= sueldo_max` | No publica sueldo |
| `sueldo_moneda` | `string` (`/^[A-Z]{3}$/`) \| `null` | `sueldo_moneda` (`text`) | Codigo ISO 4217 (`EUR`, `USD`, `GBP`, `CHF`...). Obligatorio si `sueldo_min` o `sueldo_max` no son `null` | No publica sueldo o moneda |
| `sueldo_periodo` | enum \| `null` | `sueldo_periodo` (`text`) | `ano`, `mes`, `dia`, `hora`. Nunca asumir `ano` si el texto es ambiguo | No publica sueldo o el periodo es ambiguo |
| `experiencia_anos_min` | `integer` (0..30) \| `null` | `experiencia_anos_min` (`integer`) | Anos minimos pedidos para el puesto (nunca antiguedad de la empresa) | No pide anos concretos |
| `experiencia_anos_max` | `integer` (0..30) \| `null` | `experiencia_anos_max` (`integer`) | Tope si hay rango (ej. `"2-4 anos"` -> min 2, max 4); `null` en `"3+ anos"`. Invariante: `experiencia_anos_min <= experiencia_anos_max` | No hay rango superior |
| `nivel_puesto` | enum | `nivel_puesto` (`text`, `CHECK` sobre los 5 valores) | `junior`, `medio`, `senior`, `direccion_tecnica` o `desconocido`. El modelo normaliza el titulo con una tabla fija del prompt (`junior`: junior, trainee, becario, entry level; `medio`: mid, semi senior, ssr; `senior`: senior, sr, experto; `direccion_tecnica`: lead, tech lead, staff, principal, arquitecto, head of, manager tecnico). El codigo solo compara el valor validado (#178) | `desconocido` si el titulo y el texto no lo permiten |
| `idiomas_exigidos` | array (max 10) de objetos | `idiomas_exigidos` (`jsonb`) | Cada elemento: `{ idioma: /^[a-z]{2}$/ (ISO 639-1), nivel: "basico" \| "intermedio" \| "avanzado" \| "nativo" \| null, obligatorio: boolean }` | `[]` si no exige ni menciona requisitos de idioma |
| `contrato` | enum \| `null` | `contrato` (`text`) | `indefinido`, `temporal_con_opcion_a_indefinido`, `temporal`, `freelance` (alineado con `baremo.factores.contrato` de `config/perfil.yaml`; `null` equivale al factor `desconocido`) | No indica tipo de contrato |
| `requisitos_obligatorios` | `string[]` (max 15, max 160 chars/item) | `requisitos_obligatorios` (`jsonb`) | Requisitos imprescindibles expresados de forma concisa | `[]` si no se distinguen |
| `requisitos_deseables` | `string[]` (max 15, max 160 chars/item) | `requisitos_deseables` (`jsonb`) | Requisitos valorables o deseables | `[]` si no hay |
| `evidencias` | objeto cerrado | `evidencias_extraccion` (`jsonb`) | Claves fijas: `ubicacion`, `modalidad`, `sueldo`, `experiencia`, `nivel_puesto`, `idiomas`, `contrato`, `requisitos`; cada una `string` (1..160) \| `null` con cita literal corta del texto/campos de la oferta | `null` en cada clave cuyo grupo sea `null` o `[]` |

#### Bloque `valoracion` (dependiente del perfil, guardado en `puntuaciones`)

Conserva las clasificaciones cualitativas y campos de `apps/worker/src/scoring/prompt.ts` que requieren cruzar la oferta con `config/perfil.yaml`:
- `puesto`: `prioritario | aceptable | baja_prioridad | fuera`
- `aprendizaje`: `alto | medio | bajo`
- `tipo_empresa`: `preferida | posible | otra | desconocida`
- `region_contratacion`: `compatible | no_compatible | desconocida`
- `huso_horario`: `compatible | no_compatible | desconocida`
- `veredicto`: `aceptar | rechazar`, y `motivo_veredicto`: `string` (1..300)
- `resumen`: `string` (1..600)
- `motivos`: `string[]` (1..5 items, max 300 chars)

`contrato` e `idioma` salen de `valoracion`: pasan a derivarse de forma determinista de `datos_extraidos.contrato` y `datos_extraidos.idiomas_exigidos`.

---

### 3. Filtros previos baratos por codigo

Antes de llamar a Claude sobre una oferta nueva (tras la deduplicacion por `(ats, ats_slug, id_externo)`), el worker solo aplica dos filtros deterministicos de coste cero con los datos en bruto del conector:

1. **Ubicacion explicitamente fuera de Europa:** reutiliza `clasificarUbicacion` (`ubicacion.zonas.fuera_de_europa`, `sufijos_estado_fuera_de_europa` y `europa_explicita` de `config/perfil.yaml`) sobre `oferta.ubicacion`. Solo descarta si **todas** las partes de `oferta.ubicacion` se clasifican como `fuera_de_europa` o `remoto_fuera_de_europa`. Cualquier ubicacion vacia, ambigua o no reconocida (como `"Getafe"`) **pasa a Claude**.
2. **Descartes explicitos en el titulo:** reutiliza `evaluarDescartes` (`perfil.descartes`, ej. `helpdesk`, `frontend`) sobre `oferta.titulo`.

**Que NO se filtra antes de Claude:** ni sueldo (muchas ofertas lo publican solo en el texto), ni experiencia, ni ubicaciones desconocidas.

**Que pasa con las descartadas en el filtro previo:** se guardan en crudo en `ofertas` con `estado_extraccion = 'descartada_previo'` y estado `'descartada'` en `estados_oferta` (0 llamadas a Claude). Asi:
- No se vuelven a evaluar ni cuentan como nuevas en la siguiente pasada.
- `marcarDesaparecidas` sigue funcionando con normalidad.
- Quedan ocultas por defecto en `/ofertas` y excluidas de Telegram (#112).
- Si cambia `config/perfil.yaml`, el texto original sigue en `ofertas` para una eventual reextraccion manual.

El resto pasa a la llamada de Claude. Tras validar y guardar `datos_extraidos`, el worker ejecuta los filtros duros post-extraccion (zona fuera de `ubicacion.aceptadas`, sueldo maximo anual bajo `minimo_orientativo` con mudanza).

---

### 4. Validacion con `zod` y calculo determinista

El worker valida la salida completa con `z.strictObject` y `superRefine`:
- `sueldo_min <= sueldo_max` cuando ambos existen; `sueldo_moneda` obligatorio si hay `sueldo_min` o `sueldo_max`.
- `experiencia_anos_min <= experiencia_anos_max` cuando ambos existen.
- Enumerados, rangos y longitudes maximas estrictas.
- Para `veredicto` y `resumen` se mantiene la degradacion controlada vigente (#118, #121: `aceptar` / `null` con `[WARNING]`). En cambio, cualquier fallo de esquema en `datos_extraidos` o en los campos centrales de `valoracion` invalida la salida completa para nunca persistir datos corruptos.

**El calculo del baremo y los descartes siguen siendo 100 % codigo determinista** (`calcularPuntuacion` en `apps/worker/src/scoring/baremo.ts`):
- `ubicacion`: usa `datos_extraidos.zona_ubicacion ?? "desconocida"` -> factor de `baremo.factores.ubicacion`.
- `sueldo`: convierte `sueldo_min`/`sueldo_max` con `sueldo_moneda` (`baremo.sueldo.tipos_de_cambio`) y `sueldo_periodo` (`ano` x1, `mes` x12; `dia`/`hora`/`null` -> `sin_dato`), y aplica la formula lineal entre `minimo_orientativo` y `objetivo`.
- `experiencia`: usa `datos_extraidos.experiencia_anos_min ?? 0` (mas justo que el maximo actual en rangos `"2-5 anos"`) con `aviso_sobre_anos` y `resta_por_ano`.
- `contrato`: usa `datos_extraidos.contrato ?? "desconocido"` -> factor de `baremo.factores.contrato`.
- `idioma_no_compatible`: determinista sobre `datos_extraidos.idiomas_exigidos` (penaliza si algun elemento con `obligatorio: true` tiene un codigo distinto de `"es"` y `"en"`).
- `huso_no_compatible`: aplica solo si `valoracion.huso_horario === "no_compatible"` y `datos_extraidos.modalidad === "remoto"`.
- `ambitos`: se mantiene por palabras clave sobre `titulo + texto` con `perfil.ambitos_que_suben_puntuacion` (sin tocar el perfil).
- `puesto`, `aprendizaje`, `tipo_empresa`, `region_contratacion`: factores y penalizaciones sobre `valoracion`.

---

### 5. Almacenamiento en base de datos y ofertas existentes

**Decision:** las columnas estructuradas viven en `ofertas`, no en `puntuaciones`.

Motivos:
1. Son hechos objetivos de la oferta, independientes de `config/perfil.yaml`.
2. Permiten filtrar y ordenar con SQL e indices en `/ofertas` (`zona_ubicacion`, `modalidad`, `sueldo_max`), sustituyendo progresivamente el filtro en TypeScript de #114.
3. Permiten conservar los datos estructurados aunque la oferta caiga en el filtro duro post-extraccion (sin fila en `puntuaciones`) y recalcular el baremo sin reextraer.
4. Permiten seguir el estado de extraccion de cada oferta.

**Texto original siempre conservado:** `ofertas.titulo`, `ofertas.texto`, `ofertas.ubicacion` y `ofertas.sueldo` no se sobrescriben ni se borran nunca. Asi una reextraccion (cambio de prompt, modelo o esquema) trabaja sobre `ofertas.texto` sin volver a descargar del ATS.

**Esquema propuesto en `ofertas` (una sola migracion Drizzle `0006_extraccion_estructurada`, compatible con filas existentes, con `0006_rollback.md`):**
- Nuevo enum `estado_extraccion_oferta`: `'pendiente'`, `'extraida'`, `'descartada_previo'`, `'fallida'`.
- Columnas nuevas (todas nullable salvo `extraccion_intentos`, para no romper filas previas):
  - `estado_extraccion` (`estado_extraccion_oferta` nullable; `NULL` identifica ofertas anteriores a ADR-0008 que no entran en reintentos automaticos)
  - `extraida_en` (`timestamptz` nullable)
  - `modelo_extraccion` (`text` nullable)
  - `version_extraccion` (`integer` nullable)
  - `extraccion_intentos` (`integer` not null default 0)
  - `zona_ubicacion` (`text` nullable, con `CHECK` sobre los 9 valores)
  - `ubicacion_normalizada` (`text` nullable)
  - `modalidad` (`text` nullable, con `CHECK` en `presencial`, `hibrido`, `remoto`)
  - `sueldo_min` (`integer` nullable, `CHECK > 0`)
  - `sueldo_max` (`integer` nullable, `CHECK >= sueldo_min`)
  - `sueldo_moneda` (`text` nullable, `CHECK ~ '^[A-Z]{3}$'`)
  - `sueldo_periodo` (`text` nullable, `CHECK` en `ano`, `mes`, `dia`, `hora`)
  - `experiencia_anos_min` (`integer` nullable, `CHECK BETWEEN 0 AND 30`)
  - `experiencia_anos_max` (`integer` nullable, `CHECK BETWEEN 0 AND 30 AND >= experiencia_anos_min`)
  - `contrato` (`text` nullable, `CHECK` sobre los 4 valores)
  - `idiomas_exigidos` (`jsonb` nullable)
  - `requisitos_obligatorios` (`jsonb` nullable)
  - `requisitos_deseables` (`jsonb` nullable)
  - `evidencias_extraccion` (`jsonb` nullable)
- Indices: `ofertas_estado_extraccion_idx`, `ofertas_zona_ubicacion_idx`, `ofertas_modalidad_idx`, `ofertas_sueldo_max_idx`.

**Ofertas ya guardadas (anteriores a la migracion):**
- **Sin reprocesado masivo automatico** (evita agotar el tope diario en ofertas historicas). Quedan con `estado_extraccion = NULL`.
- La web y las consultas degradan con gracia: muestran los campos crudos y usan `detectarModalidad` cuando `ofertas.modalidad IS NULL`.
- La reextraccion se hace **bajo demanda** (una oferta desde `/ofertas/[id]` o el asistente de ADR-0006, o un lote pequeno manual por CLI), consumiendo siempre del tope diario `CLAUDE_MAX_LLAMADAS_DIA`.

---

### 6. Calidad, deteccion de errores y manejo de fallos

#### Como detectar malas extracciones
1. **Verificacion determinista de `evidencias` (coste 0):** el worker normaliza cada cita de `evidencias` (minusculas, sin tildes, espacios colapsados) y comprueba si aparece en el texto enviado (`titulo + ubicacion + sueldo + texto`). Si un campo no nulo trae una cita inexistente en el texto original, emite `[WARNING]` para exponer alucinaciones sin descartar automaticamente la oferta.
2. **Conjunto de referencia (#163 pieza 2):** unas 20 ofertas reales anonimizadas con los campos estructurados esperados revisados por el propietario (incluyendo #162 Getafe, sueldos en prosa, rangos de experiencia, remoto limitado a EE. UU., aleman obligatorio y campos ausentes que deben ser `null`). Se ejecuta al cambiar prompt, esquema o modelo.
3. **Visibilidad en `/ofertas/[id]`:** mostrar los campos extraidos junto con su cita de `evidencia` como texto plano en React, enlazado con la correccion manual de #163 pieza 3.
4. **Contraste con campos del ATS:** cuando Lever o Ashby aporten `workplaceType`, `isRemote` o `compensation`, emitir `[WARNING]` si la extraccion contradice el campo estructurado del portal.

#### Manejo de fallos en la extraccion
- **La oferta nunca se pierde:** ante cualquier fallo de `claude -p` o de validacion `zod`, el worker inserta la oferta en crudo en `ofertas` con `estado_extraccion = 'pendiente'` (y estado `'nueva'` en `estados_oferta`).
- Si la razon es `tope_diario`: **no incrementa** `extraccion_intentos`; se reintenta en la siguiente pasada dentro de `diasPendientes` (7 dias), detras de las ofertas nuevas (#78).
- Si la razon es `salida_invalida`, `timeout`, `fallo_ejecucion` o `error_api`: incrementa `extraccion_intentos`. Al llegar a **3 intentos fallidos**, pasa a `estado_extraccion = 'fallida'` con `[WARNING]` para que una oferta malformada o adversaria no consuma el tope diario indefinidamente; sigue visible en `/ofertas` con sus campos en crudo y reextraible manualmente.

---

### 7. Coste, tope diario (#159) y cuota de suscripcion

Con la solucion recomendada de 1 llamada:
- Cada oferta extraida cuenta **1** en `CLAUDE_MAX_LLAMADAS_DIA` (por defecto 60 en #159).
- El contador persistido (`apps/worker/src/scoring/tope.ts`) pasa a contar `ofertas.extraida_en >= inicioDiaUtc` mas las filas legacy de `puntuaciones.creada_en >= inicioDiaUtc` de ofertas sin `extraida_en` (mas `asistente_mensajes` y recalculos de ADR-0006), evitando doble conteo cuando extraccion y puntuacion ocurren en la misma llamada. Se mantiene la limitacion conocida de #49 (llamadas fallidas sin fila no persisten tras reinicio), con opcion de anadir registro de intentos en la issue de integracion si hiciera falta.
- En regimen estacionario (8-25 ofertas/dia tras filtro previo), el consumo queda muy por debajo del tope de 60 y convive con `ASISTENTE_MAX_MENSAJES_DIA = 20` y `ASISTENTE_RESERVA_PUNTUACION = 10` (ADR-0006). En cargas iniciales de Workday (300 ofertas/empresa), la cola en `estado_extraccion = 'pendiente'` drena el backlog de forma ordenada sin superar el tope diario.
- **Compatibilidad con la regla 9:** los conectores siguen ejecutando como mucho 2 pasadas al dia con ritmo bajo y `User-Agent` identificable; reextraer sobre `ofertas.texto` hace **0 peticiones HTTP** a portales.

---

### 8. Compatibilidad con la regla 10 de `CLAUDE.md` y seguridad

El agente conserva exactamente los mismos controles de `apps/worker/src/scoring/claude.ts`:
- `--tools ""`, `--disallowedTools "mcp__*"`, `--strict-mcp-config`, `--no-session-persistence`, `--max-turns 3`, `cwd: tmpdir()`, `shell: false`.
- `entornoMinimo`: solo `PATH`, `HOME`, `LANG`, `CLAUDE_CODE_OAUTH_TOKEN`, `DISABLE_AUTOUPDATER=1`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`. Nunca recibe secretos de BD, Telegram, correo ni el CV.
- Entrada delimitada en `<oferta_no_confiable>` con neutralizacion de etiquetas falsas, mas el perfil sin `baremo` ni listas internas de `ubicacion`.
- Si se optase por dos llamadas separadas, **ambas** mantienen exactamente estas restricciones (sin herramientas, entorno minimo y texto como dato no confiable).
- **Mitigacion frente a inyeccion de instrucciones en la oferta:** el modelo no tiene herramientas ni acceso a BD; la salida pasa por `zod` con cotas estrictas de longitud y enums; la web pinta todo como texto plano en React (sin `dangerouslySetInnerHTML`), y la cita de `evidencia` hace visible cualquier desviacion en `/ofertas/[id]`.

## Texto propuesto para CLAUDE.md

Lo decide y aplica el propietario; el agente no modifica `CLAUDE.md`. ADR-0008 no relaja ninguna restriccion existente de la regla 10, pero conviene actualizar su segunda frase para reflejar la extraccion estructurada junto a ADR-0004..0007.

Texto actual de la segunda frase de la regla 10:

> El agente que puntua ofertas no tiene herramientas y recibe solo el texto de la oferta y el perfil.

Texto propuesto (con una llamada):

> El agente que extrae datos estructurados y puntua ofertas (ADR-0008) no tiene herramientas, recibe solo el texto de la oferta y el perfil, trata la oferta como dato no confiable y devuelve datos estructurados y clasificacion que el worker valida con esquema antes de guardar y aplicar el baremo.

Si el propietario eligiese el diseno de dos llamadas separadas, se anadiria "en dos llamadas consecutivas sin herramientas (extraccion y valoracion)" al final de esa frase.

## Alternativas descartadas

1. **Seguir con funciones y listas de palabras (`ubicacion.zonas`, regex de experiencia y sueldo).** Requiere mantener listas interminables de municipios (#162) y formatos de texto; no extrae requisitos ni idiomas estructurados y falla ante redacciones no previstas.
2. **Extractor por oferta en llamada aparte (dos llamadas por oferta: llamada 1 extraccion + llamada 2 valoracion).** Evaluado con numeros en el punto 1: casi duplica las llamadas (~1,7x-1,9x) y aumenta un ~65 % el consumo de tokens si relee el texto; satura `CLAUDE_MAX_LLAMADAS_DIA = 60` en primeras pasadas de Workday (11-13 dias para 3 empresas frente a 6-7) y deja sin margen al asistente de ADR-0006. Si la llamada 2 omite el texto completo, pierde calidad en `aprendizaje`, `resumen` y `veredicto`. Se deja abierta la separacion futura sin cambios en base de datos porque `datos_extraidos` (`ofertas`) y `valoracion` (`puntuaciones`) ya van separados.
3. **Guardar los campos estructurados solo en `puntuaciones` (o dentro de `desglose` JSONB).** Impide filtrar y ordenar por columnas indexadas en `/ofertas`, acopla datos objetivos al perfil y se pierde en ofertas descartadas tras extraer.
4. **Que el modelo calcule directamente la puntuacion o decida el descarte duro.** Rompe la reproducibilidad de #111 y amplia el impacto de una inyeccion de instrucciones. El baremo y el filtro duro siguen siendo codigo determinista.
5. **Reprocesar en lote todas las ofertas historicas tras la migracion.** Consumiria el tope diario durante dias en ofertas antiguas o ya descartadas; se prefiere reextraccion bajo demanda.

## Riesgos y mitigaciones

- **Alucinacion o extraccion erronea (inventar sueldo, experiencia o ciudad):** esquema con `null` explicito, prohibicion de inventar en el prompt, citas literales en `evidencias` comprobadas contra el texto original con `[WARNING]`, conjunto de referencia (#163) y revision en `/ofertas/[id]`.
- **Picos de consumo al anadir una empresa Workday nueva (hasta 300 ofertas):** deduplicacion previa a Claude, filtro previo barato (~50-65 % descartado sin llamadas), tope diario `CLAUDE_MAX_LLAMADAS_DIA`, respaldo en `estado_extraccion = 'pendiente'` y prioridad a ofertas nuevas.
- **Oferta malformada o adversaria que falla en bucle:** limite de 3 intentos reales (`extraccion_intentos`) antes de pasar a `estado_extraccion = 'fallida'` (`tope_diario` no consume intentos).
- **Inyeccion de instrucciones en la oferta:** sin herramientas, entorno minimo, delimitadores neutralizados, validacion `zod` estricta, renderizado como texto plano en React y evidencia visible.
- **Deriva entre el contrato del esquema y `config/perfil.yaml`:** tipos alineados con `perfil.ts` cubiertos por tests unitarios, y `version_extraccion` en `ofertas` para saber con que version del esquema se extrajo cada fila.
- **Mayor tamano de salida en `claude -p`:** cotas estrictas por campo (15 requisitos de 160 caracteres, evidencias de 160 caracteres, `MAX_BYTES_SALIDA = 1 MiB`) y seguimiento de latencia frente a `CLAUDE_TIMEOUT_MS` (120 s).

## Consecuencias

- Solo documentacion en este PR: no cambia codigo, ni `config/perfil.yaml`, ni `CLAUDE.md`.
- El propietario decide al revisar el PR: (a) confirmar el flujo de 1 llamada frente a 2 llamadas, y (b) si aplica la actualizacion propuesta en la regla 10 de `CLAUDE.md`.
- Una sola migracion Drizzle nueva (`0006_extraccion_estructurada` con `0006_rollback.md`) en la primera issue de implementacion.
- Impacto en #162: al desplegar ADR-0008, `ubicacion.zonas.espana/andalucia/granada` dejan de decidir la puntuacion (quedan `fuera_de_europa`, `sufijos_estado_fuera_de_europa` y `europa_explicita` para el filtro previo barato); #162 queda como parche tactico opcional o sustituible.
- Impacto en #114: cuando `ofertas.modalidad` este poblada, el filtro por modalidad de `/ofertas` pasa a SQL con fallback a `detectarModalidad` para ofertas legacy.
- Impacto en #163: el conjunto de referencia (pieza 2) incorpora la verificacion de los campos estructurados y sus evidencias.
- Las issues que tocan la llamada a `claude -p`, la validacion del esquema o el renderizado web pasan por `security-reviewer` ademas de `code-reviewer`.

## Issues de implementacion derivadas

En este orden. Una sola migracion Drizzle a la vez (`CLAUDE.md`).

1. **Columnas de extraccion estructurada en `ofertas`** (`migracion`, `area/db`). Unica issue con migracion Drizzle (`0006_extraccion_estructurada` y `0006_rollback.md`): enum `estado_extraccion_oferta`, columnas estructuradas nullable, restricciones `CHECK`, indices y consultas en `packages/db`, con tests contra PostgreSQL 16.
2. **Esquema, prompt, validacion y baremo sobre datos estructurados** (`area/worker`, `area/scoring`). Ampliar `apps/worker/src/scoring/prompt.ts`, validacion `zod` con invariantes cruzados, verificacion de `evidencias`, adaptacion de `calcularPuntuacion` y filtro duro post-extraccion, con tests sin red (incluidos casos como #162 Getafe). Depende de: 1.
3. **Integracion en la pasada del worker y reintentos** (`area/worker`). Deduplicacion previa a Claude, filtro previo barato con `descartada_previo`, llamada unica antes de guardar la oferta estructurada conservando siempre el texto original, respaldo en `pendiente` y paso a `fallida` tras 3 intentos reales (`tope_diario` no cuenta), conteo unificado de `CLAUDE_MAX_LLAMADAS_DIA` y `ResumenPasada`. Depende de: 1 y 2.
4. **Visualizacion y filtros estructurados en la web** (`area/web`, `area/db`). Ficha estructurada con citas de `evidencia` en `/ofertas/[id]` (texto plano en React, fallback para ofertas sin extraer) y filtros/ordenacion SQL en `/ofertas` (`zona_ubicacion`, `modalidad` con fallback a `detectarModalidad`, sueldo). Depende de: 1 y 3.
5. **Reextraccion bajo demanda y conjunto de referencia de calidad (#163)** (`area/worker`, `area/web`, `area/scoring`). Reextraccion sobre `ofertas.texto` sin peticiones a portales (bajo demanda, con tope diario y `version_extraccion`) y conjunto de referencia de ~20 ofertas anonimizadas conectado con #163. Depende de: 2 y 3.
