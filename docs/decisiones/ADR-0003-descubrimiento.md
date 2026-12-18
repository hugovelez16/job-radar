# ADR-0003: Fuentes para descubrir empresas

Estado: aceptada (2026-12-18). Desarrolla la seccion "Descubrimiento de empresas" de ADR-0001.

## Contexto

El worker vigila solo empresas aprobadas. Para proponer empresas nuevas busca ofertas por los puestos de `config/perfil.yaml` en fuentes de agregacion, extrae la empresa y la deja como `candidata`. La fuente tiene que poder leerse sin login, sin captcha y sin saltarse limites (CLAUDE.md, regla 9), y de la oferta solo se guarda el nombre de la empresa: los datos de ofertas no se republican.

## Fuentes probadas (2026-12-18)

Una peticion por fuente con `User-Agent` identificable.

| Fuente | Resultado | Decision |
|---|---|---|
| Himalayas, `GET /jobs/api/search?q=<puesto>&country=Spain` | JSON publico y documentado, sin clave. Filtra por pais. Con `q=devops` devolvio 437 ofertas, casi todas de consultoras e integradores con puestos en Espana. Da `companyName` y `companySlug`, sin web de empleo. Pide enlazar a la fuente y no reenviar las ofertas a otros portales. Cachea las busquedas una hora. Su pagina de oferta devuelve 403 a clientes automaticos | Se usa |
| Jobicy, `GET /api/v2/remote-jobs?geo=spain&tag=...` | JSON publico. El filtro `tag` apenas filtra: con puestos de DevOps y cloud devolvio sobre todo ofertas comerciales y de producto | No se usa |
| Remotive, `GET /api/remote-jobs?search=` | JSON publico. No filtra por pais y las ofertas son sobre todo de EE. UU. | No se usa |
| RemoteOK y Arbeitnow | JSON publico. RemoteOK es sobre todo de EE. UU. y Arbeitnow, de Alemania | No se usan |
| InfoJobs, API oficial | Exige registrar una aplicacion y enviar `client_id` y `client_secret` (sin ellos responde 401). Seria un secreto nuevo | No se usa por ahora. Se puede anadir en otra issue si hace falta |
| Tecnoempleo | El `robots.txt` permite las busquedas pero prohibe `alertas-empleo-rss.php`. No hay API: solo HTML, que es el ultimo recurso (ADR-0001) | No se usa |
| LinkedIn e Indeed | Sus condiciones prohiben la extraccion automatica. A escala hacen falta proxies, y aparecen captcha y bloqueos | Fuera |
| JobSpy | Libreria de Python que lee LinkedIn, Indeed, Glassdoor y Google Jobs, con los mismos problemas que esas fuentes. No da nada que no de leer una API publica directamente, y anade Python al stack | Fuera |

## Decision

- **Fuente**: la busqueda de Himalayas con `country=Spain`. Cada pasada hace una peticion por puesto prioritario o aceptable del perfil, con dos segundos entre peticiones y solo la primera pagina.
- **ATS**: Himalayas no da la web de empleo de la empresa. Por eso el worker prueba como mucho dos slugs derivados del nombre (el slug de Himalayas y el nombre normalizado sin separadores) contra las APIs publicas que ya usan los conectores: Greenhouse, Lever y Ashby, en ese orden. Espera un segundo entre peticiones, no reintenta y para en el primer acierto. Con acierto, la empresa se guarda con ese ATS y slug, y `url_empleo` apunta al tablon publico del ATS. Sin acierto, `url_empleo` es la pagina de la empresa en Himalayas, que lista sus ofertas, y el ATS queda vacio. El detector de `detectar-ats.ts` se aplicara cuando haya una web de empleo propia.
- **Una sola vez**: antes de insertar se comparan los nombres normalizados (sin tildes, en minusculas y sin sufijos legales como S.L. o Inc.) con todas las empresas de la base de datos, en cualquier estado. La insercion ignora el conflicto en `(ats, ats_slug)`. No hace falta migracion.
- **Limites**: como mucho 30 empresas nuevas por ejecucion. La ejecucion es semanal: el lunes, en la pasada de la manana. Como esa pasada ocurre una vez al dia, el descubrimiento no corre mas de una vez por semana. Un fallo del descubrimiento se registra y no detiene el worker.

## Consecuencias

- Un slug puede coincidir con el de otra empresa en un ATS. La empresa queda como `candidata` y el usuario la revisa antes de aprobarla.
- Las empresas sin ATS reconocido necesitan que el usuario complete su web de empleo antes de que se puedan vigilar.
- Si Himalayas cambia su API o sus condiciones, el descubrimiento se queda sin fuente, pero la vigilancia diaria sigue igual.
