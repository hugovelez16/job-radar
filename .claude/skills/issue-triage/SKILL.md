---
name: issue-triage
description: Revisa el backlog de job-radar, completa las issues incompletas y propone pasarlas a Status `Todo` (Listo para agente). Usar cuando el usuario pregunte que hay pendiente, pida revisar el backlog, hacer triaje o elegir la siguiente issue.
---

# issue-triage

Mantiene el backlog util: las issues en Status `Todo` tienen que estar listas de verdad. La referencia es `docs/flujo/issues.md`, cuya seccion "Status nativo" define las consultas GraphQL (leer ids, leer estado, escribir).

## Reglas

- Propones; el usuario decide. Solo cambias el Status (`Todo`/`Backlog`) o cierras issues con su confirmacion, o si lo ha pedido en ese mismo mensaje.
- Si cierras una issue (duplicada, obsoleta o descartada), deja siempre un comentario con el motivo.
- No cambies el alcance de una issue sin preguntar.

## Flujo

### 1. Resumen

```bash
gh api graphql -H "GraphQL-Features: issue_status" -f query='
query {
  repository(owner: "hugovelez16", name: "job-radar") {
    issues(first: 100, states: OPEN) {
      nodes { number title updatedAt status { name } labels(first: 20) { nodes { name } } }
    }
  }
}'
gh pr list --repo hugovelez16/job-radar --state open \
  --json number,headRefName
git worktree list
```

Con mas de 100 issues abiertas, pagina con `pageInfo { hasNextPage endCursor }`. El estado sale del Status (`docs/flujo/issues.md`): `Todo` = "Listo para agente"; `In progress` = "En curso"; `In review` = "En revision"; `Backlog` o sin estado = Backlog; la label `bloqueada` marca "Bloqueada" y manda sobre el Status. Presenta una tabla por estado y, dentro de cada uno, por prioridad:

| # | Titulo | Estado | Prioridad | Areas | Migracion |

Senala issues sin `tipo/*` o sin `prioridad/*`, issues `In progress` sin actividad en 7 dias o sin worktree, worktrees sin issue asociada, issues `In review` cuyo PR ya esta cerrado o fusionado y posibles duplicados.

### 2. Triaje

Para cada issue en Backlog que el usuario quiera preparar:

1. Comprueba los 4 criterios de "listo" de `docs/flujo/issues.md`.
2. Si falta informacion que puedes sacar del repo (rutas, comandos de verificacion), completala con `gh issue edit <n> --repo hugovelez16/job-radar --body-file <fichero>`. Respeta las secciones de la plantilla.
3. Si falta una decision del usuario, comenta en la issue con `gh issue comment` y apuntalo en la tabla final.
4. Con el OK del usuario, ponla lista con `setIssueStatus` a `Todo` (mutacion de la seccion "Status nativo" de `docs/flujo/issues.md`). Si una issue en `Todo` deja de cumplir el criterio, devuelvela a `Backlog` con la misma mutacion. Tras escribir, lee el Status para confirmarlo; si falla, avisa con `[WARNING]`.

### 3. Siguiente trabajo

Propon issues en Status `Todo`, ordenadas por prioridad, e indica cuales se pueden lanzar en paralelo: no comparten ficheros y como mucho una lleva migracion. El usuario crea el worktree y lanza `claude "/issue-work <n>"` en cada una.
