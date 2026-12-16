#!/usr/bin/env bash
# Imprime en stdout la ruta del script a ejecutar.
# Entrada: EVENT_NAME, BASE_SHA, SCRIPT (ruta relativa en el repo), DESTINO (ruta absoluta).
# En pull_request, el script se toma de la base (no del PR) y se escribe en DESTINO.
# Mensajes a stderr.
set -u

if [ "$EVENT_NAME" != "pull_request" ]; then
  printf '%s\n' "$SCRIPT"
  exit 0
fi

if [ -z "$BASE_SHA" ] || ! git cat-file -e "$BASE_SHA^{commit}" 2>/dev/null; then
  echo "[ERROR] BASE_SHA no es un commit valido: '$BASE_SHA'." >&2
  exit 1
fi

if git cat-file -e "$BASE_SHA:$SCRIPT" 2>/dev/null; then
  if ! git show "$BASE_SHA:$SCRIPT" > "$DESTINO"; then
    echo "[ERROR] No se pudo extraer $SCRIPT de la base $BASE_SHA." >&2
    exit 1
  fi
  printf '%s\n' "$DESTINO"
  exit 0
fi

echo "[INFO] La base no tiene $SCRIPT; se usa el del PR." >&2
printf '%s\n' "$SCRIPT"
