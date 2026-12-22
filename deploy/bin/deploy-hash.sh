#!/usr/bin/env bash
# Hash de deploy/ para saber si lo instalado en el servidor es lo del tag que se despliega.
#
#   deploy-hash.sh [directorio]     sin argumento, el deploy/ que contiene este script
#
# Es la suma SHA-256 de la lista «hash del contenido  ruta relativa», en orden de bytes de la ruta. Solo cuenta el
# contenido: ni fechas, ni permisos, ni el fin de línea (CRLF y LF dan lo mismo), así que sale igual desde un checkout de
# git en Windows, en Linux o en un runner. Se deja fuera test/, que no se instala. install.sh guarda el resultado y el
# despliegue (OW-059) lo compara con el del tag.
set -euo pipefail

root=${1:-"$(cd "$(dirname "$0")/.." && pwd)"}
[[ -d ${root} ]] || {
  echo "Error: ${root} no es un directorio" >&2
  exit 1
}

cd "${root}"
export LC_ALL=C

find . -type f ! -path './test/*' -print0 | sort -z | while IFS= read -r -d '' file; do
  printf '%s  %s\n' "$(tr -d '\r' < "${file}" | sha256sum | cut -d' ' -f1)" "${file#./}"
done | sha256sum | cut -d' ' -f1
