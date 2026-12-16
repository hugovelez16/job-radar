---
name: issue-triage
description: Revisa el backlog de job-radar, completa las issues incompletas y propone ponerles la label `listo` (Listo para agente). Usar cuando el usuario pregunte que hay pendiente, pida revisar el backlog, hacer triaje o elegir la siguiente issue.
---

# issue-triage

Mantiene el backlog util: las issues con la label `listo` tienen que estarlo de verdad. La referencia es `docs/flujo/issues.md`.

## Reglas

- Propones; el usuario decide. Solo cambias la label `listo` o cierras issues con su confirmacion, o si lo ha pedido en ese mismo mensaje.
- Si cierras una issue (duplicada, obsoleta o descartada), deja siempre un comentario con el motivo.
- No cambies el alcance de una issue sin preguntar.

## Flujo

### 1. Resumen

```bash
gh issue list --repo hugovelez16/job-radar --state open --limit 200 \
  --json number,title,labels,updatedAt
gh pr list --repo hugovelez16/job-radar --state open \
  --json number,headRefName
git worktree list
```

El estado sale de las labels (`docs/flujo/issues.md`): `listo` = "Listo para agente"; `en-curso` = "En curso"; `en-revision` = "En revision"; `bloqueada` = "Bloqueada"; el resto de abiertas = Backlog. Presenta una tabla por estado y, dentro de cada uno, por prioridad:

| # | Titulo | Estado | Prioridad | Areas | Migracion |

Senala issues sin `tipo/*` o sin `prioridad/*`, issues `en-curso` sin actividad en 7 dias o sin worktree, worktrees sin issue asociada, issues `en-revision` cuyo PR ya esta cerrado o fusionado y posibles duplicados.

### 2. Triaje

Para cada issue en Backlog que el usuario quiera preparar:

1. Comprueba los 4 criterios de "listo" de `docs/flujo/issues.md`.
2. Si falta informacion que puedes sacar del repo (rutas, comandos de verificacion), completala con `gh issue edit <n> --repo hugovelez16/job-radar --body-file <fichero>`. Respeta las secciones de la plantilla.
3. Si falta una decision del usuario, comenta en la issue con `gh issue comment` y apuntalo en la tabla final.
4. Con el OK del usuario, ponla lista: `gh issue edit <n> --repo hugovelez16/job-radar --add-label listo`. Si una issue con `listo` deja de cumplir el criterio, quitala con `--remove-label listo`.

### 3. Siguiente trabajo

Propon issues con la label `listo`, ordenadas por prioridad, e indica cuales se pueden lanzar en paralelo: no comparten ficheros y como mucho una lleva migracion. El usuario crea el worktree y lanza `claude "/issue-work <n>"` en cada una.
