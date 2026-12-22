#!/usr/bin/env bash
# Despliega una versión de la aplicación, vuelve a la anterior o dice cómo está un entorno (OW-059). Lo ejecuta gate.sh como
# root, por el comando forzado de la clave SSH de CI; también se puede lanzar a mano.
#
#   deploy.sh <staging|prod> deploy <versión> <sha256:digest> <hash de deploy/>
#   deploy.sh <staging|prod> rollback
#   deploy.sh <staging|prod> status
#
# No se fía de gate.sh: vuelve a validar cada argumento. Sale con:
#
#    0  hecho
#   10  petición no válida (también una versión -SNAPSHOT en prod)
#   11  el deploy/ instalado en el servidor no es el del tag; no cambió nada
#   12  falló la copia previa (solo prod; en el primer despliegue, sin volumen de PostgreSQL todavía, se omite); no cambió nada
#   13  falló otra comprobación previa (firewall, imagen que no se descarga, candado, rollback sin versión anterior, Docker);
#       no cambió nada
#   20  la versión pedida no quedó lista (o no es la que se pidió) y ya se volvió a la que había
#   21  no quedó lista y no hay a qué volver, o la anterior no volvió: el entorno puede estar caído, hace falta una persona
#       (sin a qué volver, image.env se quita para que nadie tome por buena la versión que no arrancó)
#
# `deploy`: valida, toma el candado, compara el hash con deploy.sha256 (11), baja el digest si no está en local (13), aplica y
# comprueba el firewall de salida (13), hace la copia previa en prod (12) y cambia: escribe image.env, `docker compose up -d
# --wait` y comprueba dentro del contenedor que corre ese digest, que la readiness responde y que /actuator/info publica la
# versión pedida. Si algo falla, restaura el image.env de antes, vuelve a levantar y sale con 20 (o 21).
#
# Estado, en /opt/opswatch/<entorno>/ (install.sh lo conserva):
#   image.env      OPSWATCH_IMAGE=<repositorio>@<digest> y OPSWATCH_VERSION=<versión> (esta puede faltar en una instalación a
#                  mano o en una prueba)
#   previous.env   la última versión buena anterior, con el mismo formato. Solo cambia si un despliegue sale bien: volver a
#                  desplegar el digest que ya corre no la toca, y así `rollback` nunca vuelve a la misma versión
#   deploying.env  fichero de trabajo: la versión que estaba bien, guardada antes de cambiar nada (más OPSWATCH_OPERATION=
#                  deploy|rollback). Se quita al terminar. Si al empezar existe, el despliegue anterior se cortó (kill -9,
#                  apagón): la versión buena es esa y no la de image.env, que puede ser la nueva a medias
#
# `rollback` no hace copia ni mira el hash (no hay tag), pero sí el firewall. Comprueba readiness y digest; la versión solo se
# compara si la imagen la publica (la v0.5.0 no trae build.version). Al acabar bien borra previous.env: un segundo `rollback`
# sale con 13 en vez de volver a la versión mala. `status` escribe una línea clave=valor sin candado y sin cambiar nada.
#
# Un corte de la conexión SSH no deja el despliegue a medias: el proceso ignora HUP y PIPE, un mensaje que no se puede escribir
# no lo mata y todo lo demás (Docker, backup.sh, Compose) escribe en un fichero, no en la tubería de SSH. La salida por SSH es
# pública (registros de Actions de un repo público): solo mensajes propios, sin registros de la aplicación ni salida de
# Docker, y el detalle va a /var/log/opswatch/deploy-<entorno>-<fecha>.log (0600; se conservan 20 por entorno). Cada petición
# queda en el journal (logger -t opswatch-deploy).
#
# Un despliegue por entorno a la vez: flock en <copias>/<entorno>/.deploy.lock, espera hasta 15 minutos. restore.sh toma el
# mismo candado antes que el de backup.sh (orden único: despliegue y después copia).
#
# Variables, para las pruebas (sshd y sudo no las dejan pasar): OPSWATCH_PREFIX (por defecto, el directorio padre de bin/),
# OPSWATCH_ETC, OPSWATCH_BACKUPS, OPSWATCH_LOGS (/var/log/opswatch), OPSWATCH_IMAGE_REPO (ghcr.io/ricardoord/opswatch),
# OPSWATCH_DEPLOY_TIMEOUT (180 s), OPSWATCH_LOCK_WAIT (900 s, lo que espera el candado) y OPSWATCH_EXTRA_COMPOSE_FILE y
# OPSWATCH_EXTRA_ENV_FILE (un -f y un --env-file de más, al final).
set -euo pipefail

trap '' HUP PIPE
umask 077
export LC_ALL=C
exec < /dev/null
# Una variable del entorno gana a image.env en Compose: quien lo lance a mano con ella exportada desplegaría otra imagen
unset OPSWATCH_IMAGE OPSWATCH_VERSION

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
export OPSWATCH_PREFIX=${OPSWATCH_PREFIX:-$(dirname "${script_dir}")}
SCRIPT_NAME=deploy
# shellcheck source=deploy/bin/backup-lib.sh
source "${script_dir}/backup-lib.sh"

readonly VERSION_RE='^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(-SNAPSHOT)?$'
readonly DIGEST_RE='^sha256:[0-9a-f]{64}$'
readonly HASH_RE='^[0-9a-f]{64}$'
readonly IMAGE_RE='^[a-z0-9][a-zA-Z0-9._/:-]*@sha256:[0-9a-f]{64}$'

image_repo=${OPSWATCH_IMAGE_REPO:-ghcr.io/ricardoord/opswatch}
wait_timeout=${OPSWATCH_DEPLOY_TIMEOUT:-180}
lock_wait=${OPSWATCH_LOCK_WAIT:-900}
log_dir=${OPSWATCH_LOGS:-/var/log/opswatch}
log_file=""
env_dir=""
image_env=""
previous_env=""
work_env=""
action=""
request_note=""
compose_args=()

# ------------------------------------------------------------------ mensajes

# Lo que se dice por SSH (y al fichero). Un mensaje que no se puede escribir no es un error: la conexión pudo cortarse
say() {
  { printf '%s\n' "$*"; } 2> /dev/null || true
  if [[ -n ${log_file} ]]; then
    printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >&3
  fi
}

# Solo al fichero
detail() {
  if [[ -n ${log_file} ]]; then
    printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >&3
  fi
}

journal() {
  logger -t opswatch-deploy -- "$*" > /dev/null 2>&1 || true
}

# Termina antes de cambiar nada: <código> <mensaje>
abort() {
  local code=$1
  shift
  say "Error: $*"
  [[ -z ${log_file} ]] || say "Detalle en el servidor: ${log_file}"
  exit "${code}"
}

# Ejecuta un comando con su salida en el fichero de detalle, nunca en la tubería de SSH
run() {
  "$@" >&3 2>&3
}

# shellcheck disable=SC2317,SC2329  # Lo llama el trap de EXIT
on_exit() {
  local rc=$?
  trap - EXIT
  journal "entorno=${ENVIRONMENT:-?} petición=${action:-?}${request_note:+ ${request_note}} salida=${rc}"
  exit "${rc}"
}

# ------------------------------------------------------------------ petición

invalid() {
  say "Petición no válida: ${1:-no es una de las que acepta deploy.sh}"
  exit 10
}

parse_request() {
  [[ $# -ge 2 ]] || invalid "faltan argumentos"
  [[ $1 == staging || $1 == prod ]] || invalid "el entorno debe ser staging o prod"
  require_environment "$1"
  action=$2
  case ${action} in
    deploy)
      [[ $# -eq 5 ]] || invalid "deploy pide versión, digest y hash"
      req_version=$3
      req_digest=$4
      req_hash=$5
      [[ ${req_version} =~ ${VERSION_RE} ]] || invalid "la versión no es X.Y.Z"
      [[ ${req_digest} =~ ${DIGEST_RE} ]] || invalid "el digest no es sha256:<64 hex>"
      [[ ${req_hash} =~ ${HASH_RE} ]] || invalid "el hash de deploy/ no es de 64 hex"
      if [[ ${ENVIRONMENT} == prod && ${req_version} == *-SNAPSHOT ]]; then
        invalid "una versión -SNAPSHOT no se despliega en prod"
      fi
      request_note="versión=${req_version} digest=${req_digest:0:19}"
      ;;
    rollback | status)
      [[ $# -eq 2 ]] || invalid "${action} no lleva argumentos"
      ;;
    *) invalid ;;
  esac
  [[ ${image_repo} =~ ^[a-z0-9][a-zA-Z0-9._/:-]*$ ]] || invalid "OPSWATCH_IMAGE_REPO no es un repositorio de imágenes"
  [[ ${wait_timeout} =~ ^[0-9]{1,4}$ ]] || invalid "OPSWATCH_DEPLOY_TIMEOUT no es un número de segundos"
  [[ ${lock_wait} =~ ^[0-9]{1,4}$ ]] || invalid "OPSWATCH_LOCK_WAIT no es un número de segundos"
  env_dir=${BACKUP_PREFIX}/${ENVIRONMENT}
  image_env=${env_dir}/image.env
  previous_env=${env_dir}/previous.env
  work_env=${env_dir}/deploying.env
  set_compose_args
}

# El fichero de detalle de esta ejecución: se conservan los 20 últimos de cada entorno
open_log() {
  local name old
  { install -d -m 0700 "${log_dir}" && name=${log_dir}/deploy-${ENVIRONMENT}-$(date -u +%Y%m%dT%H%M%SZ).log && exec 3>> "${name}"; } 2> /dev/null \
    || { say "Error: no se puede escribir en ${log_dir}"; exit 13; }
  log_file=${name}
  exec 2>&3
  while IFS= read -r old; do
    rm -f -- "${old}"
  done < <(find "${log_dir}" -maxdepth 1 -type f -name "deploy-${ENVIRONMENT}-*.log" | LC_ALL=C sort -r | tail -n +21)
  detail "petición: ${ENVIRONMENT} ${action}${request_note:+ ${request_note}}"
}

# ------------------------------------------------------------------ estado

# env_value <fichero> <clave>: el valor de CLAVE=… (vacío si no está)
env_value() {
  [[ -f $1 ]] || return 0
  sed -n "s/^$2=//p" "$1" | sed -n 1p
}

# load_state <fichero>: S_IMAGE, S_VERSION y S_OPERATION. Falla si no existe o no lleva una imagen por digest
load_state() {
  S_IMAGE=""
  S_VERSION=""
  S_OPERATION=""
  [[ -f $1 ]] || return 1
  S_IMAGE=$(env_value "$1" OPSWATCH_IMAGE)
  S_VERSION=$(env_value "$1" OPSWATCH_VERSION)
  S_OPERATION=$(env_value "$1" OPSWATCH_OPERATION)
  [[ ${S_IMAGE} =~ ${IMAGE_RE} ]] || { S_IMAGE=""; return 1; }
  [[ ${S_VERSION} =~ ${VERSION_RE} ]] || S_VERSION=""
  return 0
}

# write_env <destino> <imagen> <versión o vacío> [operación]: fichero nuevo y mv, nunca a medias
write_env() {
  local to=$1 tmp=$1.new
  {
    printf 'OPSWATCH_IMAGE=%s\n' "$2"
    [[ -z ${3-} ]] || printf 'OPSWATCH_VERSION=%s\n' "$3"
    [[ -z ${4-} ]] || printf 'OPSWATCH_OPERATION=%s\n' "$4"
  } > "${tmp}"
  mv -f "${tmp}" "${to}"
}

# ------------------------------------------------------------------ Docker

# Los mismos ficheros que usa el servidor a mano (docker compose --env-file opswatch.env --env-file image.env); las pruebas
# añaden los suyos al final
set_compose_args() {
  compose_args=(-f "${env_dir}/compose.yml")
  [[ -z ${OPSWATCH_EXTRA_COMPOSE_FILE:-} ]] || compose_args+=(-f "${OPSWATCH_EXTRA_COMPOSE_FILE}")
  compose_args+=(--env-file "${env_dir}/opswatch.env" --env-file "${image_env}")
  [[ -z ${OPSWATCH_EXTRA_ENV_FILE:-} ]] || compose_args+=(--env-file "${OPSWATCH_EXTRA_ENV_FILE}")
}

# Levanta el entorno con lo que diga image.env y espera a que esté sano
compose_up() {
  run timeout $((wait_timeout + 120)) docker compose "${compose_args[@]}" up -d --wait --wait-timeout "${wait_timeout}"
}

# El contenedor de la aplicación, en marcha o no (vacío si no hay)
app_container() {
  docker ps -a --quiet --filter "label=com.docker.compose.project=${COMPOSE_PROJECT}" \
    --filter "label=com.docker.compose.service=app" 2> /dev/null | sed -n 1p || true
}

# El digest con el que arrancó el contenedor (vacío si no hay)
running_digest() {
  local container
  container=$(app_container)
  [[ -n ${container} ]] || return 0
  docker inspect --format '{{.Config.Image}}' "${container}" 2> /dev/null | sed -n 's/.*@\(sha256:[0-9a-f]\{64\}\)$/\1/p' || true
}

# healthy, unhealthy, starting, running (sin healthcheck), detenido o ausente
app_health() {
  local container
  container=$(app_container)
  if [[ -z ${container} ]]; then
    echo ausente
    return 0
  fi
  docker inspect --format '{{if .State.Running}}{{if .State.Health}}{{.State.Health.Status}}{{else}}running{{end}}{{else}}detenido{{end}}' \
    "${container}" 2> /dev/null || echo ausente
}

# El cuerpo de http://127.0.0.1:8081<ruta>, pedido desde dentro del contenedor (el puerto de gestión no sale de él)
app_get() {
  local container
  container=$(app_container)
  [[ -n ${container} ]] || return 1
  timeout 20 docker exec "${container}" wget -q -O - -T 5 "http://127.0.0.1:8081$1"
}

# verify_running <digest> <versión o vacío> <exigir la versión: 1|0> <segundos de espera>
# El contenedor corre ese digest, está sano, la readiness responde y /actuator/info publica la versión (si se pide o si la
# imagen la publica). Deja el motivo en el fichero de detalle
verify_running() {
  local digest=$1 version=$2 strict=$3 deadline info published
  deadline=$((SECONDS + $4))
  while :; do
    if [[ $(running_digest) == "${digest}" && $(app_health) == healthy ]] && app_get /actuator/health/readiness > /dev/null; then
      break
    fi
    if ((SECONDS >= deadline)); then
      detail "no quedó lista: digest en marcha «$(running_digest)», salud «$(app_health)»"
      return 1
    fi
    sleep 2
  done
  info=$(app_get /actuator/info) || {
    detail "/actuator/info no responde"
    return 1
  }
  published=$(jq -r '.build.version // empty' <<< "${info}" 2> /dev/null) || published=""
  if [[ -n ${published} ]]; then
    if [[ -n ${version} && ${published} != "${version}" ]]; then
      detail "la aplicación dice ser la ${published}, no la ${version}"
      return 1
    fi
  elif ((strict)); then
    detail "/actuator/info no publica build.version"
    return 1
  fi
  return 0
}

# Lo último que dijo el contenedor, al fichero de detalle y antes de que se recree
capture_logs() {
  local container
  container=$(app_container)
  [[ -z ${container} ]] || { docker logs --tail 80 "${container}" >&3 2>&3 || true; }
}

# ------------------------------------------------------------------ comprobaciones previas

preflight() {
  local missing=() tool
  for tool in docker jq flock sha256sum timeout; do
    command -v "${tool}" > /dev/null || missing+=("${tool}")
  done
  ((${#missing[@]} == 0)) || abort 13 "faltan programas en el servidor: ${missing[*]}"
  docker info > /dev/null 2>&1 || abort 13 "Docker no responde"
  docker compose version > /dev/null 2>&1 || abort 13 "falta el plugin Docker Compose"
  [[ -f ${env_dir}/compose.yml && -f ${env_dir}/opswatch.env ]] || abort 13 "${env_dir} no tiene compose.yml y opswatch.env (¿se ejecutó install.sh?)"
}

take_deploy_lock() {
  { install -d -m 0700 "${ENV_BACKUPS}" && exec 8> "${ENV_BACKUPS}/.deploy.lock"; } 2> /dev/null || abort 13 "no se puede crear el candado en ${ENV_BACKUPS}"
  if ! flock -w "${lock_wait}" 8; then
    abort 13 "otro despliegue de ${ENVIRONMENT} sigue en curso"
  fi
}

# Baja la imagen si no está ya en el servidor
ensure_image() {
  docker image inspect "$1" > /dev/null 2>&1 && return 0
  detail "bajando $1"
  run timeout 900 docker pull "$1"
}

firewall() {
  run "${BACKUP_PREFIX}/bin/egress-firewall.sh" apply || return 1
  run "${BACKUP_PREFIX}/bin/egress-firewall.sh" check
}

# ------------------------------------------------------------------ cambio de versión

# switch_to <imagen> <versión o vacío> <operación> <exigir versión: 1|0> <buena: imagen> <buena: versión>
# La parte común de deploy y rollback. Devuelve 0 (quedó lista), 20 (no quedó lista y volvió la anterior) o 21 (no hay a qué
# volver, o no volvió). Con 0, quien llama actualiza previous.env y después quita deploying.env: así un corte entre las dos cosas
# deja el fichero de trabajo, y el siguiente despliegue sabe a qué volver
switch_to() {
  local image=$1 version=$2 operation=$3 strict=$4 good_image=$5 good_version=$6 digest outcome=0
  digest=${image##*@}
  rm -f -- "${image_env}.new" "${previous_env}.new" "${work_env}.new"
  # Lo bueno, a salvo antes de cambiar nada: si esto se corta, el siguiente despliegue sabe a qué volver
  if [[ -n ${good_image} ]]; then
    write_env "${work_env}" "${good_image}" "${good_version}" "${operation}" || abort 13 "no se puede escribir el estado en ${env_dir}"
  else
    rm -f -- "${work_env}"
  fi
  write_env "${image_env}" "${image}" "${version}" || abort 13 "no se puede escribir el estado en ${env_dir}"

  say "Levantando ${version:-${digest:0:19}} en ${ENVIRONMENT}"
  if compose_up && verify_running "${digest}" "${version}" "${strict}" 60; then
    return 0
  fi
  capture_logs
  if [[ -z ${good_image} ]]; then
    # Sin a qué volver, image.env se queda con una versión que no funciona: se quita para que el siguiente despliegue no la tome
    # por buena y la guarde como previous.env
    detail "no hay una versión anterior a la que volver: se quita image.env"
    rm -f -- "${image_env}" "${work_env}"
    return 21
  fi
  say "La versión no quedó lista: volviendo a ${good_version:-${good_image##*@}}"
  write_env "${image_env}" "${good_image}" "${good_version}"
  ensure_image "${good_image}" || detail "no se pudo bajar ${good_image}: se intenta con lo que haya en local"
  if compose_up && verify_running "${good_image##*@}" "${good_version}" 0 60; then
    outcome=20
  else
    capture_logs
    outcome=21
  fi
  rm -f -- "${work_env}"
  return "${outcome}"
}

# 0 si el volumen de datos de PostgreSQL del entorno existe, 1 si Docker contestó bien y no existe, 2 si no se pudo saber. Solo el
# 1 permite saltarse la copia previa: con el volumen y PostgreSQL parado, la copia sigue siendo obligatoria
prod_has_database() {
  local volumes volume
  volumes=$(docker volume ls --quiet --filter "name=^${COMPOSE_PROJECT}_postgres-data\$") || return 2
  while IFS= read -r volume; do
    [[ ${volume} != "${COMPOSE_PROJECT}_postgres-data" ]] || return 0
  done <<< "${volumes}"
  return 1
}

do_deploy() {
  local good_image="" good_version="" new_image=${image_repo}@${req_digest} running=0 installed_hash=ninguno work_operation database_state

  # La versión buena. Un fichero de trabajo es un despliegue cortado: la buena es la que guardó, o, si lo cortado era un
  # rollback, la versión a la que iba (previous.env)
  if load_state "${work_env}"; then
    good_image=${S_IMAGE}
    good_version=${S_VERSION}
    work_operation=${S_OPERATION}
    detail "había una operación cortada (${work_operation:-?}): su fichero de trabajo es la versión buena"
    if [[ ${work_operation} == rollback ]] && load_state "${previous_env}"; then
      good_image=${S_IMAGE}
      good_version=${S_VERSION}
    fi
  elif load_state "${image_env}"; then
    good_image=${S_IMAGE}
    good_version=${S_VERSION}
  fi

  [[ ! -f ${BACKUP_PREFIX}/deploy.sha256 ]] || installed_hash=$(< "${BACKUP_PREFIX}/deploy.sha256")
  if [[ ${installed_hash} != "${req_hash}" ]]; then
    say "Error: el deploy/ instalado en el servidor no es el del tag (instalado ${installed_hash:0:12}, pedido ${req_hash:0:12}). No cambió nada: instálalo con install.sh y relanza"
    exit 11
  fi
  ensure_image "${new_image}" || abort 13 "no se pudo descargar la imagen ${req_digest:0:19}"
  firewall || abort 13 "el firewall de salida no está aplicado o no cubre las redes (egress-firewall.sh check)"

  # El mismo digest que ya corre y sano: ni copia ni reinicio. previous.env tampoco cambia
  if [[ ! -f ${work_env} && ${good_image##*@} == "${req_digest}" ]] && verify_running "${req_digest}" "${req_version}" 1 0; then
    say "La versión ${req_version} ya está en marcha en ${ENVIRONMENT}: no se cambió nada"
    return 0
  fi

  if [[ ${ENVIRONMENT} == prod ]]; then
    database_state=0
    prod_has_database || database_state=$?
    if ((database_state == 1)); then
      # El primer despliegue de producción: todavía no hay base de datos que copiar (y por eso backup.sh no puede correr)
      say "Primer despliegue de ${ENVIRONMENT}: todavía no hay base de datos, se omite la copia previa"
    else
      say "Copia previa de ${ENVIRONMENT}"
      run "${BACKUP_PREFIX}/bin/backup.sh" prod predeploy || abort 12 "falló la copia previa: no se cambió nada"
    fi
  fi

  running=0
  switch_to "${new_image}" "${req_version}" deploy 1 "${good_image}" "${good_version}" || running=$?
  case ${running} in
    0)
      if [[ -n ${good_image} && ${good_image##*@} != "${req_digest}" ]]; then
        write_env "${previous_env}" "${good_image}" "${good_version}"
      fi
      rm -f -- "${work_env}"
      say "Desplegada la versión ${req_version} (${req_digest:0:19}) en ${ENVIRONMENT}"
      ;;
    20)
      say "Error: la versión ${req_version} no quedó lista en ${ENVIRONMENT}; se volvió a ${good_version:-${good_image##*@}}"
      say "Detalle en el servidor: ${log_file}"
      exit 20
      ;;
    *)
      say "Error: la versión ${req_version} no quedó lista y no se pudo volver a una que funcione: ${ENVIRONMENT} puede estar caído"
      say "Detalle en el servidor: ${log_file}"
      exit 21
      ;;
  esac
}

do_rollback() {
  local target_image="" target_version="" current_image="" current_version="" outcome=0
  # Lo que corre ahora, a lo que se vuelve si el rollback falla
  if load_state "${image_env}"; then
    current_image=${S_IMAGE}
    current_version=${S_VERSION}
  fi
  # El destino: la última versión buena anterior. Tras un despliegue cortado, esa es la del fichero de trabajo
  if load_state "${work_env}" && [[ ${S_OPERATION} == deploy ]]; then
    target_image=${S_IMAGE}
    target_version=${S_VERSION}
  elif load_state "${previous_env}"; then
    target_image=${S_IMAGE}
    target_version=${S_VERSION}
  fi
  [[ -n ${target_image} ]] || abort 13 "no hay una versión anterior a la que volver en ${ENVIRONMENT}"
  ensure_image "${target_image}" || abort 13 "no se pudo descargar la imagen anterior (${target_image##*@})"
  firewall || abort 13 "el firewall de salida no está aplicado o no cubre las redes (egress-firewall.sh check)"

  switch_to "${target_image}" "${target_version}" rollback 0 "${current_image}" "${current_version}" || outcome=$?
  case ${outcome} in
    0)
      rm -f -- "${work_env}" "${previous_env}"
      say "Vuelta a ${target_version:-${target_image##*@}} en ${ENVIRONMENT}"
      ;;
    20)
      say "Error: la versión anterior no quedó lista en ${ENVIRONMENT}; se volvió a la que había"
      say "Detalle en el servidor: ${log_file}"
      exit 20
      ;;
    *)
      say "Error: ni la versión anterior ni la que había quedaron listas: ${ENVIRONMENT} puede estar caído"
      say "Detalle en el servidor: ${log_file}"
      exit 21
      ;;
  esac
}

do_status() {
  local version="desconocida" previous="ninguna" current digest_now
  docker info > /dev/null 2>&1 || {
    say "Error: Docker no responde"
    exit 13
  }
  if load_state "${image_env}"; then
    version=${S_VERSION:-desconocida}
  fi
  if load_state "${previous_env}"; then
    previous=${S_VERSION:-desconocida}
  fi
  digest_now=$(running_digest)
  current=$(app_health)
  say "entorno=${ENVIRONMENT} version=${version} digest=${digest_now:-ninguno} salud=${current} anterior=${previous}"
}

# ------------------------------------------------------------------ principal

req_version=""
req_digest=""
req_hash=""
ENVIRONMENT=""
trap on_exit EXIT
parse_request "$@"
journal "entorno=${ENVIRONMENT} petición=${action}${request_note:+ ${request_note}} recibida"

if [[ ${action} == status ]]; then
  exec 2> /dev/null
  do_status
  exit 0
fi

open_log
preflight
take_deploy_lock
rm -f -- "${image_env}.new" "${previous_env}.new" "${work_env}.new"
case ${action} in
  deploy) do_deploy ;;
  rollback) do_rollback ;;
esac
exit 0
