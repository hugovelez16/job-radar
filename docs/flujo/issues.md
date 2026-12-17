# Issues

Toda tarea vive como issue en GitHub y el backlog es la lista de issues abiertas: no hay copia en ficheros del repositorio. Sigue sin haber Project: el estado es el campo Status nativo de la propia issue. La unica excepcion es `bloqueada`, que es una label.

## Estados

| Estado | Status nativo | Como se reconoce | Quien lo cambia |
|---|---|---|---|
| Backlog | `Backlog` | Issue abierta nueva, sin estado fijado o con `Backlog` | `issue-create` |
| Listo para agente | `Todo` | Status `Todo` | El usuario, con `issue-triage` |
| En curso | `In progress` | Status `In progress` | `issue-work` al empezar |
| En revision | `In review` | Status `In review` (hay un PR abierto con `Closes #<n>`) | `issue-work` al abrir el PR |
| Hecha | `Done` | Issue cerrada por el merge del PR; `Closes #<n>` la pasa a `Done` sola | El merge del PR |
| Bloqueada | (el que tuviera, normalmente `Backlog`) | Label `bloqueada`; el motivo esta en un comentario | `issue-work` o el usuario |

Correspondencia con las labels que se usaban antes: sin `listo` = `Backlog`; `listo` = `Todo`; `en-curso` = `In progress`; `en-revision` = `In review`.

## Status nativo

El Status se lee y se escribe con GraphQL. La API esta en preview y exige la cabecera `GraphQL-Features: issue_status`. Los ids de estado no se fijan en codigo ni en skills: se consultan cada vez.

Leer los ids de estado (nombres: Draft, Backlog, Todo, In progress, In review, Done, Not planned, Duplicate):

```bash
gh api graphql -H "GraphQL-Features: issue_status" -f query='
query {
  repository(owner: "hugovelez16", name: "job-radar") {
    planningStatuses(first: 20) { nodes { id name } }
  }
}'
```

Leer el estado de una issue (`viewerCanSetStatus` indica si se puede escribir):

```bash
gh api graphql -H "GraphQL-Features: issue_status" -F number=<n> -f query='
query($number: Int!) {
  repository(owner: "hugovelez16", name: "job-radar") {
    issue(number: $number) { id status { name } viewerCanSetStatus }
  }
}'
```

Escribir el estado. El id de la issue sale de `gh issue view <n> --repo hugovelez16/job-radar --json id --jq .id` y el del estado, de la primera consulta:

```bash
ISSUE_ID="$(gh issue view <n> --repo hugovelez16/job-radar --json id --jq .id)"
STATUS_ID="$(gh api graphql -H "GraphQL-Features: issue_status" -f query='
query { repository(owner: "hugovelez16", name: "job-radar") { planningStatuses(first: 20) { nodes { id name } } } }' \
  --jq '.data.repository.planningStatuses.nodes[] | select(.name == "<estado>") | .id')"
gh api graphql -H "GraphQL-Features: issue_status" -f issueId="$ISSUE_ID" -f statusId="$STATUS_ID" -f query='
mutation($issueId: ID!, $statusId: ID!) {
  setIssueStatus(input: { issueId: $issueId, statusId: $statusId }) {
    issue { number status { name } }
  }
}'
```

`<estado>` es el nombre exacto (`Backlog`, `Todo`, `In progress`, `In review`).

Si la mutacion falla, se avisa con `[WARNING]` y la issue no se queda sin estado:

1. Lee el Status de la issue.
2. Si esta sin estado o es distinto del esperado, reintenta una vez.
3. Si sigue sin fijarse, deja el `[WARNING]` en el informe y sigue con el estado como estaba.
4. Nunca se quita una label de estado ni se da por hecha una transicion antes de confirmar con la lectura que el Status nuevo esta puesto.

## Lanzar el agente en el workspace de Orca

Cada workspace de Orca tiene una sola pestana con el agente: se reutiliza el primer terminal que Orca abre al crear el worktree, no se abre una pestana nueva.

Worktree nuevo, todo en un paso:

```bash
orca worktree create --name <n>-<descripcion> --branch <tipo>/<n>-<descripcion> \
  --base-branch origin/main --no-parent --issue <n> --setup skip \
  --agent claude --prompt '/issue-work <n>' --surface terminal --json
```

Worktree ya creado con un shell libre en su primer terminal: se escribe el comando en ese terminal. No se usa `orca agent launch`, que abre una pestana nueva.

```bash
orca terminal list --worktree path:<ruta> --json   # obtiene el handle del terminal
orca terminal send --terminal <handle> --text 'claude "/issue-work <n>"' --enter
```

Comprobaciones:

1. `ok: true` del lanzamiento no prueba que el agente arranque: solo dice que Orca acepto la orden. Se comprueba leyendo el terminal (`orca terminal read --terminal <handle>`) o, pasado un rato, que el Status de la issue es `In progress`.
2. `orca terminal list --worktree path:<ruta> --json` debe devolver un solo terminal (`totalCount: 1`) con `agentIdentity` `claude`. Si hay dos, el agente se lanzo en una pestana nueva.

Los terminales ya abiertos no se cierran y la eleccion Chat o CLI de Orca del usuario no se cambia: `--surface terminal` solo fija la superficie de ese lanzamiento.

## Una issue esta lista cuando

1. Tiene un solo objetivo y produce un PR.
2. Cita rutas exactas en "Contexto a leer" (nunca "docs/").
3. Tiene criterios de aceptacion verificables con un comando o un test.
4. Declara lo que queda fuera de alcance y los ficheros probables, incluida la migracion Drizzle si la hay.

## Labels

- `tipo/feat`, `tipo/fix`, `tipo/docs`, `tipo/chore`
- `area/web`, `area/worker`, `area/db`, `area/infra`, `area/bot`, `area/scoring`
- `prioridad/alta`, `prioridad/media`, `prioridad/baja`
- Estado por label: `bloqueada` (el resto de estados son el Status nativo)
- `migracion`, `modelo/opus`

## Plantillas

`tarea-agente` (trabajo para un agente), `bug` e `idea` en `.github/ISSUE_TEMPLATE/`.

## Limites

Maximo 2 issues en curso (`In progress` mas `In review`), sin compartir ficheros y con una sola migracion Drizzle a la vez.
