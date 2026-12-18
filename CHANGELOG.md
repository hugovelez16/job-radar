# Changelog

Formato basado en Keep a Changelog. Cada PR anade su linea en `[Unreleased]` con `(#n)`.

## [Unreleased]

### Anadido
- Resumen diario por Telegram en `apps/worker/src/bot`: tras la pasada de la manana (la primera hora de `JOB_RADAR_HORAS`) envia las ofertas nuevas con puesto, empresa, ubicacion, sueldo si lo hay y enlace a `${WEB_BASE_URL}/ofertas/<id>`, dividido en mensajes de hasta 4096 caracteres; sin ofertas nuevas manda un mensaje corto o nada segun `RESUMEN_SIN_OFERTAS` (`mensaje` o `ninguno`); solo escribe a `TELEGRAM_CHAT_ID` (`esChatAutorizado` descarta cualquier otro chat), el token se sanea en los errores y la consulta `listarOfertasNuevasDesde` vive en `packages/db`, sin migracion, con tests con un cliente de Telegram simulado (#9)
- Puntuacion de ofertas con `claude -p` en `apps/worker/src/scoring`: `puntuarOferta` y `puntuarLote` llaman al CLI sin herramientas (`--tools ""`, `--disallowedTools "mcp__*"`, `--strict-mcp-config`), con `--output-format json` y `--json-schema` (puntuacion 0-100 y motivos) validado con zod, la oferta por stdin delimitada como dato no confiable, entorno minimo del proceso y tope diario `CLAUDE_MAX_LLAMADAS_DIA`; si falla, no hay credito o se alcanza el tope, la oferta queda `sin_puntuar` sin lanzar error. La imagen del worker instala `@anthropic-ai/claude-code` y se autentica con `CLAUDE_CODE_OAUTH_TOKEN` (sin `--bare`). Tests con un `claude` falso (#11)
- Cron de dos pasadas diarias en `apps/worker` (horas configurables con `JOB_RADAR_HORAS`, por defecto 08:00 y 20:00 en `Europe/Madrid`, maximo dos): recorre las empresas aprobadas con el conector de su ATS, deduplica con upsert (oferta nueva en estado `nueva`), marca como desaparecidas las ofertas que dejan de verse sin borrarlas, hace pausa entre empresas, aisla los fallos por empresa, registra cada ejecucion con sus errores y avisa cuando una empresa devuelve cero ofertas varios dias seguidos; repositorio `crearRepositorioPasada` en `packages/db`, sin migracion (#8)
- Filtro por reglas deterministas en `apps/worker/src/scoring`: `cargarPerfil` valida `config/perfil.yaml` con zod (error claro con la ruta del campo) y `evaluarOferta` devuelve `{ decision, motivos }` descartando por palabras clave de `descartes` en el titulo, ubicacion no aceptada y sueldo publicado bajo el minimo; la ausencia de sueldo y los anos de experiencia nunca descartan (por encima del aviso se anota una senal debil), con tests sin red (#10)
- Conectores de Lever y Ashby en `apps/worker` (`fetchLever`, `fetchAshby`): reutilizan el cliente HTTP y los errores tipados del conector de Greenhouse, y Ashby normaliza el sueldo (minimo, maximo, moneda y periodo) cuando la API lo publica, con tests sobre respuestas grabadas sin acceso a red (#6)
- Conector de Greenhouse en `apps/worker`: tipo `OfertaNormalizada`, cliente HTTP con `User-Agent` identificable, timeout y hasta 3 reintentos con espera creciente, y error tipado `BoardNoEncontradoError` para boards inexistentes (404), con tests sobre respuestas grabadas sin acceso a red (#5)
- Detector de ATS por URL de empleo en `apps/worker` (`detectarAts`): una sola peticion con `User-Agent` identificable que busca enlaces, iframes y scripts de Greenhouse, Lever, Ashby, Workable, Recruitee, Personio y Workday y devuelve `{ ats, slug }` o `null`, con tests sobre HTML grabado y sin red (#7)
- Esquema Drizzle inicial en `packages/db` (`empresas`, `ofertas`, `puntuaciones`, `estados_oferta`, `ejecuciones`), migracion 0000 con nota de rollback, cliente `createDb` y `upsertOferta` idempotente, con tests contra PostgreSQL 16 (`TEST_DATABASE_URL`) (#3)
- Dockerfiles multi-stage de `apps/web` y `apps/worker` (node 22, solo dependencias de produccion, usuario `node`) y `.dockerignore` reforzado para subdirectorios (#4)
- Esqueleto del monorepo con npm workspaces (`apps/web`, `apps/worker`, `packages/db`): TypeScript estricto, ESLint, vitest, Next.js minimo y tests de humo, con los scripts raiz que usa el CI (#2)
- Base del proyecto: reglas para agentes, hooks de proteccion de ramas, skills de issues, subagentes, plantillas de GitHub, CI y despliegue con Komodo, perfil de busqueda y decisiones de arquitectura (#1)
- Endurecimiento del despliegue y del CI: acciones fijadas a SHA, deploy solo desde `main`, webhook firmado obligatorio, CODEOWNERS y Dependabot (#1)

### Corregido
- Hooks: se elimina la regla de `baseDelPr`, se evita el ReDoS en los globs de `bloquear-env` y `proteger-ramas` bloquea escrituras Bash a `.claude/` y `.githooks/` (#23)
- Flujo de agentes: `issue-work` quita la label `listo` al empezar y al cerrar la issue, para que una issue cerrada no conserve labels de estado (#30)
- CI: el job `QA` se ejecuta en el PR que introduce `package.json`; `app` es `true` si `package.json` esta en la base o en el head del PR, y un PR no puede desactivarlo borrandolo; la logica vive en `.github/scripts/detectar-monorepo.sh` con pruebas en `tests/ci/` (#35)

### Seguridad
- Deteccion de cambios del CI: el despliegue avisa si no obtiene el ultimo despliegue correcto, `ci.yml` usa siempre el script de la base cuando existe (y falla si no puede leerlo) y calcula `app` contra la base del PR; la logica vive en `.github/scripts/base-despliegue.sh` y `elegir-script.sh` con pruebas en `tests/ci/` (#32)

### Cambiado
- Flujo de agentes: el comando `orca worktree create` de `CLAUDE.md` lanza el agente en el primer terminal del workspace (`--agent claude --prompt '/issue-work <n>' --surface terminal`), se documenta la alternativa `orca terminal send` para un worktree ya creado y que `ok: true` no prueba que el agente arranque (#40)
- Flujo de agentes: el estado de las issues pasa de las labels `listo`, `en-curso` y `en-revision` al campo Status nativo de GitHub (`Backlog`, `Todo`, `In progress`, `In review`), que `docs/flujo/issues.md` y las skills `issue-create`, `issue-triage` e `issue-work` leen y escriben por GraphQL (#36)
- CI y despliegue por rutas cambiadas: `.github/scripts/detectar-cambios.mjs` clasifica los ficheros y los jobs de `ci.yml` y `deploy.yml` se omiten o se ejecutan solo para lo afectado (#26)
- Flujo de agentes: el agente de `/issue-work` lanzado en un worktree hace merge tras el CI y, con el PR fusionado, archiva su workspace de Orca y borra la rama local (#25)
- Flujo de agentes: el worktree y el workspace de Orca de cada issue se llaman `<n>-<descripcion>`, igual que la cola de la rama, y se documenta el comando `orca worktree create` (#27)
