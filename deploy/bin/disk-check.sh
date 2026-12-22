#!/usr/bin/env bash
# Avisa si pasa del 80 % el sistema de ficheros de /, el de los datos de Docker o el de las copias (OW-058). Lo lanza
# opswatch-disk-check.timer cada hora y avisa al vigilante de HC_DISK_URL.
#
#   disk-check.sh
#
# Con un sistema de ficheros por encima del umbral, sale con 1 y manda /fail con cuál es. El umbral es BACKUP_DISK_THRESHOLD
# (80 por defecto, en backup.env). No necesita age ni rclone: sigue funcionando con la configuración de las copias a medias.
set -euo pipefail

SCRIPT_NAME=disk-check
# shellcheck source=deploy/bin/backup-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

[[ $# -eq 0 ]] || {
  echo "Uso: $0" >&2
  exit 2
}

load_config HC_DISK_URL --sin-age
ping_start
threshold=${BACKUP_DISK_THRESHOLD:-80}
if [[ ! ${threshold} =~ ^[0-9]+$ ]] || ((threshold < 1 || threshold > 100)); then
  die "BACKUP_DISK_THRESHOLD debe ser un entero entre 1 y 100"
fi

labels=("/")
paths=("/")
if command -v docker > /dev/null && docker_root=$(docker info --format '{{.DockerRootDir}}' 2> /dev/null) && [[ -d ${docker_root} ]]; then
  labels+=("datos de Docker")
  paths+=("${docker_root}")
else
  warn "no se pudo localizar el directorio de datos de Docker: no se comprueba"
fi
if [[ -d ${BACKUP_ROOT} ]]; then
  labels+=("copias")
  paths+=("${BACKUP_ROOT}")
else
  warn "no existe ${BACKUP_ROOT}: no se comprueba el disco de las copias"
fi
labels[0]="sistema"

over=()
for i in "${!paths[@]}"; do
  read -r mount used < <(df -P "${paths[i]}" | awk 'NR == 2 {gsub("%", "", $5); print $6, $5}')
  log "${labels[i]} (${paths[i]}, montado en ${mount}): ${used} % usado"
  if ((used > threshold)); then
    over+=("${labels[i]} (${mount}) al ${used} %")
  fi
done

if ((${#over[@]} > 0)); then
  die "disco por encima del ${threshold} %: $(
    IFS=,
    echo "${over[*]}"
  )"
fi
ping_ok
