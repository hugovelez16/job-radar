# Configuracion de GitHub (una vez)

Estos pasos los hace el usuario en la web de GitHub; los agentes no pueden cambiar ajustes del repositorio.

## Proteccion de `main`

Ajustes del repositorio, Rules, nuevo ruleset sobre `main`:

- Exigir Pull Request antes de fusionar (0 aprobaciones: es un solo usuario).
- Exigir que los checks `Hooks de agentes` y `QA (Lint, Tipos, Tests, Build)` pasen. Ambos jobs se omiten con `if` a nivel de job segun los ficheros cambiados (`.github/scripts/detectar-cambios.mjs`), y mientras no exista `package.json` el job `QA` tambien se salta. GitHub da por satisfecho un job omitido, y por eso no se usa `paths:` a nivel de workflow: un workflow que no arranca deja el check requerido pendiente y bloquea el PR.
- Exigir rama al dia antes de fusionar.
- Bloquear force-push y borrado de `main`.
- Permitir solo "Merge commit" como metodo de fusion.
- Borrar automaticamente la rama tras el merge.

Los rulesets de repositorios privados requieren un plan de pago: con el repositorio publico estan disponibles. Comprueba que el ruleset esta activo antes de dar por buena la proteccion.

## Secretos y variables (Settings, Secrets and variables, Actions)

| Nombre | Tipo | Para que |
|---|---|---|
| `KOMODO_WEBHOOK` | Secret | URL del webhook de despliegue del stack `job-radar` en Komodo |
| `KOMODO_SECRET` | Secret | Secreto para firmar el webhook (obligatorio: el workflow falla sin el) |

Los tokens de Telegram y de Claude no se guardan en GitHub: son variables de Komodo (ver abajo).

## Komodo

El stack `job-radar` se declara en el repositorio `homelab-stacks` (`komodo/stacks.toml`), igual que el resto de stacks, y apunta a este repositorio:

- Recurso `[[repo]] job-radar` con `git_provider = "github.com"`, `git_account = "hugovelez16"` y `repo = "hugovelez16/job-radar"`, rama `main`.
- Stack con `linked_repo = "job-radar"`, `run_directory = "."`, `file_paths = ["deploy/docker-compose.prod.yml"]` y `registry_provider = "github.com"` / `registry_account = "hugovelez16"` para leer las imagenes de GHCR.
- El campo `environment` del stack rellena las variables del compose. Las no secretas van en claro (`WEB_BASE_URL`). Las secretas se escriben como `'[[JOB_RADAR_<NOMBRE>]]'` y su valor real vive en Komodo, Settings, Variables, marcadas como secret.

| Variable de Komodo | Variable del compose |
|---|---|
| `JOB_RADAR_POSTGRES_PASSWORD` | `POSTGRES_PASSWORD` (hex: va dentro de `DATABASE_URL`; `openssl rand -hex 32`) |
| `JOB_RADAR_TOTP_SECRET` | `TOTP_SECRET` (base32; se genera con `scripts/generar-totp.mjs`) |
| `JOB_RADAR_COOKIE_SECRET` | `COOKIE_SECRET` (`openssl rand -hex 32`) |
| `JOB_RADAR_TELEGRAM_BOT_TOKEN` | `TELEGRAM_BOT_TOKEN` |
| `JOB_RADAR_TELEGRAM_CHAT_ID` | `TELEGRAM_CHAT_ID` |
| `JOB_RADAR_CLAUDE_CODE_OAUTH_TOKEN` | `CLAUDE_CODE_OAUTH_TOKEN` |

### Variables opcionales del worker

Las siguientes variables son opcionales y publicas: en Komodo van en claro dentro del campo `environment` del stack, no como variables secretas (`[[...]]`). Si no se definen, `deploy/docker-compose.prod.yml` aplica los mismos valores por defecto que usa el codigo:

| Variable | Por defecto | Valores admitidos |
|---|---|---|
| `RESUMEN_SIN_OFERTAS` | `mensaje` | `mensaje` o `ninguno` (que hacer cuando no hay ofertas nuevas) |
| `UMBRAL_DESTACADA` | `80` | Entero `0`-`100` (puntuacion minima para marcar una oferta como destacada) |
| `CLAUDE_MODELO` | `sonnet` | Nombre de modelo aceptado por `claude -p` |
| `CLAUDE_MAX_LLAMADAS_DIA` | `30` | Entero `>= 0` (tope diario UTC de llamadas a `claude -p`) |
| `CLAUDE_TIMEOUT_MS` | `120000` | Entero `>= 1` (tiempo maximo por llamada en milisegundos) |
| `JOB_RADAR_HORAS` | `08:00,20:00` | Hasta dos horas `HH:MM` separadas por coma en `Europe/Madrid` |

`CLAUDE_EJECUTABLE` y `JOB_RADAR_PERFIL` no se pasan desde `deploy/docker-compose.prod.yml` porque fijan el binario y el perfil empaquetado en la imagen y no deben cambiarse en produccion.

Acceso de la web (TOTP):
- La web debe correr con una sola instancia: el ultimo paso TOTP usado y los limitadores de intentos viven en memoria.
- Rotar `COOKIE_SECRET` cierra todas las sesiones abiertas.
- El reverse proxy debe anadir la IP real del cliente al final de `X-Forwarded-For`; la web usa solo la ultima entrada.

Despliegue automatico: en el stack se crea un webhook de tipo Deploy (Komodo, stack `job-radar`, Webhooks) y su URL y secreto van a `KOMODO_WEBHOOK` y `KOMODO_SECRET`. Cada merge a `main` publica las imagenes y dispara el despliegue.

## Token de Claude

En un equipo con navegador: `claude setup-token`. Copia el token a la variable `CLAUDE_CODE_OAUTH_TOKEN` del stack. Caduca al ano y requiere plan Pro o superior.

## Telegram

Crear el bot con BotFather, obtener el token y el `chat_id` propio (el bot solo responde a ese `chat_id`).

## Labels

Crear las labels de `docs/flujo/issues.md` (`gh label create` o desde la web).
