#!/usr/bin/env bash
# Imprime en stdout el SHA del ultimo despliegue correcto de main, o nada.
# Entrada: EVENT_NAME, REPO (GH_TOKEN para gh). Mensajes a stderr. Siempre exit 0.
set -u

if [ "$EVENT_NAME" = "workflow_dispatch" ]; then
  exit 0
fi

BASE=""
if ! BASE="$(gh run list --repo "$REPO" --workflow deploy.yml --branch main --status success --limit 1 --json headSha --jq '.[0].headSha // empty')"; then
  BASE=""
fi

if [ -n "$BASE" ] && git cat-file -e "$BASE^{commit}" 2>/dev/null; then
  printf '%s\n' "$BASE"
  exit 0
fi

echo "[WARNING] No se pudo obtener el ultimo despliegue correcto; se construye todo." >&2
exit 0
