# Agente de incidencias: puesta en marcha

Decision y modelo de amenazas en `docs/decisiones/ADR-0007-agente-de-incidencias.md`. Este documento describe como dejar el script listo. El agente no se activa solo: hasta que se sigan todos los pasos, no hace nada.

Codigo: `scripts/incidencias/` (entrada `main.mjs`; lanzador de arreglos `lanzar-arreglo.mjs`). Sin dependencias de npm: solo Node 22.

## Requisitos

- `bwrap` (bubblewrap) y `pasta` (passt) en PATH. Sin `pasta` el arreglo no arranca (fallo cerrado).
- `claude` (Claude Code) y `gh` en PATH, `git` y `tar`.
- Orca en marcha: el worktree de cada arreglo se crea en Orca solo para tener una terminal.
- Kernel con `/proc/sys/dev/tty/legacy_tiocsti` a `0` (o sin esa entrada). Si esta a `1`, el arreglo no arranca.

## Variables

Se leen de `<baseDir>/env` y de `process.env` (prevalece `process.env`). `<baseDir>` es `INCIDENCIAS_DIR` o, por defecto, `~/.local/share/job-radar-incidencias`.

| Variable | Obligatoria | Defecto | Maximo |
|---|---|---|---|
| `INCIDENCIAS_ACTIVO` | si | - | debe valer exactamente `1` |
| `INCIDENCIAS_API_URL` | si | - | origen https (o `http://localhost`); las rutas `/api/incidencias/...` se anaden |
| `INCIDENCIAS_API_TOKEN` | si | - | al menos 32 caracteres; el mismo token que la web |
| `INCIDENCIAS_CLAUDE_TOKEN` | si | - | token de `claude setup-token` |
| `INCIDENCIAS_AUTOR` | no | - | login de GitHub de la identidad dedicada; si esta, solo cuentan sus PR |
| `INCIDENCIAS_MODELO` | no | `sonnet` | |
| `INCIDENCIAS_DIR` | no | `~/.local/share/job-radar-incidencias` | |
| `INCIDENCIAS_REPO_DIR` | no | `<baseDir>/repo` | clon dedicado para los worktrees de Orca; nunca el checkout del propietario |
| `INCIDENCIAS_MAX_LLAMADAS_DIA` | no | 5 | 10 |
| `INCIDENCIAS_MAX_ARREGLOS_DIA` | no | 2 | 3 |
| `INCIDENCIAS_MAX_INTENTOS_CAUSA` | no | 2 | 3 |
| `INCIDENCIAS_MAX_TURNOS` | no | 25 | 40 |
| `INCIDENCIAS_TIMEOUT_MS` | no | 600000 | 1200000 |
| `INCIDENCIAS_MAX_COSTE_MES_USD` | no | 30 | 60 |
| `INCIDENCIAS_VENTANA_OBSERVACION_H` | no | 24 | 72 |

Ademas hay limites fijos: como mucho un arreglo lanzado por ejecucion, ninguno si ya hay otro del agente en curso y ninguno con dos issues en curso.

Un valor por encima del maximo se recorta con `[WARNING]`. Un valor no entero (`^\d+$`) apaga el agente con `[ERROR]`.

## Variables del stack de produccion

`deploy/docker-compose.prod.yml` las pasa desde el `environment` del stack de Komodo. Son independientes de las del script: el script no lee las del stack ni al reves.

| Variable | Servicio | Defecto | Maximo | Efecto |
|---|---|---|---|---|
| `INCIDENCIAS_API_TOKEN` | web | vacio | - | secreto, al menos 32 caracteres; sin el, la API responde 401 a todo |
| `INCIDENCIAS_MAX_NUEVOS_HORA` | worker | 10 | 100 | incidencias nuevas por hora; a partir de ahi se escalan |
| `INCIDENCIAS_VENTANA_OBSERVACION_H` | worker | 24 | 72 | un fallo nuevo en un componente con un arreglo en observacion apaga el agente |
| `INCIDENCIAS_ESPERA_MAX_MIN` | worker | 60 | - | minutos antes de avisar de una incidencia sin atender |

El token va como secreto de Komodo (`INCIDENCIAS_API_TOKEN = '[[JOB_RADAR_INCIDENCIAS_API_TOKEN]]'` en el `environment` del stack); las otras tres son publicas y solo hace falta definirlas para cambiar el defecto. `INCIDENCIAS_VENTANA_OBSERVACION_H` tambien la lee el script: si se cambia, poner el mismo valor en los dos sitios.

## Fichero de entorno

`<baseDir>/env`, formato `CLAVE=valor`, permisos `0600`. Si tiene permisos para grupo u otros, el script se niega a arrancar. Los tokens no se escriben en logs ni en argumentos de proceso.

## Clon dedicado y Orca

El clon dedicado (`INCIDENCIAS_REPO_DIR`, por defecto `<baseDir>/repo`) solo sirve para que Orca cree el worktree y abra la terminal donde corre el arreglo. El arreglo no lo usa: clona de nuevo desde GitHub en un directorio desechable (ver abajo).

```bash
git clone https://github.com/hugovelez16/job-radar.git ~/.local/share/job-radar-incidencias/repo
orca repo add --path ~/.local/share/job-radar-incidencias/repo
```

El script se ejecuta desde el checkout del propietario (en `main`), no desde el clon. `main.mjs` se niega a arrancar si `INCIDENCIAS_REPO_DIR` apunta al checkout desde el que corre.

## Ejecucion del arreglo

`lanzar-arreglo.mjs <numero> <rama>` (rama `fix/<n>-incidencia-<id>[-k]`), lanzado por Orca en la terminal del worktree:

0. Al arrancar, antes de las comprobaciones (TIOCSTI, token, binarios), borra los restos de ejecuciones anteriores en `<baseDir>/arreglos/`: las entradas `<n>-<pid>-<aleatorio>` cuyo pid ya no existe y las de formato antiguo `<n>-<aleatorio>`. Antes de borrar cada una mata (`SIGKILL`) los procesos cuya linea de ordenes contiene su ruta. Si una no se puede borrar, avisa con `[WARNING]` y sigue con las demas. Lo que no encaja con ningun formato no se toca.
1. Crea `<baseDir>/arreglos/<n>-<pid>-<aleatorio>/` con permisos 0700 (`<pid>` es el del script; `<aleatorio>` son 6 caracteres de mkdtemp).
2. Clona `https://github.com/hugovelez16/job-radar.git` en `repo/` con el git del host, sin configuracion global, y hace `checkout -b <rama> origin/main`. Despues fija `core.hooksPath` a `.githooks` en el clon. No se usa `--reference`, `--shared` ni nada del clon dedicado.
3. Crea `home/` con una copia solo de `<baseDir>/home-arreglo/gh/` y `.gitconfig` (sin seguir enlaces simbolicos) y un `.claude.json` con el onboarding hecho y `repo/` como directorio de confianza.
4. Lanza `pasta` y dentro `bwrap`. El sandbox solo monta `repo/` (lectura y escritura) y `home/` como HOME. No ve el repositorio del host, el clon dedicado, el worktree de Orca ni `<baseDir>`.
5. Al terminar borra `<baseDir>/arreglos/<n>-<pid>-<aleatorio>/` completo con `rm`, sin ejecutar git dentro. Antes de borrar, tambien en la salida normal o con error, mata los procesos que aun usen el directorio (`SIGTERM` y, a los 5 s, `SIGKILL`) y devuelve el permiso de escritura a los directorios que lo hayan perdido, sin seguir enlaces simbolicos. Si 5 s despues del `SIGKILL` quedara algun proceso, borra igualmente.

Senales: `SIGHUP`, `SIGTERM` y `SIGINT` abortan la preparacion o el arreglo. Terminar `pasta` no termina `bwrap`, asi que el script senala a todos los descendientes del proceso que lanzo y a los procesos cuya linea de ordenes contiene el directorio desechable (`SIGTERM` y, a los 5 s, `SIGKILL`); despues borra el directorio y termina con codigo 128 + numero de la senal. Una segunda senal no interrumpe el borrado. Con `SIGKILL` al script no hay limpieza: el directorio queda, y el sandbox puede seguir en marcha, hasta el siguiente arranque (paso 0).

Red: `pasta` sin puertos reenviados y sin pasarela hacia el host. Solo se cortan el loopback del host y la IP de la interfaz que copia `pasta`. El arreglo SI llega a Internet y a la LAN (otros equipos, servicios de la red local y el router), y pueden ser accesibles los servicios del host que escuchen en otras direcciones suyas (`docker0`, VPN, una segunda interfaz). GitHub y el registro de npm responden. DNS: se usa `/run/systemd/resolve/resolv.conf`, no el stub `127.0.0.53`.

Desviacion de la spec: `pasta` lleva `-f` (primer plano). Sin el, se pone en segundo plano y devuelve antes de que acabe el arreglo.

## HOME del arreglo y login de gh

`<baseDir>/home-arreglo/` es la fuente de la identidad dedicada. Se copia en cada arreglo y no se monta directamente. Preparacion, una vez, con la cuenta dedicada:

```bash
GH_CONFIG_DIR=~/.local/share/job-radar-incidencias/home-arreglo/gh gh auth login --insecure-storage
GIT_CONFIG_GLOBAL=~/.local/share/job-radar-incidencias/home-arreglo/.gitconfig gh auth setup-git
```

`--insecure-storage` guarda el token en el fichero de `gh/` (en el HOME del arreglo, que se borra al terminar). `setup-git` escribe el ayudante de credenciales en `.gitconfig` del HOME del arreglo; el `.gitconfig` debe tener nombre y correo de la identidad dedicada, no del propietario.

Comprobar despues que la sesion del propietario no ha cambiado: `gh auth status` en el equipo debe seguir mostrando la cuenta del propietario.

## Permisos de Claude

Los permisos de herramientas que pida Claude dentro del arreglo se aprueban en la terminal de Orca, donde el propietario ve la sesion. El HOME desechable ya trae el onboarding y el clon como de confianza.

## Limpieza del workspace de Orca

El agente del arreglo no puede archivar su workspace de Orca: no tiene acceso a Orca desde el sandbox. El propietario lo limpia a mano tras el merge (`orca worktree rm` o desde la app).

## Labels de GitHub

Crear antes de activar, en el repositorio: `origen/incidencia` y `modelo/sonnet`. El script solo usa labels de esta lista cerrada (`scripts/incidencias/issue.mjs`): `tipo/fix`, `area/worker`, `area/web`, `area/infra`, `prioridad/media`, `modelo/sonnet`, `origen/incidencia`. Comprobar que existen las demas.

## Comprobar sin escribir

```bash
node scripts/incidencias/main.mjs --dry-run
```

Consulta pendientes (GET), diagnostica y muestra por log la issue que crearia. No hace POST, no escribe en GitHub y no lanza nada. Cuenta las llamadas y el coste en el estado local.

## Activar

Lo hace el propietario, en este orden:

1. Identidad de GitHub dedicada: cuenta propia con acceso de escritura al repositorio. Preparar su HOME (seccion "HOME del arreglo y login de gh") y definir la variable de Actions `INCIDENCIAS_AUTOR` con su login (`docs/operaciones/configuracion-github.md`); sin ella el check `Alcance de incidencias` no se aplica a nadie.
2. Labels `origen/incidencia` y `modelo/sonnet` (seccion "Labels de GitHub").
3. Crear el fichero de entorno con sus permisos antes de escribir ningun token (no toca uno que ya exista):

   ```bash
   install -d -m 700 ~/.local/share/job-radar-incidencias
   test -f ~/.local/share/job-radar-incidencias/env || install -m 600 /dev/null ~/.local/share/job-radar-incidencias/env
   ```

   Token de Claude: `claude setup-token` y guardarlo como `INCIDENCIAS_CLAUDE_TOKEN` en `<baseDir>/env`.
4. Token de la API: generarlo (`openssl rand -hex 32`), guardarlo como secreto de Komodo, anadirlo al `environment` del stack, redesplegar y copiar el mismo valor como `INCIDENCIAS_API_TOKEN` en `<baseDir>/env`.
5. Resto de `<baseDir>/env` (`INCIDENCIAS_API_URL`, `INCIDENCIAS_AUTOR`, `INCIDENCIAS_ACTIVO=1`), clon dedicado y prueba con `--dry-run`.
6. `/incidencias on` en Telegram. La API responde `activo: true` solo con este ajuste; el script exige ademas `INCIDENCIAS_ACTIVO=1`.
7. Temporizador de usuario (abajo).

### Temporizador de usuario

No lo crea este repositorio. `~/.config/systemd/user/job-radar-incidencias.service`, con la ruta del checkout del propietario:

```ini
[Unit]
Description=Agente de incidencias de job-radar

[Service]
Type=oneshot
ExecStart=/usr/bin/env node %h/00_datos/job-radar/scripts/incidencias/main.mjs
```

`~/.config/systemd/user/job-radar-incidencias.timer`:

```ini
[Unit]
Description=Agente de incidencias cada 10 minutos

[Timer]
OnBootSec=5min
OnUnitActiveSec=10min

[Install]
WantedBy=timers.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now job-radar-incidencias.timer
```

El servicio usa el `PATH` de systemd de usuario: `node`, `claude`, `gh`, `orca`, `bwrap` y `pasta` tienen que estar en el (`systemctl --user show-environment`).

## Apagar

`/incidencias off` en Telegram (solo desde `TELEGRAM_CHAT_ID`); `/incidencias estado` lo confirma. La siguiente ejecucion del script no hace nada. Una ejecucion ya en curso solo vuelve a mirar el ajuste antes de lanzar un arreglo: puede seguir llamando a Claude, enviando informes y creando issues. Para cortarla, `systemctl --user stop job-radar-incidencias.service`. Tampoco interrumpe un arreglo ya en marcha: para eso, cerrar su terminal en Orca.

Alternativas en la maquina de desarrollo: `INCIDENCIAS_ACTIVO=0` en `<baseDir>/env` o `systemctl --user disable --now job-radar-incidencias.timer`.

## Diagnostico

- `journalctl --user -u job-radar-incidencias.service`: salida de cada ejecucion (`[ERROR]` indica por que se desactivo).
- `node scripts/incidencias/main.mjs --dry-run`: que diagnosticaria y que issue crearia. Llama a Claude aunque el agente este apagado y consume topes.
- `/incidencias estado` y `/incidencia <id>` en Telegram: estado desde produccion.
- `<baseDir>/estado.json`: contadores y topes consumidos (seccion "Estado y bloqueos").

## Criterio de fallo tras un arreglo

Un arreglo fusionado se da por fallido si la incidencia reaparece mas de 30 minutos despues de la fecha de fusion del PR. Se compara con la fecha de fusion, no con el SHA: el paquete de la incidencia no se actualiza en las reapariciones, asi que el SHA no sirve para saber si el error es nuevo.

Si falla, el PR fusionado deja de contar para esa incidencia (`prDescartado`), se reabre la issue y el arreglo puede relanzarse, con los topes de intentos.

## Estado y bloqueos

- `<baseDir>/estado.json` (0600): contadores de llamadas, arreglos, coste e intentos, y el registro por incidencia. Si existe y no es JSON valido, el script falla y no reinicia contadores; revisarlo a mano.
- `<baseDir>/lock`: impide dos ejecuciones a la vez. Si el pid ya no vive, se sustituye.
