# Configuracion de GitHub (una vez)

Estos pasos los hace el usuario en la web de GitHub; los agentes no pueden cambiar ajustes del repositorio.

## Proteccion de `main`

Ajustes del repositorio, Rules, nuevo ruleset sobre `main`:

- Exigir Pull Request antes de fusionar (0 aprobaciones: es un solo usuario).
- Exigir que los checks `Hooks de agentes` y `QA (Lint, Tipos, Tests, Build)` pasen. Mientras no exista `package.json`, el job `QA` se salta y GitHub lo da por satisfecho.
- Exigir rama al dia antes de fusionar.
- Bloquear force-push y borrado de `main`.
- Permitir solo "Merge commit" como metodo de fusion.
- Borrar automaticamente la rama tras el merge.

## Secretos y variables (Settings, Secrets and variables, Actions)

| Nombre | Tipo | Para que |
|---|---|---|
| `KOMODO_WEBHOOK` | Secret | URL del webhook del stack en Komodo |
| `KOMODO_SECRET` | Secret | Secreto para firmar el webhook (opcional) |

Los tokens de Telegram y de Claude no se guardan en GitHub: van como variables del stack en Komodo (`deploy/docker-compose.prod.yml` documenta los nombres).

## Komodo

Crear un stack apuntando a `deploy/docker-compose.prod.yml` de este repositorio, rama `main`, con el webhook de push. Variables del stack: `POSTGRES_PASSWORD`, `AUTH_SECRET`, `OWNER_EMAIL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `CLAUDE_CODE_OAUTH_TOKEN`, `WEB_BASE_URL`.

## Token de Claude

En un equipo con navegador: `claude setup-token`. Copia el token a la variable `CLAUDE_CODE_OAUTH_TOKEN` del stack. Caduca al ano y requiere plan Pro o superior.

## Telegram

Crear el bot con BotFather, obtener el token y el `chat_id` propio (el bot solo responde a ese `chat_id`).

## Labels

Crear las labels de `docs/flujo/issues.md` (`gh label create` o desde la web).
