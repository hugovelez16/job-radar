# ADR-0001: Stack y arquitectura

Estado: aceptada (2026-12-16).

## Contexto

Herramienta personal de un solo usuario que vigila ofertas de empleo, las puntua contra `config/perfil.yaml` y avisa por Telegram. Debe correr en el servidor propio del usuario y desplegarse sola tras cada merge. Referencia de estructura: `portal-pisos` (Next.js, Drizzle, PostgreSQL, Docker Compose).

## Decision

- **Monorepo TypeScript** con npm workspaces: `apps/web`, `apps/worker`, `packages/db`. Un solo lenguaje para que los agentes trabajen con las mismas convenciones.
- **PostgreSQL 16** con Drizzle ORM. Tablas previstas: `empresas` (estado: candidata, aprobada, descartada; ATS detectado y slug), `ofertas` (identificador estable por ATS y empresa, texto, ubicacion, sueldo si hay, fechas de primera y ultima vez vista), `puntuaciones`, `estados_oferta` (nueva, interesa, aplicada, entrevista, descartada, rechazada_por_agente), `ejecuciones`.
- **Worker** (un contenedor): cron interno con dos pasadas diarias, conectores, deduplicacion contra la base de datos, puntuacion y bot de Telegram.
- **Web** (un contenedor): lista y detalle de ofertas, cambio de estado, gestion de empresas candidatas. Solo para el propietario.
- **Despliegue**: GitHub Actions construye imagenes en GHCR y dispara el webhook de Komodo en cada merge a `main`. Un solo entorno. El stack se declara en el repositorio GitOps `homelab-stacks` y apunta a este repositorio; las variables se rellenan con variables secretas de Komodo (`docs/operaciones/configuracion-github.md`).

## Fuentes de ofertas

1. **APIs JSON publicas de los ATS** (Greenhouse, Lever, Ashby y similares): una peticion por empresa, sin HTML. Es la fuente principal.
2. **Portales propios sin API**: HTML renderizado con Playwright o un rastreador; es el ultimo recurso y se hace empresa a empresa.
3. **Agregadores** (por ejemplo JobSpy): solo para descubrir empresas nuevas a partir de ofertas, no como fuente de vigilancia. Lo que no se pueda leer sin saltarse limites no se usa.

## Descubrimiento de empresas

Va por ofertas, no por catalogo: el worker busca por los puestos del perfil, extrae la empresa de cada oferta, detecta su ATS por los enlaces de su pagina de empleo y la deja como `candidata`. El usuario la aprueba o descarta desde Telegram o la web. Solo las aprobadas se vigilan a diario.

## Puntuacion con Claude

`claude -p` con el token de `claude setup-token` (`CLAUDE_CODE_OAUTH_TOKEN`) en el worker. Solo se puntuan ofertas nuevas ya filtradas por reglas deterministicas (ubicacion, descartes evidentes). Desde el 15 de junio de 2026 el uso de `claude -p` en planes de suscripcion sale de un credito mensual aparte del uso interactivo, asi que el coste se controla con ese filtro previo. Salida en JSON validado con esquema; la oferta se trata como dato no confiable (CLAUDE.md regla 10). Se usa el CLI oficial, sin extraer el token para llamarlo desde codigo propio.

## Consecuencias

- Los conectores son baratos y estables mientras exista el ATS; cada portal propio es mantenimiento continuo.
- El credito de `claude -p` es el limite real: si se agota, el worker sigue avisando con la puntuacion por reglas y marca las ofertas como "sin puntuar".
- El tope diario de llamadas (`CLAUDE_MAX_LLAMADAS_DIA`) sobrevive a reinicios porque se recalcula al arrancar con las filas de `puntuaciones` del dia UTC. Limitacion aceptada (#49): las llamadas fallidas no dejan fila y no cuentan tras un reinicio.
- Un solo entorno significa que un merge roto se despliega. Mitigacion: CI obligatoria y revisores antes del merge.
