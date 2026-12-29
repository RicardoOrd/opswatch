#!/usr/bin/env bash
# Instala age 1.4.0 y rclone 1.76.1 (las copias de seguridad, OW-058) desde su publicación oficial, comprobados contra una
# suma SHA-256 fijada aquí. Si la suma de lo descargado no coincide, no instala nada.
#
#   sudo bash deploy/bin/install-tools.sh [directorio]      por defecto /opt/opswatch/tools
#
# Idempotente: lo que ya está en la versión pedida no se vuelve a descargar. No va en /opt/opswatch/bin: install.sh retira de
# ahí lo que no está en deploy/ (y /opt/opswatch/tools no lo poda). Instala `age`, `age-keygen` y `rclone`.
#
# Servidor compartido (OW-063): NUNCA instala en /usr/local/bin ni en ningún directorio del sistema donde estén los programas de
# otros: un `age` o un `rclone` de otra versión pisaría el que usan las copias de otro servicio. Los scripts de OpsWatch lo ponen
# primero en su PATH (backup-lib.sh, gate.sh) y nadie más lo ve. Se niega a escribir en esos directorios, también si se le pasan
# a mano.
#
# Las sumas salen de los ficheros oficiales (el 2026-12-22):
#   rclone  https://downloads.rclone.org/v1.76.1/SHA256SUMS (firmado con PGP por el proyecto)
#   age     el campo `digest` de los ficheros de https://github.com/FiloSottile/age/releases/tag/v1.4.0, que coincide con lo
#           descargado (age no publica un fichero de sumas)
# Al subir de versión se cambian la versión y las cuatro sumas, de la misma fuente.
#
# Variables, para las pruebas: OPSWATCH_PREFIX (/opt/opswatch), OPSWATCH_TOOLS_DIR (el directorio de destino, si no se pasa como
# argumento) y
# OPSWATCH_TOOLS_MIRROR (una URL de la que bajar los dos ficheros en lugar de sus sitios oficiales; las sumas siguen siendo
# las fijadas, así que un espejo con otro contenido no instala nada).
set -euo pipefail

readonly AGE_VERSION=1.4.0
readonly RCLONE_VERSION=1.76.1

declare -A SHA256=(
  ["age-v${AGE_VERSION}-linux-amd64.tar.gz"]=63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd
  ["age-v${AGE_VERSION}-linux-arm64.tar.gz"]=2d6f8a8c3eb30f365103993601a71fce71e57eeccf6a4c43c42192f899eab436
  ["rclone-v${RCLONE_VERSION}-linux-amd64.zip"]=76e009a1d5d9325eeec3f9e0f6140c48f7b06a8cc66cec4d8ce8f1024ffa6c31
  ["rclone-v${RCLONE_VERSION}-linux-arm64.zip"]=3eef4b7ed3f71f9d8c37ab63939caafb35f61441819bb91c53b4ce5c1181c698
)

die() {
  echo "Error: $*" >&2
  exit 1
}

[[ $# -le 1 ]] || {
  echo "Uso: $0 [directorio]" >&2
  exit 2
}
dest=${1:-${OPSWATCH_TOOLS_DIR:-${OPSWATCH_PREFIX:-/opt/opswatch}/tools}}
# Sin `..` ni barras de más: se compara la ruta tal cual con la lista de directorios del sistema
dest=$(realpath -m -- "${dest}")
case ${dest} in
  / | /bin | /sbin | /usr | /usr/bin | /usr/sbin | /usr/local | /usr/local/bin | /usr/local/sbin | /opt | /opt/bin | /snap/bin)
    die "no se instala en ${dest}: es un directorio de programas del sistema, que comparte con otros servicios. Usa /opt/opswatch/tools"
    ;;
esac

missing=()
for tool in curl tar unzip sha256sum install uname mktemp realpath; do
  command -v "${tool}" > /dev/null || missing+=("${tool}")
done
((${#missing[@]} == 0)) || die "falta ${missing[*]}"

case $(uname -m) in
  x86_64 | amd64) arch=amd64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) die "arquitectura no admitida: $(uname -m) (solo amd64 y arm64)" ;;
esac

age_file=age-v${AGE_VERSION}-linux-${arch}.tar.gz
rclone_file=rclone-v${RCLONE_VERSION}-linux-${arch}.zip

# La versión que ya hay en el destino, para no repetir la descarga
have_age() {
  [[ -x ${dest}/age && -x ${dest}/age-keygen ]] && [[ $("${dest}/age" --version 2> /dev/null) == "v${AGE_VERSION}" ]]
}
have_rclone() {
  [[ -x ${dest}/rclone ]] || return 1
  local version
  version=$("${dest}/rclone" version 2> /dev/null) || return 1
  [[ ${version%%$'\n'*} == "rclone v${RCLONE_VERSION}" ]]
}

need=()
have_age || need+=(age)
have_rclone || need+=(rclone)
if ((${#need[@]} == 0)); then
  echo "Sin cambios: age ${AGE_VERSION} y rclone ${RCLONE_VERSION} ya están en ${dest}"
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf -- "${work}"' EXIT

url_of() {
  local file=$1
  if [[ -n ${OPSWATCH_TOOLS_MIRROR:-} ]]; then
    echo "${OPSWATCH_TOOLS_MIRROR%/}/${file}"
  elif [[ ${file} == age-* ]]; then
    echo "https://github.com/FiloSottile/age/releases/download/v${AGE_VERSION}/${file}"
  else
    echo "https://downloads.rclone.org/v${RCLONE_VERSION}/${file}"
  fi
}

# Descarga y comprueba antes de abrir nada: si una suma falla, no se instala ninguna de las dos herramientas
fetch() {
  local file=$1 expected=${SHA256[$1]:-}
  [[ -n ${expected} ]] || die "no hay suma fijada para ${file}"
  echo "Descargando ${file}"
  curl --fail --silent --show-error --location --retry 3 --max-time 600 --output "${work}/${file}" "$(url_of "${file}")" \
    || die "no se pudo descargar ${file}"
  local actual
  actual=$(sha256sum "${work}/${file}" | cut -d' ' -f1)
  [[ ${actual} == "${expected}" ]] || die "la suma de ${file} no coincide (esperada ${expected}, descargada ${actual}); no se instala nada"
}

for tool in "${need[@]}"; do
  case ${tool} in
    age) fetch "${age_file}" ;;
    rclone) fetch "${rclone_file}" ;;
  esac
done

install -d -m 0755 "${dest}"
for tool in "${need[@]}"; do
  case ${tool} in
    age)
      mkdir "${work}/age-x"
      tar -xzf "${work}/${age_file}" -C "${work}/age-x" age/age age/age-keygen
      install -m 0755 "${work}/age-x/age/age" "${dest}/age"
      install -m 0755 "${work}/age-x/age/age-keygen" "${dest}/age-keygen"
      echo "Instalado age ${AGE_VERSION} en ${dest}"
      ;;
    rclone)
      mkdir "${work}/rclone-x"
      unzip -q -j "${work}/${rclone_file}" "rclone-v${RCLONE_VERSION}-linux-${arch}/rclone" -d "${work}/rclone-x"
      install -m 0755 "${work}/rclone-x/rclone" "${dest}/rclone"
      echo "Instalado rclone ${RCLONE_VERSION} en ${dest}"
      ;;
  esac
done
