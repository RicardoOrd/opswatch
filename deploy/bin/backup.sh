#!/usr/bin/env bash
# Copia de seguridad cifrada de la base de datos de un entorno (OW-058).
#
#   backup.sh <staging|prod> [daily|predeploy]
#
# `daily` es la copia diaria (la lanza opswatch-backup@<entorno>.timer) y `predeploy` la de antes de cada despliegue de
# producción (OW-059: si esta falla, el despliegue se detiene; por eso cualquier fallo sale con un código distinto de cero).
#
#   1. pg_dump -Fc dentro del contenedor de PostgreSQL, en streaming a age: ningún volcado sin cifrar toca el disco.
#   2. El volcado y los recuentos de filas salen del mismo snapshot (pg_export_snapshot en una sesión REPEATABLE READ que
#      sigue abierta mientras dura el volcado): la base recibe escrituras mientras se copia.
#   3. Se guardan, en /var/backups/opswatch/<entorno>/<clase>/, dos ficheros cifrados con los destinatarios de
#      BACKUP_AGE_RECIPIENTS: <AAAAMMDDTHHMMSSZ>.dump.age y <AAAAMMDDTHHMMSSZ>.json.age, el manifiesto (versión de Flyway,
#      filas por tabla, SHA-256 del volcado cifrado y digest de la imagen desplegada).
#   4. Se suben al remoto (BACKUP_REMOTE/<entorno>/<clase>/): primero el volcado y al final el manifiesto, y cada subida se
#      comprueba descargándola. Sin manifiesto una copia no está completa y nadie la usa. La primera copia diaria de cada
#      semana ISO va también a weekly/.
#   5. Solo después de una subida comprobada se aplica la retención, en local y en el remoto: 7 diarias, 4 semanales y 5 de
#      predeploy. Nunca se borra la copia recién hecha ni nada que no tenga nombre de copia.
#
# Solo corre uno a la vez por entorno (flock): si otro está en curso, espera hasta 15 minutos. Avisa al vigilante de
# HC_BACKUP_URL. Configuración: /etc/opswatch/backup.env (deploy/env/backup.env.example).
set -euo pipefail

SCRIPT_NAME=backup
# shellcheck source=deploy/bin/backup-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

usage() {
  echo "Uso: $0 <staging|prod> [daily|predeploy]" >&2
  exit 2
}

[[ $# -ge 1 && $# -le 2 ]] || usage
kind=${2:-daily}
[[ ${kind} == daily || ${kind} == predeploy ]] || usage
[[ $1 == staging || $1 == prod ]] || usage

load_config HC_BACKUP_URL
require_environment "$1"
ping_start
require_tools docker age age-keygen rclone jq flock curl sha256sum
require_key_in_recipients "${AGE_KEY_DEFAULT}"
take_lock backup 900

partials=()
SNAP_PID=""

cleanup() {
  [[ -z ${SNAP_PID} ]] || kill "${SNAP_PID}" 2> /dev/null || true
  if ((${#partials[@]} > 0)); then
    rm -f -- "${partials[@]}"
  fi
}

# La sesión que exporta el snapshot sigue abierta (coproc) mientras dura el volcado. Lo que se le manda es SQL; para saber
# dónde acaba cada respuesta se pide después un valor centinela
start_snapshot() {
  coproc SNAP { docker exec -i "${pg}" psql -X -q -A -t -v ON_ERROR_STOP=1 -U opswatch -d opswatch; }
}

snap_query() {
  local line
  SNAP_OUT=""
  printf '%s\nSELECT %s;\n' "$1" "'__fin__'" >&"${SNAP[1]}" || return 1
  while IFS= read -r -t 600 line <&"${SNAP[0]}"; do
    [[ ${line} != __fin__ ]] || return 0
    SNAP_OUT+=${line}$'\n'
  done
  return 1
}

last_line() {
  printf '%s' "$1" | sed '/^$/d' | tail -n 1
}

pg=$(compose_container "${ENVIRONMENT}" postgres)
[[ -n ${pg} ]] || die "no hay un contenedor de PostgreSQL en marcha para ${COMPOSE_PROJECT}"

stem=$(date -u +%Y%m%dT%H%M%SZ)
created_at=$(date -u +%FT%TZ)
local_dir=${ENV_BACKUPS}/${kind}
install -d -m 0700 "${local_dir}"
# Restos de una ejecución cortada
find "${ENV_BACKUPS}" -maxdepth 2 -type f -regextype posix-extended -regex '.*/[0-9]{8}T[0-9]{6}Z\.(dump|json)\.age\.partial' -delete
[[ ! -e ${local_dir}/${stem}.dump.age ]] || die "ya existe una copia ${stem} en ${local_dir}"
dump_file=${local_dir}/${stem}.dump.age
manifest_file=${local_dir}/${stem}.json.age
partials=("${dump_file}.partial" "${manifest_file}.partial")

# Imagen que está desplegada, para el manifiesto
app_image=desconocida
app_digest=desconocido
app=$(compose_container "${ENVIRONMENT}" app)
if [[ -n ${app} ]]; then
  app_image=$(docker inspect --format '{{.Config.Image}}' "${app}")
  if [[ ${app_image} == *@sha256:* ]]; then
    app_digest=${app_image#*@}
  else
    app_digest=$(docker inspect --format '{{.Image}}' "${app}")
  fi
else
  warn "no hay contenedor de la aplicación en marcha: el manifiesto no llevará su imagen"
fi

log "Copia ${kind} de ${ENVIRONMENT}: ${stem}"
start_snapshot
snap_query 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();' \
  || die "no se pudo abrir la sesión del snapshot"
snapshot=$(last_line "${SNAP_OUT}")
[[ ${snapshot} =~ ^[0-9A-F]+(-[0-9A-F]+)*$ ]] || die "PostgreSQL no devolvió un snapshot válido"

snap_query "${FLYWAY_SQL};" || die "no se pudo leer el historial de Flyway (¿es la base de OpsWatch?)"
flyway_version=$(last_line "${SNAP_OUT}")
[[ -n ${flyway_version} ]] || die "el historial de Flyway no tiene ninguna migración aplicada"
snap_query "${COUNTS_SQL};" || die "no se pudieron contar las filas de las tablas"
tables=$(last_line "${SNAP_OUT}")
jq -e 'type == "object" and length > 0' <<< "${tables}" > /dev/null 2>&1 || die "los recuentos de filas no tienen la forma esperada"

# El volcado, de PostgreSQL a age sin pasar por el disco. Con pipefail, falla si falla cualquiera de los dos
log "Volcado cifrado para ${AGE_RECIPIENT_COUNT} destinatarios"
docker exec "${pg}" pg_dump --format=custom --snapshot="${snapshot}" -U opswatch -d opswatch \
  | age "${AGE_ARGS[@]}" > "${dump_file}.partial" || die "falló el volcado (pg_dump o age)"
printf 'COMMIT;\n\\q\n' >&"${SNAP[1]}" || true
wait "${SNAP_PID}" || true
SNAP_PID=""

[[ -s ${dump_file}.partial ]] || die "el volcado cifrado está vacío"
# La clave del servidor tiene que abrirlo, y por dentro tiene que ser un volcado de PostgreSQL en formato custom
magic=$({ age -d -i "${AGE_KEY_DEFAULT}" "${dump_file}.partial" 2> /dev/null || true; } | head -c 5)
[[ ${magic} == PGDMP ]] || die "el volcado cifrado no se abre con la clave del servidor o no es un volcado de PostgreSQL"
mv -f "${dump_file}.partial" "${dump_file}"

dump_sha256=$(sha256sum "${dump_file}" | cut -d' ' -f1)
dump_bytes=$(stat -c %s "${dump_file}")
jq -n -c --arg environment "${ENVIRONMENT}" --arg kind "${kind}" --arg created_at "${created_at}" --arg name "${stem}" \
  --arg flyway_version "${flyway_version}" --arg dump_sha256 "${dump_sha256}" --argjson dump_bytes "${dump_bytes}" \
  --arg app_image "${app_image}" --arg app_digest "${app_digest}" --argjson tables "${tables}" \
  '{format: 1, environment: $environment, kind: $kind, name: $name, created_at: $created_at, flyway_version: $flyway_version,
    dump_sha256: $dump_sha256, dump_bytes: $dump_bytes, app_image: $app_image, app_digest: $app_digest, tables: $tables}' \
  | age "${AGE_ARGS[@]}" > "${manifest_file}.partial" || die "no se pudo cifrar el manifiesto"
mv -f "${manifest_file}.partial" "${manifest_file}"
log "Copia local lista: ${stem} (${dump_bytes} bytes, Flyway ${flyway_version}, $(jq -r 'length' <<< "${tables}") tablas)"

# Sube <clase> al remoto: el volcado primero, el manifiesto al final, y cada uno se comprueba descargándolo. En weekly, antes
# se hace su copia local
publish() {
  local target=$1 target_dir=${ENV_BACKUPS}/$1 ext
  if [[ ${target} != "${kind}" ]]; then
    install -d -m 0700 "${target_dir}"
    for ext in dump json; do
      cp -p "${local_dir}/${stem}.${ext}.age" "${target_dir}/${stem}.${ext}.age.partial"
      mv -f "${target_dir}/${stem}.${ext}.age.partial" "${target_dir}/${stem}.${ext}.age"
    done
  fi
  for ext in dump json; do
    log "Subiendo ${target}/${stem}.${ext}.age"
    rclone copyto --immutable "${target_dir}/${stem}.${ext}.age" "${REMOTE_ENV}/${target}/${stem}.${ext}.age" \
      || die "no se pudo subir ${target}/${stem}.${ext}.age al remoto"
    rclone check "${target_dir}" "${REMOTE_ENV}/${target}" --one-way --download --include "${stem}.${ext}.age" \
      || die "lo subido de ${target}/${stem}.${ext}.age no coincide con la copia local"
  done
}

publish "${kind}"

# La primera copia diaria de cada semana ISO va también a weekly
retained=(predeploy)
if [[ ${kind} == daily ]]; then
  retained=(daily weekly)
  this_week=$(date -u -d "${stem:0:4}-${stem:4:2}-${stem:6:2}" +%G-%V)
  weekly_names=$(list_names "${REMOTE_ENV}/weekly") || die "no se pudo listar ${REMOTE_ENV}/weekly"
  first_of_week=1
  while IFS= read -r other; do
    [[ -n ${other} ]] || continue
    if [[ $(date -u -d "${other:0:4}-${other:4:2}-${other:6:2}" +%G-%V) == "${this_week}" ]]; then
      first_of_week=0
    fi
  done < <(complete_stems <<< "${weekly_names}")
  if ((first_of_week)); then
    publish weekly
  fi
fi

# Con la subida comprobada, ya se puede borrar lo viejo
for target in "${retained[@]}"; do
  case ${target} in
    daily) keep=${KEEP_DAILY} ;;
    weekly) keep=${KEEP_WEEKLY} ;;
    predeploy) keep=${KEEP_PREDEPLOY} ;;
  esac
  apply_retention "${ENV_BACKUPS}/${target}" "${keep}" "${stem}"
  apply_retention "${REMOTE_ENV}/${target}" "${keep}" "${stem}"
done

log "Copia ${kind} de ${ENVIRONMENT} terminada: ${stem}"
ping_ok
