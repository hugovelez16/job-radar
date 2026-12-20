# Baremo de puntuacion

Analisis y propuesta de la issue #111. Sustituye el filtrado todo o nada de ubicacion y sueldo por dos pasos:

1. **Filtro duro** (`apps/worker/src/scoring/reglas.ts`): descarta lo que no sirve sin llamar al modelo.
2. **Baremo por variables** (`apps/worker/src/scoring/baremo.ts`): ordena lo que queda con una puntuacion de 0 a 100 explicable, que se guarda con su desglose por variable.

Todos los numeros viven en `config/perfil.yaml` (secciones `ubicacion` y `baremo`) y se editan sin tocar codigo. El worker valida el perfil al arrancar y no arranca si los pesos no cuadran.

## Problema de partida

- `evaluarUbicacion` daba por valida cualquier oferta con `remote`, `anywhere` o `worldwide`, sin mirar la region: entraban ofertas `Remote - US` o `Remote (LATAM)`.
- Una oferta presencial que no fuera de Granada se descartaba siempre, tambien en Madrid o Lisboa.
- `evaluarSueldo` solo descartaba por debajo del minimo: no distinguia un buen sueldo de uno justo.
- El modelo devolvia un numero de 0 a 100 sin desglose: no se podia explicar por que una oferta puntuaba 78, y dos llamadas con la misma oferta podian dar numeros distintos.

## Decisiones del propietario (issue #111)

1. Presencial o hibrido fuera de Europa: se descarta, sin excepciones.
2. Remoto: el pais da igual, pero se debe poder trabajar en espanol o en ingles.
3. Remoto sin pais o abierto a cualquier lugar: se acepta y puntua por huso horario y moneda, por debajo de uno europeo comparable. Si limita a una region fuera de Europa, se descarta o penaliza.
4. Europa = Europa geografica, incluidos Reino Unido y Suiza. **Supuesto a confirmar en el PR.** Es la lista `ubicacion.zonas.europa` de `config/perfil.yaml`.

## Fuentes de datos en la oferta

`OfertaNormalizada` tiene `titulo`, `texto`, `ubicacion` (texto libre) y `sueldo` opcional. Lo que da cada ATS (fixtures de `apps/worker/tests/fixtures/` y conectores):

| Campo | Greenhouse | Lever | Ashby | Workday |
|---|---|---|---|---|
| `ubicacion` | `location.name` (`Madrid`, `Remote - Spain`) | `categories.location` | `location` | `locationsText` o `location` del detalle (`Madrid`, `Remoto`) |
| `sueldo` | `pay_input_ranges` como `min-max MON` (sin periodo, se asume anual) | `salaryRange` como `min-max MON/periodo` | `compensation` como `min-max MON/periodo` | no publica |
| Modalidad | solo en el texto de `ubicacion` o en el cuerpo | `workplaceType` (no normalizado hoy) | `isRemote` (no normalizado hoy) | texto |
| Contrato, idioma, huso, tipo de empresa | solo en el cuerpo (`texto`) | idem | idem | idem |

Consecuencia: ubicacion y sueldo tienen un formato estable y se tratan con codigo. Contrato, idioma, region de contratacion, huso y encaje del puesto estan en texto libre y los juzga el modelo. Normalizar `workplaceType` o `isRemote` en los conectores queda fuera de alcance (la issue no cambia conectores); el texto de `ubicacion` suele llevar ya `Remote` o `Hybrid`.

## Filtro duro

Cada parte del campo `ubicacion` (separado por `;`, `|` o salto de linea) se clasifica en una **modalidad** y una **zona**:

- Modalidad: `remoto` si contiene `remoto`, `remote`, `teletrabajo`, `anywhere`, `worldwide`, `work from home`, `wfh` o `distributed`; `hibrido` si contiene `hibrido` o `hybrid`; si no, `presencial`.
- Zona: se buscan las palabras de `ubicacion.zonas` como palabra completa (sin tildes, minusculas).
  - Si la parte nombra `fuera_de_europa`, o su ultimo tramo tras una coma es un sufijo de `ubicacion.sufijos_estado_fuera_de_europa` (`Raleigh, NC`), la zona es `fuera_de_europa`, salvo que la misma parte nombre tambien un termino de `ubicacion.europa_explicita` (`Europe`, `EMEA`, `EU`, `Spain`...). Asi las ciudades homonimas no cuentan como cercanas: `Cordoba, Argentina`, `Leon, Mexico`, `Cambridge, MA, USA` o `London, Ontario, Canada` son de fuera de Europa, y `Remote - US or Europe` sigue siendo Europa.
  - Si no, gana la zona mas concreta: `granada`, `andalucia`, `espana`, `europa`.
  - El sufijo `DE` (Delaware) no esta en la lista porque choca con Alemania (`Berlin, DE`).

Con las dos sale el **nivel**:

| Modalidad | Zona | Nivel | Filtro |
|---|---|---|---|
| Presencial o hibrido | granada | `granada` | pasa si esta en `aceptadas` |
| Presencial o hibrido | andalucia | `andalucia` | idem |
| Presencial o hibrido | espana | `espana` | idem |
| Presencial o hibrido | europa | `europa` | idem |
| Presencial o hibrido | fuera_de_europa | `fuera_de_europa` | **descarta siempre** (decision 1) |
| Presencial o hibrido | ninguna | `desconocida` | pasa con aviso (`senal_debil`) |
| Remoto | granada, andalucia o espana | `remoto_espana` | pasa si esta en `aceptadas` |
| Remoto | europa | `remoto_europa` | idem |
| Remoto | ninguna (`Remote`, `Worldwide`, `Anywhere`) | `remoto_global` | idem (decision 3) |
| Remoto | fuera_de_europa | `remoto_fuera_de_europa` | **descarta siempre** (decision 3) |

Si la oferta tiene varias partes, cuenta la de mayor factor de ubicacion (`New York; London` pasa como `europa`). Una parte no reconocida (`desconocida`) solo cuenta si ninguna otra parte tiene un nivel reconocido de Europa o remoto, aunque su factor sea mayor que el de `europa`. Un campo vacio es `desconocida`.

Limite conocido: una ciudad de fuera de Europa que no esta en las listas y no lleva pais ni sufijo de estado (por ejemplo, `Raleigh` a secas) queda como `desconocida` y pasa con aviso y factor bajo. Se corrige anadiendola a `ubicacion.zonas.fuera_de_europa`.

Por que se descarta, y no se penaliza, el remoto limitado a una region de fuera: `Remote - US` casi siempre exige residir o tener permiso de trabajo alli, que el candidato no tiene; penalizarlo solo llenaria la lista de ofertas imposibles, que es justo el problema de partida. Las ofertas `Remote` sin region que en el texto exigen residir en otro sitio no se pueden detectar por el campo de ubicacion: ahi entra el modelo con `region_contratacion` y una penalizacion fuerte.

Por que una ubicacion no reconocida pasa: descartar por no reconocer una ciudad (por ejemplo, un pueblo espanol que no esta en la lista) perderia ofertas buenas. Pasa con el factor `desconocida` (0,4), por debajo de cualquier nivel espanol o remoto europeo, y el modelo sigue pudiendo penalizar por region.

**Sueldo en el filtro.** Se mantiene el descarte por maximo anual por debajo de `sueldo.minimo_orientativo`, pero solo en los niveles que implican mudanza (`andalucia`, `espana`, `europa`). En `granada`, `remoto_*` y `desconocida` pasa con factor 0 de sueldo, como dice el perfil: "Por debajo de 20.000 se valora solo en Granada o remoto. Con mudanza no." El sueldo en otra moneda se convierte con `baremo.sueldo.tipos_de_cambio`; si la moneda no esta en la tabla o el periodo no es anual ni mensual, no se descarta.

Los descartes por titulo (`descartes`) y el aviso por anos de experiencia no cambian.

## Variables del baremo

| Variable | Fuente | Quien la calcula | Valores y factor por defecto |
|---|---|---|---|
| `ubicacion` | campo `ubicacion` | codigo | nivel del filtro: `granada` 1, `remoto_espana` 1, `remoto_europa` 0,85, `andalucia` 0,7, `remoto_global` 0,6, `espana` 0,5, `europa` 0,35, `desconocida` 0,4 |
| `sueldo` | campo `sueldo` | codigo | punto medio del rango en EUR brutos anuales: 0 en el minimo orientativo o por debajo, 1 en `objetivo` (35.000) o por encima, lineal entre ambos; sin dato 0,5 |
| `experiencia` | titulo y texto (`N anos de experiencia`, `N+ years`) | codigo | 1 hasta `aviso_sobre_anos` (3); resta 0,25 por cada ano de mas (5 anos: 0,5; 7 o mas: 0) |
| `ambitos` | titulo y texto | codigo | palabras clave de `ambitos_que_suben_puntuacion`: ninguno 0, uno 0,7, dos o mas 1 |
| `puesto` | titulo y texto | modelo | `prioritario` 1, `aceptable` 0,6, `baja_prioridad` 0,25, `fuera` 0 (segun `puestos` y `descartes` del perfil) |
| `aprendizaje` | texto | modelo | `alto` 1, `medio` 0,5, `bajo` 0,1 (mentoria, formacion, certificaciones, stack moderno, puesto junior o de crecimiento) |
| `tipo_empresa` | texto | modelo | `preferida` 1, `posible` 0,6, `otra` 0,3, `desconocida` 0,5 (segun `tipos_de_empresa`) |
| `contrato` | texto | modelo | `indefinido` 1, `temporal_con_opcion_a_indefinido` 0,8, `temporal` 0,4, `freelance` 0,3, `desconocido` 0,6 |

Penalizaciones (puntos que se restan al total, juicio del modelo):

| Penalizacion | Cuando | Puntos |
|---|---|---|
| `idioma_no_compatible` | la oferta exige un idioma distinto de espanol o ingles (decision 2) | 60 |
| `region_no_compatible` | el texto limita la contratacion a una region donde el candidato no puede trabajar (residencia, permiso, ciudadania) | 60 |
| `huso_no_compatible` | remoto que exige solaparse con un huso incompatible con Europa (por ejemplo, horario de la costa oeste de EE. UU.) | 20 |

Una penalizacion de 60 deja cualquier oferta por debajo de 40: queda al final de la lista sin desaparecer, por si el modelo se equivoca. `huso_no_compatible` solo se aplica si la modalidad es remota.

### Huso horario y moneda en el remoto (decision 3)

- El remoto sin region (`remoto_global`, 0,6) puntua por debajo del remoto europeo (0,85) y del espanol (1). Es la diferencia "por debajo de uno europeo comparable".
- La moneda entra por el sueldo: un sueldo en USD o GBP se convierte con un cambio orientativo editable; uno en una moneda que no esta en la tabla cuenta como sin dato (0,5), sin penalizar.
- El huso lo juzga el modelo: si exige horario incompatible con Europa, resta 20.

### Variables consideradas y descartadas

- **Gran ciudad frente a ciudad pequena** (`fuera_de_granada: solo si no es gran ciudad`): no se modela aparte. Madrid y Barcelona caen en `espana` (0,5), igual que una ciudad pequena fuera de Andalucia. Separarlas exige otra lista de ciudades y otro factor; se puede anadir si el propietario lo pide.
- **Antiguedad de la oferta**: ya la gestiona la pasada (ofertas desaparecidas). No dice nada del encaje.
- **Tamano de empresa**: lo cubre `tipo_empresa`.
- **Guardias, viajes, beneficios**: aparecen poco y sin formato; el modelo los puede citar en los motivos, pero no puntuan.
- **Visado o permiso de trabajo**: lo cubre `region_no_compatible`.

## Que calcula el codigo y que el modelo

Regla: lo medible lo calcula el codigo (determinista y testeable sin red); lo que exige leer el texto lo juzga el modelo, pero solo clasificando en valores cerrados.

- **Codigo**: filtro duro, `ubicacion`, `sueldo`, `experiencia`, `ambitos`, la suma y las penalizaciones.
- **Modelo** (`claude -p` con `--json-schema`): devuelve una clasificacion, no un numero: `puesto`, `aprendizaje`, `tipo_empresa`, `contrato`, `idioma`, `region_contratacion`, `huso_horario` (cada uno con valores cerrados, incluido "desconocido") y de 1 a 5 motivos breves. Recibe solo la oferta y el perfil (regla 10). Del perfil se omiten `ubicacion.zonas`, `ubicacion.europa_explicita`, `ubicacion.sufijos_estado_fuera_de_europa` y `baremo`: son listas y numeros que usa el codigo, no el modelo, y solo gastarian tokens o sesgarian la clasificacion.

**Combinacion**:

```
puntuacion = redondeo( suma(peso_v * factor_v) - suma(penalizaciones) ), acotada a [0, 100]
```

Los pesos son enteros que suman 100 y los factores van de 0 a 1, asi que la suma esta entre 0 y 100 sin normalizar. Como el modelo solo elige entre valores cerrados, el numero sale de un conjunto finito: la misma oferta con el mismo perfil y la misma clasificacion da siempre el mismo numero, y dos ofertas se pueden comparar variable a variable. La funcion que combina es pura (no lee la hora ni la red) y tiene tests propios.

## Prioridades: sueldo, cercania y aprendizaje

`prioridad_principal` no multiplica pesos sueltos: elige un **juego de pesos completo** de `baremo.pesos`. Asi cada juego se lee entero, suma 100 y se puede ajustar sin efectos cruzados.

| Variable | aprender | sueldo | estabilidad | flexibilidad |
|---|---|---|---|---|
| puesto | 25 | 20 | 20 | 20 |
| aprendizaje | 20 | 5 | 5 | 10 |
| ubicacion | 20 | 20 | 20 | 35 |
| ambitos | 10 | 10 | 5 | 10 |
| sueldo | 10 | 30 | 15 | 10 |
| tipo_empresa | 5 | 5 | 15 | 5 |
| contrato | 5 | 5 | 15 | 5 |
| experiencia | 5 | 5 | 5 | 5 |

Propuesta para el perfil actual (`aprender`), con su razon:

- **Puesto (25) y aprendizaje (20) suman 45.** Es la prioridad declarada: un primer empleo en DevOps o cloud donde se aprenda vale mas que cualquier otra cosa.
- **Ubicacion (20).** Granada o remoto en Espana es lo preferido, pero el perfil acepta salir. La diferencia entre Granada y Madrid es de 10 puntos (20 x (1 - 0,5)).
- **Sueldo (10).** El perfil pone el sueldo como restriccion (minimo orientativo), no como objetivo. La diferencia entre un sueldo de 35.000 y uno no publicado es de 5 puntos.
- **Ambitos (10).** AWS, cloud, redes y seguridad son lo que suma al perfil; es un desempate entre puestos parecidos.
- **Tipo de empresa, contrato y experiencia (5 cada uno).** Matizan, no deciden: el perfil no descarta por experiencia y acepta startup y temporal con opcion.

**Conflicto resuelto**: con `aprender`, mudarse por sueldo casi nunca compensa: pasar de Granada a Madrid cuesta 10 puntos de ubicacion y el mejor sueldo frente a uno no publicado da 5. Coincide con el perfil ("con mudanza solo si el sueldo lo compensa", y por debajo del minimo ni se considera). Si la prioridad pasa a `sueldo`, el mismo salto da hasta 15 puntos de sueldo y si compensa la mudanza. Para cambiar el criterio basta con cambiar `prioridad_principal` o los numeros del juego.

## Ejemplos trabajados

Ofertas ficticias, perfil actual (`prioridad_principal: aprender`). Puntos = peso x factor.

### 1. Cloud Engineer Junior, hibrido en Granada

Ubicacion `Hybrid - Granada, Spain`; sueldo `26000-30000 EUR/ano`; consultora IT; contrato indefinido; texto con AWS y redes; pide 2 anos. Modelo: puesto `prioritario`, aprendizaje `alto`, tipo `preferida`, contrato `indefinido`, idioma, region y huso compatibles.

| Variable | Peso | Factor | Puntos |
|---|---|---|---|
| puesto | 25 | 1 | 25 |
| aprendizaje | 20 | 1 | 20 |
| ubicacion (`granada`) | 20 | 1 | 20 |
| ambitos (dos) | 10 | 1 | 10 |
| sueldo (medio 28.000) | 10 | 0,53 | 5,33 |
| tipo_empresa | 5 | 1 | 5 |
| contrato | 5 | 1 | 5 |
| experiencia (2 anos) | 5 | 1 | 5 |
| **Total** | | | **95** |

### 2. Network Engineer, presencial en Madrid, sin sueldo

Ubicacion `Madrid, Spain`; sin sueldo; banca; indefinido; texto con redes y firewalls; no pide anos. Modelo: puesto `aceptable`, aprendizaje `medio`, tipo `preferida`, contrato `indefinido`, todo compatible.

| Variable | Peso | Factor | Puntos |
|---|---|---|---|
| puesto | 25 | 0,6 | 15 |
| aprendizaje | 20 | 0,5 | 10 |
| ubicacion (`espana`) | 20 | 0,5 | 10 |
| ambitos (uno) | 10 | 0,7 | 7 |
| sueldo (sin dato) | 10 | 0,5 | 5 |
| tipo_empresa | 5 | 1 | 5 |
| contrato | 5 | 1 | 5 |
| experiencia | 5 | 1 | 5 |
| **Total** | | | **62** |

### 3. Site Reliability Engineer, remoto worldwide en USD

Ubicacion `Remote - Worldwide`; sueldo `60000-80000 USD/ano`; startup; contrato de colaborador externo; texto con AWS; pide 5 anos; exige solaparse con el horario del Pacifico. Modelo: puesto `aceptable`, aprendizaje `medio`, tipo `posible`, contrato `freelance`, idioma y region compatibles, huso `no_compatible`.

| Variable | Peso | Factor | Puntos |
|---|---|---|---|
| puesto | 25 | 0,6 | 15 |
| aprendizaje | 20 | 0,5 | 10 |
| ubicacion (`remoto_global`) | 20 | 0,6 | 12 |
| ambitos (uno) | 10 | 0,7 | 7 |
| sueldo (medio 70.000 USD = 64.400 EUR) | 10 | 1 | 10 |
| tipo_empresa | 5 | 0,6 | 3 |
| contrato | 5 | 0,3 | 1,5 |
| experiencia (5 anos) | 5 | 0,5 | 2,5 |
| Penalizacion `huso_no_compatible` | | | -20 |
| **Total** | | | **41** |

### 4. Platform Engineer, remoto en Alemania con aleman obligatorio

Ubicacion `Remote, Germany`; sin sueldo; empresa sin identificar; contrato sin indicar; texto con cloud; exige aleman C1. Modelo: puesto `prioritario`, aprendizaje `medio`, tipo `desconocida`, contrato `desconocido`, idioma `no_compatible`.

Suma de variables: 25 + 10 + 17 (`remoto_europa`, 0,85) + 7 + 5 + 2,5 + 3 + 5 = 74,5. Menos 60 por idioma: **15** (14,5 redondeado). Queda al final de la lista, con el motivo a la vista.

### 5. DevOps Engineer, `Remote - US`

Nivel `remoto_fuera_de_europa`: **descartada por el filtro duro**, sin llamar al modelo ni gastar tope diario.

## Desglose guardado

La tabla `puntuaciones` anade la columna `desglose` (`jsonb`, admite nulos; migracion `0002`). Forma:

```json
{
  "version": 1,
  "prioridad": "aprender",
  "variables": [
    { "variable": "puesto", "peso": 25, "factor": 1, "puntos": 25, "detalle": "prioritario" }
  ],
  "penalizaciones": [
    { "variable": "huso_no_compatible", "puntos": 20, "detalle": "no_compatible" }
  ],
  "total": 95
}
```

`puntuacion` sigue siendo la columna con la que se ordena `/ofertas`. Las filas anteriores tienen `desglose` nulo: siguen ordenandose por su numero y el detalle muestra solo el motivo. Recalcular las puntuaciones antiguas queda fuera de alcance.

## Como ajustar el baremo

- Cambiar un peso: editar `baremo.pesos.<prioridad>` manteniendo la suma en 100.
- Cambiar cuanto vale un nivel o un valor: editar `baremo.factores` (de 0 a 1).
- Anadir una ciudad o pais: anadirlo a la lista de su zona en `ubicacion.zonas`. Una ciudad espanola que falte cae en `desconocida` (0,4, por debajo de `espana`); la lista de `espana` cubre capitales de provincia, comunidades autonomas, los municipios grandes de Madrid y Barcelona y otros habituales en ofertas. Las ofertas ya guardadas no se reprocesan: se recalculan una a una.
- Dejar de aceptar un nivel (por ejemplo, presencial en Europa): quitarlo de `ubicacion.aceptadas`.

El worker valida al arrancar: juegos con las ocho variables, enteros de 0 a 100 que suman 100, un juego para la `prioridad_principal` elegida, factores entre 0 y 1, penalizaciones entre 0 y 100 y `sueldo.objetivo` por encima de `minimo_orientativo`. Si algo falla, el worker no arranca y el error dice que campo es.
