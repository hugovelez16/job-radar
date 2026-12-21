# Cobertura de la web frente a la base de datos

Auditoria de la aplicacion web (`apps/web`) frente al esquema de PostgreSQL (`packages/db/src/schema.ts`) y a las consultas de `packages/db/src/queries/`, realizada para la issue #177 tras los merges de #143 y #169. Solo documenta el estado real del codigo; no modifica esquema ni aplicacion.

## Resumen ejecutivo

El esquema de `packages/db/src/schema.ts` define **8 tablas** y **94 columnas** en total:

- **Mostradas de forma completa o directa en la web:** 19 columnas (principalmente en `/ofertas`, `/ofertas/[id]`, `/empresas`, `/ejecuciones` y `GET /api/exportar`).
- **Usadas de forma parcial, indirecta o agrupada:** 14 columnas (por ejemplo `desaparecida` solo como filtro fijo, `fin` solo para calcular la duracion, `errores` agrupados en 6 codigos genericos o `ats_slug` solo para comprobar si existe conector).
- **Sin cobertura en la web:** 61 columnas, concentradas en cuatro bloques:
  1. **Tablas sin interfaz web:** `envios` (12 columnas, #53), `asistente_mensajes` (10 columnas, #142/#143) y `asistente_acciones` (15 columnas, #142).
  2. **Columnas de extraccion estructurada de `ofertas` (#169):** 19 columnas (`estado_extraccion`, `zona_ubicacion`, `sueldo_min`, `requisitos_obligatorios`, etc.) que ya existen en el esquema y en `packages/db/src/queries/extraccion.ts`, pero ni el worker las rellena todavia (#170/#171) ni la web las lee (#172).
  3. **Detalles ocultos en `/empresas` y `/ejecuciones`:** ambas vistas son solo tablas paginadas sin filas clicables ni pagina de detalle, por lo que no muestran `url_empleo`, `ats_slug`, `creada_en`, mensajes completos de error, ofertas nuevas de cada pasada ni historial de pasadas por empresa.
  4. **Metadatos y descartes:** `puntuaciones.modelo`, `puntuaciones.creada_en`, `desglose.prioridad`, `estados_oferta.actualizado_en` y el motivo por el que una oferta fue descartada por reglas deterministas antes de llamar a Claude.

---

## 1. Cobertura por tabla de la base de datos

### 1.1 `empresas` (7 columnas)

| Columna | Tipo / valores | Se muestra en la web | Deberia mostrarse |
|---|---|---|---|
| `id` | `integer` identity PK | No se pinta (se usa como clave y en el `hidden` de `AccionesEmpresa` y en `Empresa #id` si falta el nombre en `/ejecuciones`) | Si, como parametro de ruta en `/empresas/[id]` |
| `nombre` | `text` not null | Si: `/empresas`, `/ofertas`, `/ofertas/[id]`, `/ejecuciones` (en errores) y `/api/exportar` | Si (ya cubierto; deberia ser enlace a `/empresas/[id]`) |
| `estado` | `estado_empresa` (`candidata`, `aprobada`, `descartada`) | Si: columna `Estado` y filtro en `/empresas` | Si (ya cubierto; permitir cambiarlo tambien desde detalle) |
| `ats` | `text` nullable | Si: columna `ATS` en `/empresas` con `etiquetaAts` | Si (ya cubierto; en `/ofertas/[id]` puede mostrarse como origen) |
| `ats_slug` | `text` nullable | Parcial: se consulta en `listarEmpresas` solo para `tieneConectorAts`; nunca se pinta | Si, en `/empresas/[id]` para diagnosticar y editar la configuracion |
| `url_empleo` | `text` nullable | No (ni se selecciona en `listarEmpresas`) | Si, en `/empresas/[id]` (enlace externo validado `http`/`https`) |
| `creada_en` | `timestamptz` not null | Parcial: solo en `calcularUltimaPasada` para decidir si mostrar pasada; no se pinta | Si, en `/empresas/[id]` |

### 1.2 `ofertas` (32 columnas: 13 base + 19 de extraccion de #169)

#### Columnas base (13)

| Columna | Tipo / valores | Se muestra en la web | Deberia mostrarse |
|---|---|---|---|
| `id` | `integer` identity PK | Parcial: en la URL `/ofertas/[id]` y como clave de fila; no visible como campo | Opcional en `/ofertas/[id]` para soporte y depuracion |
| `empresa_id` | `integer` FK `empresas.id` | Parcial: se resuelve al nombre de la empresa en `/ofertas`, `/ofertas/[id]` y CSV | Si, como enlace a `/empresas/[id]` en `/ofertas/[id]` |
| `ats` | `text` not null | No | Opcional en `/ofertas/[id]` (origen del ATS) |
| `ats_slug` | `text` not null | No | No en listado; opcional en metadatos tecnicos de `/ofertas/[id]` |
| `id_externo` | `text` not null | No | No (identificador interno del ATS) |
| `titulo` | `text` not null | Si: `/ofertas`, `/ofertas/[id]` y `/api/exportar` | Si (ya cubierto) |
| `texto` | `text` not null | Si en `/ofertas/[id]` via `DescripcionEstructurada`; en `/ofertas` se lee en servidor solo para `detectarModalidad` | Si en detalle (ya cubierto; conviene evitar leerlo en `/ofertas`) |
| `ubicacion` | `text` nullable | Si: `/ofertas` y `/ofertas/[id]` | Si (ya cubierto) |
| `sueldo` | `text` nullable | Si: `/ofertas` y `/ofertas/[id]` | Si (ya cubierto) |
| `url` | `text` not null | Si: enlace `Ver oferta original` en `/ofertas/[id]` y columna `enlace` en `/api/exportar` | Si (ya cubierto) |
| `primera_vez` | `timestamptz` not null | Parcial: solo en `/ofertas/[id]` en formato UTC `AAAA-MM-DD`; ausente en `/ofertas` | Si, tambien en `/ofertas` (y en zona `Europe/Madrid`) para ordenar por recientes |
| `ultima_vez` | `timestamptz` not null | Parcial: solo en `/ofertas/[id]` en formato UTC `AAAA-MM-DD` | Si, en `/ofertas/[id]` (en zona `Europe/Madrid`) |
| `desaparecida` | `boolean` not null | Parcial: aviso en `/ofertas/[id]`; `/ofertas` excluye siempre `desaparecida = true` sin opcion de verlas | Si, anadir filtro opcional en `/ofertas` para revisar ofertas desaparecidas |

#### Columnas de extraccion estructurada de #169 (19)

Estas columnas existen en `packages/db/src/schema.ts` y tienen consultas en `packages/db/src/queries/extraccion.ts`, pero ni el worker las rellena todavia (#170 y #171) ni la web las consulta (#172).

| Columna | Tipo / valores | Se muestra en la web | Deberia mostrarse |
|---|---|---|---|
| `estado_extraccion` | `estado_extraccion_oferta` nullable (`pendiente`, `extraida`, `descartada_previo`, `fallida`) | No | Si, en `/ofertas/[id]` (y filtro o indicador si fallo o quedo descartada previa) |
| `extraida_en` | `timestamptz` nullable | No | Si, en `/ofertas/[id]` junto a la ficha estructurada |
| `modelo_extraccion` | `text` nullable | No | Si, en metadatos tecnicos de `/ofertas/[id]` |
| `version_extraccion` | `integer` nullable | No | Opcional en metadatos tecnicos de `/ofertas/[id]` |
| `extraccion_intentos` | `integer` not null default 0 | No | Solo si `estado_extraccion` es `pendiente` o `fallida` |
| `zona_ubicacion` | `text` nullable (9 valores cerrados) | No | Si: filtro en `/ofertas` y ficha en `/ofertas/[id]` (#172) |
| `ubicacion_normalizada` | `text` nullable | No | Si, en `/ofertas` y `/ofertas/[id]` (#172) |
| `modalidad` | `text` nullable (`presencial`, `hibrido`, `remoto`) | No: la web calcula la modalidad al vuelo con `detectarModalidad` sobre `ubicacion`, `titulo` y `texto` | Si, leer la columna cuando este poblada (#172) |
| `sueldo_min` | `integer` nullable | No | Si: filtro de sueldo minimo y ficha en `/ofertas/[id]` (#172) |
| `sueldo_max` | `integer` nullable | No | Si, en ficha de `/ofertas/[id]` y ordenacion (#172) |
| `sueldo_moneda` | `text` nullable (ISO 3 letras) | No | Si, junto a `sueldo_min`/`sueldo_max` (#172) |
| `sueldo_periodo` | `text` nullable (`ano`, `mes`, `dia`, `hora`) | No | Si, junto a `sueldo_min`/`sueldo_max` (#172) |
| `experiencia_anos_min` | `integer` nullable (0..30) | No | Si, en ficha de `/ofertas/[id]` y filtro (#172) |
| `experiencia_anos_max` | `integer` nullable (0..30) | No | Si, en ficha de `/ofertas/[id]` (#172) |
| `contrato` | `text` nullable (`indefinido`, `temporal_con_opcion_a_indefinido`, `temporal`, `freelance`) | No | Si, en ficha de `/ofertas/[id]` y filtro (#172) |
| `idiomas_exigidos` | `jsonb` nullable | No | Si, en ficha de `/ofertas/[id]` (#172) |
| `requisitos_obligatorios` | `jsonb` nullable | No | Si, en ficha de `/ofertas/[id]` (#172) |
| `requisitos_deseables` | `jsonb` nullable | No | Si, en ficha de `/ofertas/[id]` (#172) |
| `evidencias_extraccion` | `jsonb` nullable | No | Si, citas literales en `/ofertas/[id]` para auditar lo extraido (#172) |

### 1.3 `puntuaciones` (8 columnas)

La web solo consulta la puntuacion mas reciente (`order by creada_en desc, id desc limit 1`); el historial de recalculos no se muestra.

| Columna | Tipo / valores | Se muestra en la web | Deberia mostrarse |
|---|---|---|---|
| `id` | `integer` identity PK | No | No |
| `oferta_id` | `integer` FK `ofertas.id` | Implicito en `/ofertas/[id]` | No como campo |
| `puntuacion` | `integer` (0..100) | Si: `/ofertas` (con color por umbral) y `/ofertas/[id]` (insignia y metadatos) | Si (ya cubierto) |
| `motivo` | `text` not null | Si: campo `Motivo` en `/ofertas/[id]` | Si (ya cubierto) |
| `modelo` | `text` nullable | No: `obtenerDetalleOferta` lo selecciona, pero `DetalleOferta` nunca lo pinta | Si, en `/ofertas/[id]` junto a la fecha de puntuacion |
| `desglose` | `jsonb` nullable (`DesglosePuntuacion`) | Parcial: `SeccionDesglose` pinta `variables`, `penalizaciones` y `total`, pero omite `prioridad` y `version` | Si, mostrar tambien `prioridad` en la cabecera del desglose |
| `resumen` | `text` nullable | Si: `acortarResumen` (140 caracteres) en `/ofertas` y tarjeta `Resumen` en `/ofertas/[id]` | Si (ya cubierto) |
| `creada_en` | `timestamptz` not null | No (ni se devuelve en `DetalleOferta`) | Si, en `/ofertas/[id]` (y si hay varias puntuaciones, historial) |

### 1.4 `estados_oferta` (5 columnas)

| Columna | Tipo / valores | Se muestra en la web | Deberia mostrarse |
|---|---|---|---|
| `id` | `integer` identity PK | No | No |
| `oferta_id` | `integer` unique FK `ofertas.id` | Implicito en `/ofertas/[id]` | No como campo |
| `estado` | `estado_oferta` (`nueva`, `interesa`, `aplicada`, `entrevista`, `descartada`, `rechazada_por_agente`) | Si: `/ofertas`, `/ofertas/[id]` y `/api/exportar` (`aplicada` y `entrevista`) | Si (ya cubierto) |
| `notas` | `text` nullable | Si: separado en `Fecha de envio del CV` (`CV enviado: AAAA-MM-DD`) y `Nota` en `/ofertas/[id]` y CSV | Si (ya cubierto) |
| `actualizado_en` | `timestamptz` not null | Parcial: solo respaldo de fecha y orden en `/api/exportar`; no se muestra en ninguna pantalla | Si, en `/ofertas/[id]` dentro del bloque de seguimiento |

### 1.5 `ejecuciones` (5 columnas)

| Columna | Tipo / valores | Se muestra en la web | Deberia mostrarse |
|---|---|---|---|
| `id` | `integer` identity PK | Parcial: solo como clave React en `/ejecuciones`; no es visible ni enlace | Si, en la URL `/ejecuciones/[id]` y como referencia de la pasada |
| `inicio` | `timestamptz` not null | Si: columna `Inicio` en `/ejecuciones` y `Ultima pasada` en `/empresas` | Si (ya cubierto) |
| `fin` | `timestamptz` nullable | Parcial: solo se usa para calcular `duracionMs` en `/ejecuciones` | Si, fecha/hora exacta de fin en `/ejecuciones/[id]` |
| `resultado` | `resultado_ejecucion` nullable (`ok`, `parcial`, `error`) | Si: columna `Resultado` en `/ejecuciones` (`En curso` si es null) y en `/empresas` | Si (ya cubierto) |
| `errores` | `jsonb` not null (`ErrorEjecucion[]`) | Parcial: `agruparErrores` y `clasificarErrorEjecucion` lo colapsan en 6 codigos genericos; descartan `error.mensaje` | Si: en `/ejecuciones/[id]` mostrar cada error saneado con su empresa y detalle |

### 1.6 `envios` (12 columnas)

Tabla creada en #53 para el envio de candidaturas por correo SMTP desde el worker. El flujo en Telegram esta pendiente en #54 y la web no tiene ninguna consulta ni pantalla sobre ella.

| Columna | Tipo / valores | Se muestra en la web | Deberia mostrarse |
|---|---|---|---|
| `id` | `integer` identity PK | No | Si, como referencia en `/envios` |
| `oferta_id` | `integer` nullable FK `ofertas.id` | No | Si: enlace a `/ofertas/[id]` en `/envios` y bloque de envios en `/ofertas/[id]` |
| `empresa_id` | `integer` nullable FK `empresas.id` | No | Si: enlace a `/empresas/[id]` en `/envios` y en `/empresas/[id]` |
| `destinatario` | `text` not null | No | Si, en `/envios` y en el detalle de la oferta o empresa |
| `origen_destinatario` | `origen_destinatario` (`oferta`, `manual`) | No | Si, como insignia en el registro de envio |
| `asunto` | `text` not null | No | Si, en `/envios` y en el detalle del envio |
| `estado` | `estado_envio` (`pendiente`, `enviado`, `fallido`) | No | Si, con filtro por estado en `/envios` |
| `creado_en` | `timestamptz` not null | No | Opcional en detalle de envio |
| `aprobado_en` | `timestamptz` nullable | No | Si, en detalle de envio |
| `reservado_en` | `timestamptz` nullable | No | Si, como aviso operativo si queda `pendiente` con `reservado_en IS NOT NULL` (reserva huerfana) |
| `enviado_en` | `timestamptz` nullable | No | Si, en `/envios` y en `/ofertas/[id]` cuando este enviado |
| `error` | `text` nullable | No | Si, cuando `estado = 'fallido'` (el texto ya se guarda saneado) |

### 1.7 `asistente_mensajes` (10 columnas)

Tabla creada en #142 con servidor interno en #143; la interfaz web del chat esta prevista en #144.

| Columna | Tipo / valores | Se muestra en la web | Deberia mostrarse |
|---|---|---|---|
| `id` | `integer` identity PK | No | No como campo visible |
| `sesion_id` | `uuid` not null | No | Si, como identificador de sesion del chat en la web (#144) |
| `rol` | `rol_asistente` (`usuario`, `asistente`) | No | Si, en los mensajes del chat (#144) |
| `texto` | `text` not null (max 4000) | No | Si, en los mensajes del chat (#144) |
| `resultado` | `resultado_mensaje_asistente` (`en_curso`, `ok`, `tope`, `timeout`, `error`) | No | Si, para indicar errores, topes o respuestas en curso (#144) |
| `turnos` | `integer` not null | No | Opcional en panel de coste o depuracion |
| `usage` | `jsonb` nullable | No | Opcional en panel de consumo |
| `total_cost_usd` | `numeric(12,6)` nullable | No | Si, resumen de consumo diario/por sesion |
| `herramientas` | `jsonb` nullable | No | Opcional (traza de herramientas consultadas en la respuesta) |
| `creado_en` | `timestamptz` not null | No | Si, hora del mensaje en el chat (#144) |

### 1.8 `asistente_acciones` (15 columnas)

Tabla creada en #142; el chat web (#144) y las dos acciones con confirmacion (#145 y #146) estan pendientes.

| Columna | Tipo / valores | Se muestra en la web | Deberia mostrarse |
|---|---|---|---|
| `id` | `integer` identity PK | No | En el endpoint de confirmacion/cancelacion (#144) |
| `sesion_id` | `uuid` not null | No | Solo como filtro interno de la sesion (#144) |
| `mensaje_id` | `integer` nullable FK | No | Para asociar la tarjeta de confirmacion al mensaje (#144) |
| `tipo` | `tipo_accion_asistente` (`cambiar_estado`, `recalcular_puntuacion`) | No | Si, en la tarjeta de propuesta y en el historial (#144-#146) |
| `oferta_id` | `integer` nullable FK `ofertas.id` | No | Si, como enlace a `/ofertas/[id]` |
| `oferta_titulo` | `text` not null | No | Si, en la tarjeta de propuesta |
| `parametros` | `jsonb` not null | No | Si, estado destino o motivo del recalculo en la tarjeta |
| `estado_actual` | `jsonb` nullable | No | Si, para mostrar el cambio antes/despues |
| `motivo_modelo` | `text` not null | No | Si, en la tarjeta de confirmacion |
| `estado` | `estado_accion_asistente` (7 valores) | No | Si, en la tarjeta (pendiente, confirmada, ejecutada, caducada, etc.) |
| `valores_anteriores` | `jsonb` nullable | No | Opcional en historial de acciones |
| `resultado` | `text` nullable | No | Si, tras ejecutar o si falla la accion |
| `creada_en` | `timestamptz` not null | No | Opcional en historial de acciones |
| `caduca_en` | `timestamptz` not null | No | Si, en tarjetas pendientes de confirmar (15 min) |
| `resuelta_en` | `timestamptz` nullable | No | Opcional en historial de acciones |

---

## 2. Inventario de funciones por pantalla y ruta

### 2.1 Navegacion comun y acceso (`/`, `/login`, `POST /api/login`)

- **Que se puede hacer hoy:**
  - `apps/web/src/proxy.ts` protege todas las rutas y `/api/*` salvo `/login` y `/api/login`.
  - `/` redirige de forma fija a `/ofertas`.
  - `/login` autentica con TOTP de 6 digitos (`FormularioAcceso`), con envio automatico al escribir 6 digitos, limite por origen (5 fallos / 15 min) y global (20 fallos / 15 min), cookie `HttpOnly`, `SameSite=Lax`, `12 h`, y respeto a `x-forwarded-host`/`x-forwarded-proto`.
  - `CabeceraApp` enlaza a `/ofertas`, `/empresas`, `/ejecuciones` y `/api/exportar` (descarga `candidaturas.csv`).
- **Que falta:**
  - Boton y ruta de cierre de sesion (`POST /api/logout`) para revocar la cookie desde el navegador.
  - Conservar la ruta original (`?volver=/ofertas/12`) al redirigir a `/login` cuando caduca la sesion.
  - Contadores rapidos o avisos en cabecera (candidatas pendientes, ejecucion en error, envios pendientes) y enlaces a `/envios` y al chat del asistente (#144).

### 2.2 Listado de ofertas (`/ofertas`)

- **Que se puede hacer hoy:**
  - Buscar por texto (`q`, hasta 120 caracteres) en `ofertas.titulo` y `empresas.nombre` (`ILIKE`).
  - Filtrar por `estado` (cualquier estado del enum, `Todas excepto descartadas` por defecto, o `Todas incluidas descartadas` con `estado=todas`).
  - Filtrar por `modalidad` (`remoto`, `hibrido`, `presencial`).
  - Paginar de 50 en 50 (`LIMITE_OFERTAS_POR_DEFECTO`) manteniendo filtros en `Anterior`/`Siguiente`.
  - Abrir el detalle haciendo clic en cualquier punto de la fila (`EnlaceFila`), respetando seleccion de texto, clic central y `Ctrl`/`Cmd + clic`.
  - Ver un resumen corto (140 caracteres) bajo el titulo cuando existe `puntuaciones.resumen`.
- **Que falta:**
  - Ordenaciones configurables (hoy siempre ordena por `puntuacion DESC NULLS LAST, id DESC`): falta ordenar por `primera_vez`, empresa o sueldo.
  - Mostrar la fecha de deteccion (`primera_vez`) en la tabla.
  - Filtros adicionales: por empresa, por rango de puntuacion, solo `Sin puntuar`, ofertas `desaparecida = true`, y los filtros sobre datos estructurados de #172 (`zona_ubicacion`, `sueldo_min`, `contrato`, `experiencia`).
  - Acciones rapidas por fila en el listado (marcar `interesa` o `descartada` sin entrar al detalle).
- **Caso critico: ofertas `rechazada_por_agente` frente a descartadas por reglas deterministas:**
  - Cuando Claude rechaza una oferta, `guardarPuntuacion` inserta la puntuacion con motivo y pone `estados_oferta.estado = 'rechazada_por_agente'`. En `/ofertas` se oculta por defecto y tiene su filtro especifico (`Rechazada por el agente`).
  - En cambio, cuando `evaluarOferta` (`apps/worker/src/scoring/reglas.ts`) descarta una oferta antes de llamar a Claude (`apps/worker/src/run.ts`), solo incrementa el contador en memoria `ofertasDescartadas`: **no guarda ninguna fila en `puntuaciones` ni cambia `estados_oferta.estado`**. Esa oferta queda en `estado = 'nueva'` con `puntuacion = null`, aparece al final de `/ofertas` etiquetada como `Sin puntuar` (indistinguible de las ofertas que esperan por tope diario o fallo de `claude -p`) y vuelve a evaluarse en cada pasada durante 7 dias (`listarPendientesPuntuar`).

### 2.3 Detalle de oferta (`/ofertas/[id]` y `POST /api/ofertas/[id]`)

- **Que se puede hacer hoy:**
  - Ver cabecera con titulo, empresa, insignia de puntuacion y estado, aviso si `desaparecida = true`, metadatos (`ubicacion` con modalidad, `sueldo`, `primeraVez`, `ultimaVez`, `puntuacion`, `motivo`) y enlace `Ver oferta original` validado (`http`/`https`).
  - Leer `resumen`, descripcion estructurada (`estructurarDescripcion` con scroll propio en pantalla ancha) y tabla `Desglose de la puntuacion` (`variables`, `penalizaciones`, `total`).
  - Cambiar estado con un clic (`Interesa`, `Aplicada`, `Descartada`, y `Pasar a nueva` si esta en `rechazada_por_agente`) preservando `cvEnviado` y `nota`.
  - Editar manualmente `estado`, `Fecha de envio del CV` (guardada como primera linea `CV enviado: AAAA-MM-DD` en `estados_oferta.notas`) y `nota` (hasta 2000 caracteres).
- **Que falta:**
  - Enlazar el nombre de la empresa a `/empresas/[id]` o filtrar `/ofertas?q=...`.
  - Conservar los filtros/pagina de `/ofertas` al pulsar `Volver a ofertas` y permitir ir a la oferta anterior/siguiente del listado.
  - Mostrar metadatos que ya existen en BD: `puntuaciones.modelo`, `puntuaciones.creada_en`, `desglose.prioridad` y `estados_oferta.actualizado_en`.
  - Mostrar la ficha estructurada de #172 (requisitos, idiomas, contrato, experiencia, sueldo normalizado y evidencias).
  - Mostrar los `envios` de correo asociados a esa oferta y acciones bajo demanda (recalcular puntuacion o reextraer, previstas en #146 y #173).

### 2.4 Empresas (`/empresas` y accion `decidirEmpresa`)

- **Que se puede hacer hoy:**
  - Listar empresas paginadas de 50 en 50, ordenadas por estado (`candidata`, `aprobada`, `descartada`) y nombre.
  - Filtrar por `estado`.
  - Ver `Nombre`, `ATS` (con aviso `Sin conector` si esta aprobada sin conector o sin `atsSlug`), `Estado`, `Ofertas activas`, `Ultima pasada` (fecha y resultado) y botones `Aprobar`/`Descartar` unicamente para empresas `candidata`.
- **Que falta:**
  - **Filas no clicables y ausencia de `/empresas/[id]`:** no se puede abrir una empresa para ver `url_empleo`, `ats_slug`, `creada_en`, el listado de sus ofertas (activas y desaparecidas), su historial de pasadas y sus errores propios.
  - Busqueda por nombre y filtro por ATS o por `Sin conector`.
  - Alta manual de empresa desde la web, edicion de `ats` / `ats_slug` / `url_empleo` y cambio de estado para empresas que ya estan `aprobada` o `descartada` (hoy `actualizarEstadoEmpresa` solo permite transicionar desde `candidata`).

### 2.5 Ejecuciones (`/ejecuciones`)

- **Que se puede hacer hoy:**
  - Listar pasadas paginadas de 50 en 50 ordenadas por `inicio DESC, id DESC`.
  - Ver `Inicio` (`Europe/Madrid`), `Duracion` (`duracionMs` o `En curso`), `Resultado` (`OK`, `Parcial`, `Error`, `En curso`), `Ofertas nuevas` y `Errores por empresa` colapsados en 6 codigos (`sin_conector`, `error_conector`, `sin_ofertas`, `error_puntuacion`, `tope_diario`, `error_general`) con numero de ocurrencias.
- **Que falta:**
  - **Filas no clicables y ausencia de `/ejecuciones/[id]`:**
    - **Errores completos:** hoy `clasificarErrorEjecucion` descarta `error.mensaje`; no se ve el codigo HTTP o causa saneada por empresa, ni cuantos dias lleva una empresa sin ofertas, ni cuantas ofertas dejo sin puntuar el tope diario.
    - **Ofertas de cada pasada:** no se puede ver ni navegar a las ofertas nuevas o desaparecidas de esa ejecucion.
    - **Resumen numerico de la pasada:** `ResumenPasada` calcula en memoria `empresas`, `ofertasDesaparecidas`, `ofertasPuntuadas`, `ofertasRechazadas`, `ofertasDescartadas`, `ofertasSinPuntuar`, `ofertasPendientes` y `claude`, pero ninguno se persiste en `ejecuciones` ni se muestra en la web.
  - Filtros por resultado (`error`, `parcial`, `ok`, `en_curso`) o rango de fechas, y boton para lanzar una pasada a demanda.

### 2.6 Calibracion (`/calibracion`)

- **Que se puede hacer hoy (solo lectura):**
  - Ver cuantas ofertas positivas (`interesa`, `aplicada`, `entrevista`) y cuantas `descartada` hay, con su puntuacion mas reciente y su desglose. Solo cuentan ofertas con puntuacion, sin `motivo_descarte` y en esos estados.
  - Ver por variable del baremo los puntos y el factor medios de cada grupo, la diferencia (positivas menos descartadas) y el orden por diferencia absoluta. Las medias solo usan las ofertas cuyo desglose incluye la variable.
  - Ver las discrepancias: descartadas con puntuacion igual o superior a 70 y positivas con 40 o menos, con enlace a `/ofertas/[id]`, estado, puntuacion y desglose resumido (variables y penalizaciones con puntos).
  - Avisos de `pocos datos` si un grupo tiene menos de 10 ofertas, y numero de ofertas sin desglose.
  - No muestra texto de la oferta ni el resumen de la puntuacion.
- **Que falta:**
  - Sin escritura: no recalcula puntuaciones ni cambia estados desde esta pantalla.
  - Sin historial de puntuaciones (solo la mas reciente de cada oferta), sin filtros por fecha o por empresa y sin exportacion.

### 2.7 Exportacion CSV (`GET /api/exportar`)

- **Que se puede hacer hoy:**
  - Descargar `candidaturas.csv` con `empresa`, `puesto`, `fecha`, `estado`, `nota` y `enlace` de todas las ofertas en estado `aplicada` o `entrevista` (incluidas desaparecidas), con escape RFC 4180 y proteccion contra inyeccion de formulas.
- **Que falta:**
  - Exportar segun los filtros activos de `/ofertas` o permitir elegir estados (por ejemplo `interesa`).
  - Incluir `puntuacion`, `modalidad`, `sueldo` y estado del envio en `envios`.

### 2.8 Vistas inexistentes hoy en la web

- **Envios de candidaturas (`envios`):** no existe `/envios` ni API en `apps/web` para consultar candidaturas enviadas, pendientes por tope/pausa o fallidas con su mensaje de error.
- **Asistente conversacional (`asistente_mensajes`, `asistente_acciones`):** el servidor interno en el worker existe (#143), pero la interfaz web de chat, historial y confirmacion de propuestas (#144-#146) aun no esta implementada.

---

## 3. Problemas de usabilidad y de datos detectados en el codigo

1. **Aviso falso "no tiene conector todavia" cuando falta `ats_slug` (`apps/web/src/components/lista-empresas.tsx`):**
   `tieneConectorAts(fila.ats, fila.atsSlug)` devuelve `false` si falta `atsSlug`, aunque `fila.ats` si tenga conector (por ejemplo `"greenhouse"`). Al pintar el aviso, el componente solo comprueba `fila.ats ? ... : ...` y muestra `"Greenhouse no tiene conector todavia"` en lugar de indicar que falta el `ats_slug`.
2. **Etiquetas y conteo `descartadasOcultas` omiten `rechazada_por_agente` (`apps/web/src/app/ofertas/page.tsx` y `apps/web/src/components/lista-ofertas.tsx`):**
   `construirCondiciones` en `packages/db/src/queries/lista-ofertas.ts` oculta por defecto tanto `descartada` como `rechazada_por_agente`. Sin embargo, el selector dice `"Todas excepto descartadas"` / `"Todas incluidas descartadas"`, y cuando `total === 0` `OfertasPage` solo cuenta `{ estado: "descartada" }`: si todas las ofertas ocultas estan en `rechazada_por_agente`, el usuario ve `"Todavia no hay ofertas"` como si el sistema no hubiera corrido nunca.
3. **Texto roto con comillas vacias en el estado vacio de `/ofertas` (`apps/web/src/components/lista-ofertas.tsx`):**
   Cuando el usuario filtra solo por `modalidad` (con `q === ""`, `estado === undefined`), `hayFiltros` es `true` y `total === 0`; si ademas `descartadasOcultas > 0`, entra en la segunda rama del estado vacio y pinta literalmente `con la busqueda ""`.
4. **Ofertas descartadas por reglas quedan mezcladas con `Sin puntuar` (`apps/worker/src/run.ts`):**
   Las ofertas que `evaluarOferta` descarta por palabras clave, ubicacion o sueldo no reciben puntuacion ni estado propio. Quedan en `nueva` con `puntuacion = null`, aparecen en `/ofertas` como `Sin puntuar` y no muestran el motivo de descarte en `/ofertas/[id]`.
5. **Errores de validacion en `/ofertas/[id]` devuelven JSON 400 crudo al navegador (`apps/web/src/components/detalle-oferta.tsx` y `apps/web/src/app/api/ofertas/[id]/route.ts`):**
   `DetalleOferta` acepta una prop `error` para pintar `<p role="alert">`, pero `DetalleOfertaPage` nunca la pasa y el formulario usa `<form method="POST" action="/api/ofertas/[id]">`. Si falla la validacion (por ejemplo nota de mas de 2000 caracteres tras manipulacion o fecha invalida), el navegador navega a `/api/ofertas/[id]` mostrando JSON crudo `{"error":"..."}` en blanco.
6. **Columna `Ultima pasada` engañosa en `/empresas` (`packages/db/src/queries/empresas.ts`):**
   `calcularUltimaPasada` solo cruza `empresas` con la ultima fila de `ejecuciones` usando `empresa.creadaEn`:
   - Si una empresa se creo dias antes como `candidata` y se aprueba despues de la ultima pasada, muestra `OK` con la fecha de una pasada en la que no participo.
   - Si la ultima pasada acabo en `resultado = 'error'` (por fallo de BD al inicio), incluso una empresa sin conector (que normalmente muestra `No operativa`) pasa a pintar `Error` (`aprobadaSinConector && fila.ultimaPasadaResultado !== "error"`).
   - Los avisos `[WARNING] Sin ofertas desde hace X dias` no se distinguen porque `esErrorDeConectorEmpresa` ignora `[WARNING]`, mostrando `OK`.
7. **Conteo aproximado de ofertas nuevas y ejecuciones huerfanas `En curso` (`packages/db/src/queries/ejecuciones.ts`):**
   `ofertasNuevasSubconsulta` cuenta ofertas con `primera_vez` dentro del intervalo `[inicio, fin]` de la ejecucion, sin una FK `ejecucion_id` en `ofertas`; ademas, si el worker muere a mitad de una pasada sin ejecutar `finalizarEjecucion`, la fila queda para siempre con `fin = null` y `resultado = null` (`En curso`).
8. **Paginacion con filtro `modalidad` carga todas las filas con `texto` completo (`packages/db/src/queries/lista-ofertas.ts`):**
   Cuando hay filtro `modalidad`, `contarOfertas` y `listarOfertas` descargan todas las filas no desaparecidas que cumplen el resto de filtros incluyendo `ofertas.texto` completo para evaluar `detectarModalidad` en TypeScript dos veces por peticion. Ademas, si el parametro `pagina` supera `totalPaginas`, la pagina muestra la ultima pagina pero no corrige la URL.
9. **Inconsistencia de zona horaria y formato de fechas:**
   `/empresas` y `/ejecuciones` formatean fechas en `Europe/Madrid` (`DD/MM/AAAA, HH:MM`), mientras `/ofertas/[id]` usa `primeraVez.toISOString().slice(0, 10)` y `ultimaVez.toISOString().slice(0, 10)` en UTC, lo que puede mostrar el dia anterior entre las 00:00 y las 01:59 hora local.
10. **`/icon.svg` bloqueado sin sesion en `apps/web/src/proxy.ts`:**
    El `matcher` de `proxy.ts` excluye `_next/static`, `_next/image` y `favicon.ico`, pero no `icon.svg`. Sin cookie de sesion, la peticion del navegador a `/icon.svg` recibe un `307` hacia `/login`.
11. **Detalles menores de interfaz y mantenimiento:**
    - `/ofertas/[id]` muestra la puntuacion dos veces en la cabecera (insignia arriba a la derecha y fila `Puntuacion` en la lista de metadatos).
    - El `<select>` de estado en `/ofertas/[id]` permite asignar manualmente `rechazada_por_agente`, que es un estado reservado al agente.
    - `Volver a ofertas` en `/ofertas/[id]` apunta siempre a `/ofertas` y pierde busqueda, filtros y pagina.
    - `FormularioAcceso` mantiene una rama muerta para `respuesta.status === 429` (`MENSAJE_DEMASIADOS_INTENTOS`), pero `POST /api/login` devuelve `401` uniforme tambien cuando salta el limitador.
    - `ATS_CON_CONECTOR` en `apps/web/src/lib/empresas/listado.ts` duplica a mano el mapa `conectores` de `apps/worker/src/conectores.ts`.

---

## 4. Propuesta priorizada de mejoras

Cada punto esta redactado como titulo de issue (Conventional Commits) y una frase de alcance, sin crear las issues en GitHub.

### Prioridad alta

1. `fix(web): corregir aviso de conector sin slug, estados vacios y validacion en detalle de oferta`
   Corregir el texto de `Sin conector` cuando falta `ats_slug`, incluir `rechazada_por_agente` en etiquetas y conteo de ocultas de `/ofertas`, evitar las comillas vacias cuando se filtra solo por modalidad, excluir `/icon.svg` del proxy y validar el formulario de `/ofertas/[id]` sin devolver JSON crudo.
2. `feat(web): vista de detalle de ejecucion con errores completos y resumen de la pasada`
   Hacer clicables las filas de `/ejecuciones` hacia `/ejecuciones/[id]` para mostrar los errores saneados completos por empresa, las ofertas nuevas/desaparecidas de esa pasada y los contadores de puntuacion de la ejecucion.
3. `feat(web): vista de detalle de empresa con enlace al portal, slug y ofertas asociadas`
   Hacer clicables las filas de `/empresas` hacia `/empresas/[id]` para mostrar `url_empleo`, `ats_slug`, `creada_en`, sus ofertas asociadas y su historial de pasadas y errores.
4. `fix(web): diferenciar en el listado las ofertas descartadas por reglas de las pendientes de puntuar`
   Registrar motivo o estado especifico para las ofertas descartadas por `evaluarOferta` de modo que no aparezcan en `/ofertas` como `Sin puntuar` ni se reintenten 7 dias seguidos.

### Prioridad media

5. `feat(web): ordenacion por fecha, filtro de desaparecidas y acciones rapidas en /ofertas`
   Anadir columna y ordenacion por `primera_vez` en `/ofertas`, selector para incluir ofertas desaparecidas o sin puntuar, y botones de cambio rapido de estado sin entrar al detalle.
6. `feat(web): gestion completa de empresas desde la web (busqueda, edicion de ATS y cambio de estado)`
   Anadir busqueda por nombre y filtro por ATS en `/empresas`, formulario de alta/edicion de `ats`, `ats_slug` y `url_empleo`, y cambio de estado tambien para empresas ya aprobadas o descartadas.
7. `feat(web): seguimiento de envios de candidaturas por correo en la web`
   Anadir la vista `/envios` y el bloque de envios en `/ofertas/[id]` para consultar candidaturas enviadas, pendientes por tope/pausa, fallos saneados y alertas de reservas huerfanas.
8. `fix(db): registrar resultado real por empresa en cada pasada y contadores de ejecucion`
   Persistir en `ejecuciones` (o tabla auxiliar) los contadores de `ResumenPasada` y el resultado real por empresa para corregir los falsos `OK`/`Error` de `/empresas` y las ejecuciones colgadas `En curso`.

### Prioridad baja

9. `feat(web): cerrar sesion y recordar la ruta de destino al iniciar sesion`
   Anadir `POST /api/logout` con boton en la cabecera y parametro de retorno seguro en `/login` tras expirar la sesion.
10. `fix(web): unificar formato de fechas en Europe/Madrid y completar metadatos en /ofertas/[id]`
    Formatear `primera_vez`, `ultima_vez`, `actualizado_en` y `puntuaciones.creada_en` en `Europe/Madrid`, mostrar `modelo` y `desglose.prioridad` en `/ofertas/[id]`, y conservar los filtros al volver al listado.
11. `feat(web): ampliar exportacion CSV con filtros activos y datos de seguimiento`
    Permitir exportar desde `/api/exportar` con los filtros actuales de `/ofertas` o seleccion de estados e incluir `puntuacion`, `modalidad` y `sueldo`.

### Cobertura ya planificada en issues abiertas

Para no duplicar trabajo ya definido en el backlog, quedan fuera de la lista anterior las mejoras que ya tienen issue abierta:
- `#172` (`feat(web): ficha estructurada y filtros por datos extraidos`), dependiente de `#170` y `#171` sobre las 19 columnas de extraccion de `#169`.
- `#144`, `#145` y `#146` para la interfaz web del chat del asistente y sus acciones con confirmacion sobre `asistente_mensajes` y `asistente_acciones`.
- `#124` sobre la pasada que termina en error y el detalle de empresa que falla.
- `#54` para completar el flujo de redaccion y envio de candidaturas por correo desde Telegram sobre la tabla `envios`.
