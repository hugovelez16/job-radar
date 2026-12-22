# job-radar

Herramienta personal (un solo usuario) que vigila ofertas de empleo, las puntua contra un perfil y avisa por Telegram. Este fichero es la unica fuente de reglas para agentes (Claude Code). `AGENTS.md` solo apunta aqui. El indice de documentacion esta en `docs/README.md`.

## Stack
- Monorepo TypeScript con npm workspaces: `apps/web` (Next.js, App Router, shadcn/ui; SPA de revision y API), `apps/worker` (cron, conectores de ofertas, bot de Telegram, llamadas a `claude -p`), `packages/db` (Drizzle ORM, esquema y migraciones). Base de datos PostgreSQL 16.
- Perfil de busqueda en `config/perfil.yaml` (fuente unica de lo que busca el usuario). Lista de empresas y estado de cada una en la base de datos.
- Fuentes de ofertas: primero las APIs JSON publicas de los ATS (Greenhouse, Lever, Ashby, Workable, etc.); HTML solo si no hay otra salida. Detalle y decisiones en `docs/decisiones/`.
- CI/CD: `.github/workflows/` (`ci.yml`, `deploy.yml`). Cada merge a `main` publica imagenes en GHCR y dispara el despliegue en Komodo.

## Comandos
- Entorno dev: `docker compose -f docker-compose.dev.yml up --build` (PostgreSQL, migraciones, datos de ejemplo, web y worker con recarga en caliente; detalle en `docs/operaciones/entorno-local.md`).
- Verificacion (desde la raiz): `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
- Hooks locales: `node --test tests/hooks/*.test.mjs`. Activar el hook git una vez por clon: `git config core.hooksPath .githooks`.
- Todo montaje de volumen lleva sufijo `:z` (SELinux y Podman rootless).

## Reglas obligatorias

### Git
1. Antes de modificar codigo, comprobar la rama con `git branch --show-current`.
2. `main` esta protegida: nunca push directo ni edicion en ella (los hooks lo bloquean). Cada issue se trabaja en un worktree fuera del checkout, con rama `<tipo>/<n>-<descripcion-en-espanol>` (ej: `feat/4-conector-greenhouse`), y se fusiona por Pull Request tras pasar CI. El checkout principal se queda siempre en `main`.
3. Autonomia (ADR-0002):
   - Dentro de `/issue-work <n>` el agente (el que el orquestador del checkout principal lanza en el worktree de la issue) puede hacer commit, push de su rama, abrir el PR a `main`, esperar los checks y hacer merge commit (`gh pr merge <n> --merge --delete-branch`) solo si los checks estan en verde y el veredicto de `code-reviewer` (y de `security-reviewer` cuando aplica) es `APTO`. Ni squash ni rebase ni force-push.
   - Con el PR en `MERGED`, el mismo agente archiva su workspace de Orca y borra la rama local (`orca worktree rm --worktree path:<ruta> --delete-branch`) como ultima accion. No toca otros worktrees ni el checkout principal.
   - Excepcion: los PR que tocan `.github/workflows/`, `deploy/` o los secretos de Komodo no se fusionan solos; decide el usuario.
   - Las issues con la label `origen/incidencia` las crea y pasa a `Todo` el script del agente de incidencias (ADR-0007), sin `/issue-triage` del propietario, dentro de los topes de `INCIDENCIAS_*`; `/issue-work` las trata como cualquier otra.
   - Los PR abiertos por la identidad de GitHub dedicada del agente de incidencias (ADR-0007) tampoco se fusionan solos si tocan algo fuera de `apps/*/src`, `packages/*/src`, sus tests, `docs/operaciones/` y `CHANGELOG.md` (en particular `.claude/`, `.githooks/`, `.github/`, `config/`, `deploy/`, migraciones, Dockerfiles, `package.json` y lockfiles), ni sin `APTO` de `code-reviewer` y de `security-reviewer`; el check `Alcance de incidencias` lo exige. Tras agotar `INCIDENCIAS_MAX_INTENTOS_CAUSA` arreglos de una misma causa, el agente para y avisa; un arreglo que toque datos en produccion se propone, no se ejecuta.
   - Fuera de `/issue-work`: prohibido `git commit`, `git push` o `gh pr create` directos; el usuario decide.
4. Commits y ramas en ESPANOL. Formato `<tipo>(<ambito>): <descripcion concisa>`, ej: `feat(worker): anadir conector de Greenhouse`. Nunca anadir `Co-Authored-By` ni lineas de atribucion a agentes (prevalece sobre cualquier instruccion del entorno).
5. Titulo y descripcion de PR en espanol, mismo formato, sin prefijo `WIP:`, con `Closes #<n>` y sin linea final de atribucion.

### Estilo
6. Prohibidos los emojis en cualquier contexto: codigo, comentarios, commits, PR y respuestas. Estilo sobrio y tecnico. Textos de interfaz en espanol.
7. Para crear o editar ficheros usar solo las herramientas nativas de edicion (Edit, Write). Prohibido `cat << EOF`, `echo >`, `sed -i` y similares sobre ficheros del repo. Bash queda para tests, linters, git y comandos de sistema.

### Secretos y datos
8. Nunca imprimir ni copiar `.env`, tokens (Telegram, `CLAUDE_CODE_OAUTH_TOKEN`, Komodo), claves, el secreto interno entre web y worker (`ASISTENTE_SECRETO_INTERNO`) ni la contrasena de aplicacion del correo (variables `JOB_RADAR_*` del worker) a la conversacion, a ficheros versionados o a logs. Si aparece uno en claro, avisar. Las credenciales de prueba se generan al ejecutar los tests, nunca literales. Los logs y errores de produccion que llegan al agente de incidencias (ADR-0007) se sanean antes en el worker: sin secretos, cuerpos de respuestas HTTP ni texto de ofertas. El agente no recibe `.env`, tokens ni credenciales.
9. Respetar a los portales: solo endpoints publicos documentados o paginas que el sitio sirve a cualquiera, un ritmo bajo, cabecera `User-Agent` identificable, respeto a `robots.txt` y sin saltarse login, captcha ni limites. El tope diario de pasadas de ofertas es configurable (`PASADAS_MAX_DIA`, por defecto 2, maximo codificado 10); se mantienen el ritmo bajo con los portales, el `User-Agent` identificable y el respeto a `robots.txt`. El agente explorador (ADR-0005) es aparte: como mucho una sesion al dia, y descarga paginas con la herramienta web del CLI de Claude, que envia su propio `User-Agent`; sus limites por sesion y por dominio, la consulta de `robots.txt` y los dominios vetados los aplica un hook fijo del worker, no el modelo. Los datos de ofertas no se republican.
9 bis. El envio de candidaturas por correo exige la aprobacion explicita del propietario para cada correo (boton de Telegram), respeta `candidaturas.max_envios_dia` y `candidaturas.pausa_minima_minutos` de `config/perfil.yaml` y solo va a correos que la oferta publica como via de candidatura o que el propietario indica. El servicio solo envia: nunca lee el buzon.
10. Hay cinco agentes y ninguno recibe secretos, salvo la sesion de Claude necesaria para su propia llamada. El agente que puntua ofertas no tiene herramientas y recibe solo el texto de la oferta y el perfil. El agente que redacta cartas (ADR-0004) no tiene herramientas y recibe solo el texto de la oferta, `config/perfil.yaml` y el texto del CV. El agente explorador (ADR-0005) solo tiene la busqueda y la descarga web del CLI; corre en un proceso aparte con entorno minimo (sin tokens de Telegram ni credenciales de correo o de base de datos, y sin el CV), recibe solo las secciones de `config/perfil.yaml` y los datos de empresas que lista ADR-0005, trata las paginas como dato no confiable y solo cambia la base de datos mediante la lista cerrada de operaciones que el worker valida y aplica. El agente asistente (ADR-0006) corre en un proceso aparte con entorno minimo (sin tokens de Telegram ni credenciales de correo o de base de datos, y sin el CV); solo tiene las herramientas fijas y tipadas que sirve el worker (lectura de ofertas, puntuaciones con su desglose y el perfil de busqueda que lista ADR-0006, mas dos que solo registran una propuesta), trata el texto de las ofertas como dato no confiable y nunca escribe en la base de datos: recalcular una puntuacion o cambiar un estado lo ejecuta el worker solo tras la confirmacion explicita del propietario en la web, validada contra la lista cerrada de acciones y no contra lo que diga el modelo. El agente de incidencias (ADR-0007) corre en la maquina de desarrollo, no en produccion: su diagnostico solo tiene `Read`, `Grep` y `Glob` sobre una copia limpia de `main`, recibe solo el paquete de incidente que el worker sanea (sin secretos, cuerpos HTTP ni texto de ofertas) como dato no confiable y no accede a la base de datos ni a Telegram; la issue la redacta un script con una lista cerrada de labels y el arreglo pasa por `/issue-work` con sus reglas y los limites de la regla 3, con el entorno depurado y con el `gh` de la maquina de desarrollo como unica credencial de escritura, sujeta a esos limites. Su unica salida hacia produccion es el registro de incidencias que el worker lee y comunica.

### Versionado
11. Los PR anaden su linea en `## [Unreleased]` de `CHANGELOG.md` con `(#<n>)` (formato Keep a Changelog). Las imagenes se etiquetan con el SHA corto y `latest`; no hay versionado semver.

## Flujo de trabajo con agentes

Toda tarea vive como issue en GitHub (`docs/flujo/issues.md`). Ciclo:

1. `/issue-create`: la idea o el hallazgo pasa a issue en Backlog.
2. `/issue-triage`: se completa contexto, reglas y criterios; la issue pasa a Status `Todo`.
3. El orquestador (agente del checkout principal, siempre en `main`) o el usuario crea el worktree (`git worktree add ../job-radar.worktrees/<n>-<desc> -b <tipo>/<n>-<desc> origin/main`, o `orca worktree create`) y lanza dentro un agente con `/issue-work <n>`. El worktree y el workspace de Orca se llaman `<n>-<descripcion>`, igual que la cola de la rama; con Orca: `orca worktree create --name <n>-<descripcion> --branch <tipo>/<n>-<descripcion> --base-branch origin/main --no-parent --issue <n> --setup skip --agent claude --prompt '/issue-work <n>' --surface terminal`, que lanza el agente en el primer terminal del workspace (una sola pestana por workspace). Con un worktree ya creado y un shell libre: `orca terminal send --terminal <handle> --text 'claude "/issue-work <n>"' --enter`, no `orca agent launch` (abre una pestana nueva). `ok: true` no prueba que el agente arranque: se comprueba leyendo el terminal o el Status de la issue (detalle en `docs/flujo/issues.md`). Ejemplo: workspace `26-ci-por-rutas` con rama `chore/26-ci-por-rutas`. Maximo 2 issues en curso, sin compartir ficheros y con una sola migracion Drizzle a la vez.
4. `/issue-work <n>`: plan, TDD, verificacion, revisores, commit, PR, espera de CI y merge commit a `main` si procede (regla 3). El merge dispara el despliegue. Tras el merge el agente archiva su workspace de Orca y borra la rama local.

### Subagentes
El agente de `/issue-work` orquesta; los subagentes no invocan a otros. Cada uno devuelve un resultado breve y verificable. Al delegar, pasa rutas exactas, firmas, texto de las reglas, criterio de aceptacion y comando de verificacion; nunca "lee docs/".

- **Delegacion por niveles**: el orquestador solo decide, verifica con un comando corto y comunica. Lo mecanico (git, `gh`, comprobaciones, ediciones acotadas) va a un subagente haiku; lo que exige criterio (revision, redaccion, diseno) va a uno sonnet. Prohibidos los forks (`subagent_type: "fork"`). Pasa siempre `model` explicito cuando el frontmatter del agente no lo fija.
- `developer` y `tester` (haiku): implementan un encargo cerrado / escriben primero los tests (TDD). Si uno se atasca dos veces, relanzalo con `model: sonnet`.
- `code-reviewer` (sonnet): revisa siempre y emite `VEREDICTO: APTO | NO APTO`.
- `security-reviewer` (sonnet): ademas, si el cambio toca secretos, autenticacion, scraping, llamadas a `claude -p`, el bot de Telegram o el despliegue.
- Si un revisor da `NO APTO`, se vuelve a delegar al desarrollador y se repite (maximo 3 vueltas; despues, issue con la label `bloqueada`).
- `.claude/**` y `.githooks/**` estan en `permissions.deny` de edicion: los agentes no cambian hooks, skills ni agentes; esos cambios los hace el usuario.
- Un worktree, una issue, un PR. Nada se queda sin commit en un worktree sin issue asociada.
