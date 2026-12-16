# ADR-0002: Autonomia de los agentes

Estado: aceptada (2026-12-16). Adaptada del flujo de `saas-ski-portal`.

## Contexto

El desarrollo lo hacen agentes de IA sobre issues. El proyecto tiene un solo usuario y un solo entorno, y se toca poco una vez disenado.

## Decision

- `main` es la unica rama protegida y la que se despliega. No hay `develop`.
- Una issue, un worktree, una rama `<tipo>/<n>-<descripcion>`, un PR.
- `/issue-work <n>` puede hacer commit, push de su rama, abrir el PR, esperar CI y hacer merge commit a `main` si los checks estan en verde y los revisores dan `APTO`. Ni squash, ni rebase, ni force-push.
- El agente de `/issue-work` lo lanza el orquestador del checkout principal en el worktree de la issue. Con el PR en `MERGED`, ese agente archiva su workspace de Orca y borra la rama local (`orca worktree rm --delete-branch`); no toca otros worktrees.
- Los PR que tocan el despliegue o los secretos de Komodo no se fusionan solos: decide el usuario.
- Los hooks de `.claude/hooks/` y `.githooks/` bloquean push directo a ramas protegidas, force-push, lectura de `.env` y merges sin checks. Son una red de seguridad, no una barrera completa.
- La proteccion de `main` en GitHub (PR obligatorio, checks `QA (Lint, Tipos, Tests, Build)` y `Hooks de agentes` requeridos, rama al dia, sin push directo) la configura el usuario en los ajustes del repositorio; ver `docs/operaciones/configuracion-github.md`.
- Los agentes no editan `.claude/**` ni `.githooks/**`.

## Consecuencias

- Menos ceremonia que en `saas-ski-portal` (sin release, sin version en `package.json`), a costa de que un merge se despliega siempre.
