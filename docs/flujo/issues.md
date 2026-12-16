# Issues

Toda tarea vive como issue en GitHub. No hay Project: el estado se deduce.

## Estados

| Estado | Como se reconoce |
|---|---|
| Backlog | Issue abierta sin la label `listo` |
| Listo para agente | Issue abierta con la label `listo` |
| En curso | Existe un worktree en la rama `<tipo>/<n>-...` |
| En revision | Hay un PR abierto con `Closes #<n>` |
| Hecha | Issue cerrada por el merge del PR |
| Bloqueada | Label `bloqueada`; el motivo esta en un comentario |

## Una issue esta lista cuando

1. Tiene un solo objetivo y produce un PR.
2. Cita rutas exactas en "Contexto a leer" (nunca "docs/").
3. Tiene criterios de aceptacion verificables con un comando o un test.
4. Declara lo que queda fuera de alcance y los ficheros probables, incluida la migracion Drizzle si la hay.

## Labels

- `tipo/feat`, `tipo/fix`, `tipo/docs`, `tipo/chore`
- `area/web`, `area/worker`, `area/db`, `area/infra`, `area/bot`, `area/scoring`
- `prioridad/alta`, `prioridad/media`, `prioridad/baja`
- `listo`, `bloqueada`, `migracion`, `modelo/opus`

## Plantillas

`tarea-agente` (trabajo para un agente), `bug` e `idea` en `.github/ISSUE_TEMPLATE/`.

## Limites

Maximo 2 issues en curso, sin compartir ficheros y con una sola migracion Drizzle a la vez.
