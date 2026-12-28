#!/usr/bin/env bash
# Instala Chromium y WebKit de Playwright con los paquetes del sistema que necesitan (job `e2e` de ci.yml, solo en Linux con apt).
#
#   cd e2e && bash scripts/install-browsers.sh <directorio de paquetes>
#
# `npx playwright install --with-deps` baja 140 MB de paquetes de Ubuntu en cada ejecución, y el espejo de Azure del runner a
# veces va a 150 kB/s: el paso tardaba 15 minutos o agotaba el límite del job. Aquí:
#
#   - los paquetes van a <directorio>, que ci.yml guarda en la caché de Actions: con ella, apt solo baja lo que cambió;
#   - la descarga va aparte de la instalación y con un tope de tiempo. Si no termina, sigue desde donde iba con
#     archive.ubuntu.com. Cortar una descarga no deja nada a medias; cortar una instalación, sí.
#
# Variables, para las pruebas: APT_ETC (/etc/apt) y DOWNLOAD_LIMITS, los segundos de cada intento ("120 240 240").
set -euo pipefail

[[ $# -eq 1 && $1 == /* ]] || {
  echo "Uso: $0 <directorio de paquetes, ruta absoluta>" >&2
  exit 2
}
readonly ARCHIVES=$1
readonly APT_ETC=${APT_ETC:-/etc/apt}
read -ra limits <<< "${DOWNLOAD_LIMITS:-120 240 240}"

sudo mkdir -p "${ARCHIVES}/partial"
# El timeout de apt corta una conexión parada, no una lenta: para esa está el tope de cada intento
sudo tee "${APT_ETC}/apt.conf.d/99playwright" > /dev/null << CONF
Dir::Cache::archives "${ARCHIVES}/";
Acquire::Retries "3";
Acquire::http::Timeout "20";
Acquire::https::Timeout "20";
CONF

# Los paquetes que faltan, uno por línea y con dos espacios delante. Sale con 1 si falta alguno: no es un error
missing_packages() {
  { npx playwright install-deps --dry-run chromium webkit || true; } | sed -nE 's/^  ([a-z0-9][a-z0-9+.:-]*)$/\1/p'
}

download() {
  local end=$((SECONDS + $1)) left packages=()
  sudo timeout --kill-after=10 "$1" apt-get update -q || return 1
  mapfile -t packages < <(missing_packages)
  ((${#packages[@]} > 0)) || return 0
  echo "Faltan ${#packages[@]} paquetes"
  # Lo que queda del tope: es del intento entero. Con 0, `timeout` no pondría ninguno
  left=$((end - SECONDS))
  ((left > 0)) || return 1
  sudo timeout --kill-after=10 "${left}" apt-get install -qy --no-install-recommends --download-only "${packages[@]}"
}

# El runner lee sus espejos de este fichero (`mirror+file:` en los orígenes de apt). Las firmas las comprueba apt igual
use_main_mirror() {
  local mirrors=${APT_ETC}/apt-mirrors.txt
  [[ -f ${mirrors} ]] || return 0
  printf 'http://archive.ubuntu.com/ubuntu/\tpriority:1\nhttp://security.ubuntu.com/ubuntu/\tpriority:2\n' | sudo tee "${mirrors}" > /dev/null
}

downloaded=false
for limit in "${limits[@]}"; do
  if download "${limit}"; then
    downloaded=true
    break
  fi
  echo "::warning::La descarga de paquetes de Ubuntu no terminó en ${limit} s: sigue con archive.ubuntu.com"
  use_main_mirror
done
if [[ ${downloaded} == false ]]; then
  echo "::error::Los espejos de Ubuntu no responden. No es un fallo del código: relanza el job"
  exit 1
fi

npx playwright install --with-deps chromium webkit

# Lo que se guarda en la caché: sin las versiones que ya no están en el espejo, y legible para la acción, que no es root
sudo apt-get autoclean -q > /dev/null
sudo rm -rf "${ARCHIVES}/partial" "${ARCHIVES}/lock"
sudo chown -R "$(id -u):$(id -g)" "${ARCHIVES}"
echo "Paquetes en la caché: $(find "${ARCHIVES}" -name '*.deb' | wc -l), $(du -sm "${ARCHIVES}" | cut -f1) MB"
