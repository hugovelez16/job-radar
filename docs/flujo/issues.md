# Issues

Toda tarea vive como issue en GitHub y el backlog es la lista de issues abiertas: no hay copia en ficheros del repositorio. No hay Project: el estado lo marcan las labels.

## Estados

| Estado | Como se reconoce | Quien lo cambia |
|---|---|---|
| Backlog | Issue abierta sin ninguna label de estado | `issue-create` |
| Listo para agente | Label `listo` | El usuario, con `issue-triage` |
| En curso | Label `en-curso` | `issue-work` al empezar |
| En revision | Label `en-revision` (hay un PR abierto con `Closes #<n>`) | `issue-work` al abrir el PR |
| Hecha | Issue cerrada por el merge del PR | `issue-work` (quita las labels de estado) |
| Bloqueada | Label `bloqueada`; el motivo esta en un comentario | `issue-work` o el usuario |

Una issue lleva a la vez, como mucho, una de `listo`, `en-curso` y `en-revision`.

## Una issue esta lista cuando

1. Tiene un solo objetivo y produce un PR.
2. Cita rutas exactas en "Contexto a leer" (nunca "docs/").
3. Tiene criterios de aceptacion verificables con un comando o un test.
4. Declara lo que queda fuera de alcance y los ficheros probables, incluida la migracion Drizzle si la hay.

## Labels

- `tipo/feat`, `tipo/fix`, `tipo/docs`, `tipo/chore`
- `area/web`, `area/worker`, `area/db`, `area/infra`, `area/bot`, `area/scoring`
- `prioridad/alta`, `prioridad/media`, `prioridad/baja`
- Estado: `listo`, `en-curso`, `en-revision`, `bloqueada`
- `migracion`, `modelo/opus`

## Plantillas

`tarea-agente` (trabajo para un agente), `bug` e `idea` en `.github/ISSUE_TEMPLATE/`.

## Limites

Maximo 2 issues en curso, sin compartir ficheros y con una sola migracion Drizzle a la vez.
