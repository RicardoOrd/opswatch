#!/usr/bin/env bash
# Prueba que la última copia diaria del remoto se puede restaurar (OW-058). La lanza opswatch-restore-check@<entorno>.timer
# cada semana y avisa al vigilante de HC_RESTORE_CHECK_URL.
#
#   restore-check.sh <staging|prod>
#
# Baja la última copia diaria completa (con su manifiesto) y la restaura en un PostgreSQL desechable: la misma imagen, por
# digest, que usa deploy/compose.yml, sin red (`--network none`), sin tocar la base real, y que se borra siempre al acabar.
# Falla —y avisa a /fail— si:
#   - no hay ninguna copia completa, o la última tiene más de 48 h;
#   - la copia está cortada o alterada (su SHA-256 no es el del manifiesto) o no se abre con la clave del servidor;
#   - pg_restore falla;
#   - el historial de Flyway no está completo y sin migraciones fallidas, o termina en otra versión que la del manifiesto;
#   - los recuentos de filas no coinciden con los del manifiesto.
# Una copia sin manifiesto no está completa y se ignora.
set -euo pipefail

SCRIPT_NAME=restore-check
# shellcheck source=deploy/bin/backup-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

readonly MAX_AGE_SECONDS=$((48 * 3600))

[[ $# -eq 1 && ( $1 == staging || $1 == prod ) ]] || {
  echo "Uso: $0 <staging|prod>" >&2
  exit 2
}

workdir=""
container=""

cleanup() {
  [[ -z ${container} ]] || docker rm -f -v "${container}" > /dev/null 2>&1 || warn "no se pudo borrar el contenedor ${container}"
  [[ -z ${workdir} ]] || rm -rf -- "${workdir}"
}

load_config HC_RESTORE_CHECK_URL
require_environment "$1"
ping_start
require_tools docker age age-keygen rclone jq flock curl sha256sum
require_docker_running
require_key_in_recipients "${AGE_KEY_DEFAULT}"
take_lock restore-check 0

# La imagen de PostgreSQL es la de producción: la que instaló install.sh en el entorno, por digest
compose_file=${BACKUP_PREFIX}/${ENVIRONMENT}/compose.yml
[[ -f ${compose_file} ]] || die "no existe ${compose_file}: ¿se ejecutó install.sh?"
pg_image=$(awk '/^[[:space:]]+image: postgres:/ {print $2; exit}' "${compose_file}")
[[ ${pg_image} =~ ^postgres:[^@]+@sha256:[0-9a-f]{64}$ ]] || die "no se encontró la imagen de PostgreSQL por digest en ${compose_file}"

latest_remote_copy daily
[[ -n ${LATEST_COPY} ]] || die "no hay ninguna copia diaria completa de ${ENVIRONMENT} en el remoto"
stem=${LATEST_COPY#*/}
age_seconds=$(stem_age_seconds "${stem}")
if ((age_seconds > MAX_AGE_SECONDS)); then
  die "la última copia diaria es ${stem} y tiene $((age_seconds / 3600)) h: más de 48 h sin una copia nueva"
fi

workdir=$(mktemp -d "${ENV_BACKUPS}/.restore-check.XXXXXX")
log "Descargando daily/${stem} ($((age_seconds / 3600)) h)"
download_copy daily "${stem}" "${workdir}"
open_manifest "${AGE_KEY_DEFAULT}" "${workdir}/${stem}.json.age"
verify_dump_sum "${workdir}/${stem}.dump.age"

# Restos de una ejecución anterior que no pudo limpiar (un kill -9, por ejemplo)
leftovers=$(docker ps -aq --filter "label=opswatch.restore-check=${ENVIRONMENT}")
if [[ -n ${leftovers} ]]; then
  # shellcheck disable=SC2086  # Una lista de ids
  docker rm -f -v ${leftovers} > /dev/null 2>&1 || true
fi

log "PostgreSQL desechable (${pg_image%%@*})"
container=$(docker run -d --name "opswatch-restore-check-${ENVIRONMENT}-$$" --label "opswatch.restore-check=${ENVIRONMENT}" \
  --network none --memory 512m --read-only --tmpfs /tmp --tmpfs /run/postgresql \
  --security-opt no-new-privileges:true --cap-drop ALL --cap-add CHOWN --cap-add FOWNER --cap-add SETGID --cap-add SETUID \
  -e POSTGRES_USER=opswatch -e POSTGRES_DB=opswatch -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_INITDB_ARGS=--no-sync \
  "${pg_image}" -c fsync=off -c synchronous_commit=off -c full_page_writes=off) || die "no se pudo arrancar el PostgreSQL desechable"
# Por TCP en el loopback: durante la inicialización, el servidor temporal solo escucha en el socket Unix
wait_ready() {
  docker exec "${container}" pg_isready -q -h 127.0.0.1 -U opswatch -d opswatch
}
deadline=$((SECONDS + 120))
until wait_ready; do
  ((SECONDS < deadline)) || die "el PostgreSQL desechable no quedó listo en 120 s"
  sleep 1
done

log "Restaurando"
age -d -i "${AGE_KEY_DEFAULT}" "${workdir}/${stem}.dump.age" \
  | docker exec -i "${container}" pg_restore --format=custom --exit-on-error -U opswatch -d opswatch \
  || die "pg_restore falló con la copia ${stem}"
verify_restored_db "${container}" opswatch

log "Copia daily/${stem} restaurada y verificada: Flyway $(jq -r '.flyway_version' <<< "${MANIFEST}"), $(jq -r '.tables | length' <<< "${MANIFEST}") tablas"
ping_ok
