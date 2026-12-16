#!/usr/bin/env bash
# Imprime en stdout una linea "app=true" o "app=false" (salida para GITHUB_OUTPUT).
# Entrada: EVENT_NAME, BASE_SHA, HEAD_SHA. Se ejecuta con cwd = raiz del repo.
# Fuera de pull_request: app=true si existe ./package.json.
# En pull_request: app=true si package.json esta en la base o en el head del PR,
# de modo que un PR no pueda dejar app=false borrando o renombrando package.json.
# Mensajes a stderr.
set -u

if [ "${EVENT_NAME:-}" != "pull_request" ]; then
  if [ -f package.json ]; then
    echo "app=true"
  else
    echo "app=false"
  fi
  exit 0
fi

for SHA in "${BASE_SHA:-}" "${HEAD_SHA:-}"; do
  if [ -z "$SHA" ] || ! git cat-file -e "$SHA^{commit}" 2>/dev/null; then
    echo "[ERROR] SHA de PR no es un commit valido: '$SHA' (BASE_SHA='${BASE_SHA:-}', HEAD_SHA='${HEAD_SHA:-}')." >&2
    exit 1
  fi
done

if git cat-file -e "$BASE_SHA:package.json" 2>/dev/null; then
  echo "[INFO] package.json existe en la base $BASE_SHA." >&2
  echo "app=true"
elif git cat-file -e "$HEAD_SHA:package.json" 2>/dev/null; then
  echo "[INFO] package.json existe en el head $HEAD_SHA." >&2
  echo "app=true"
else
  echo "[INFO] package.json no existe ni en la base ni en el head." >&2
  echo "app=false"
fi
