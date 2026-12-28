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
#   12  falló la copia previa (solo prod; se omite si no hay datos que copiar); no cambió nada
#   13  falló otra comprobación previa (firewall, imagen que no se descarga, candado, rollback sin versión anterior, Docker) o el
#       entorno está parado a propósito (supervise.sh stop: /etc/opswatch/<entorno>/stopped); no cambió nada
#   20  la versión pedida no quedó lista (o no es la que se pidió) y ya se volvió a la que había
#   21  no quedó lista y no hay a qué volver, o la anterior no volvió: el entorno puede estar caído, hace falta una persona
#       (sin a qué volver, image.env se quita para que nadie tome por buena la versión que no arrancó)
#
# `deploy`: valida, toma el candado, compara el hash con deploy.sha256 (11), baja el digest si no está en local (13), aplica y
# comprueba el firewall de salida (13), hace la copia previa en prod (12; si PostgreSQL está parado, antes lo levanta: ya no lo hace
# Docker, ver más abajo) y cambia: escribe image.env, `docker compose up -d
# --wait` y comprueba dentro del contenedor que corre ese digest, que la readiness responde y que /actuator/info publica la
# versión pedida. Si algo falla, restaura el image.env de antes, vuelve a levantar y sale con 20 (o 21).
#
# Servidor compartido (OW-063): los contenedores llevan `restart: "no"` y los arranca supervise.sh después de comprobar el firewall;
# este script los arranca con `docker compose up`, que lo hace en el momento y con el firewall comprobado justo antes. Con el
# entorno parado a propósito, `deploy` y `rollback` salen con 13 sin tocar nada. Tras un despliegue bueno borra las imágenes de
# OpsWatch que ya no son la actual ni la anterior de ningún entorno (solo de `OPSWATCH_IMAGE_REPO`, nunca con -f ni con prune: una
# imagen en uso no se borra), y un fallo al borrar no hace fallar el despliegue.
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
compose_args_no_image=()
GOOD_IMAGE=""
GOOD_VERSION=""
GOOD_SOURCE=none
NO_DATA_REASON=""
new_image_ref=""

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
  # Sin image.env: para levantar solo la base antes de que haya una imagen buena (la imagen va entonces por el entorno)
  compose_args_no_image=(-f "${env_dir}/compose.yml")
  [[ -z ${OPSWATCH_EXTRA_COMPOSE_FILE:-} ]] || compose_args_no_image+=(-f "${OPSWATCH_EXTRA_COMPOSE_FILE}")
  compose_args_no_image+=(--env-file "${env_dir}/opswatch.env")
  [[ -z ${OPSWATCH_EXTRA_ENV_FILE:-} ]] || compose_args_no_image+=(--env-file "${OPSWATCH_EXTRA_ENV_FILE}")
}

# ¿Está Docker en marcha? Se pregunta a systemd y no a Docker: con docker.service parado, docker.socket sigue escuchando y
# cualquier orden a Docker lo arrancaría otra vez
docker_is_running() {
  systemctl is-active --quiet docker.service
}

# Las consultas a Docker, con un tope: con el demonio colgado, un `docker ps` sin límite dejaría este proceso con el candado, quizá
# a mitad del cambio. Los que tienen su propio tope (`compose up`, `pull`, `exec`) no pasan por aquí
dk() {
  timeout 30 docker "$@"
}

# Levanta el entorno con lo que diga image.env y espera a que esté sano
compose_up() {
  # Un `supervise.sh stop` que llega a mitad de un despliegue gana: no se levanta nada con la marca puesta
  if is_stopped; then
    detail "el entorno se paró a propósito mientras se desplegaba: no se levanta"
    return 1
  fi
  run timeout $((wait_timeout + 120)) docker compose "${compose_args[@]}" up -d --wait --wait-timeout "${wait_timeout}"
}

# ¿Está el entorno parado a propósito (supervise.sh stop)?
is_stopped() {
  [[ -e ${BACKUP_ETC}/${ENVIRONMENT}/stopped ]]
}

# El entorno está parado a propósito: no cambia nada
refuse_if_stopped() {
  if is_stopped; then
    abort 13 "${ENVIRONMENT} está parado a propósito (supervise.sh stop): supervise.sh start ${ENVIRONMENT} lo reactiva. No cambió nada"
  fi
}

# El contenedor de la aplicación, en marcha o no (vacío si no hay)
app_container() {
  dk ps -a --quiet --filter "label=com.docker.compose.project=${COMPOSE_PROJECT}" \
    --filter "label=com.docker.compose.service=app" 2> /dev/null | sed -n 1p || true
}

# El digest con el que arrancó el contenedor (vacío si no hay)
running_digest() {
  local container
  container=$(app_container)
  [[ -n ${container} ]] || return 0
  dk inspect --format '{{.Config.Image}}' "${container}" 2> /dev/null | sed -n 's/.*@\(sha256:[0-9a-f]\{64\}\)$/\1/p' || true
}

# healthy, unhealthy, starting, running (sin healthcheck), detenido o ausente
app_health() {
  local container
  container=$(app_container)
  if [[ -z ${container} ]]; then
    echo ausente
    return 0
  fi
  dk inspect --format '{{if .State.Running}}{{if .State.Health}}{{.State.Health.Status}}{{else}}running{{end}}{{else}}detenido{{end}}' \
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
  [[ -z ${container} ]] || { dk logs --tail 80 "${container}" >&3 2>&3 || true; }
}

# ------------------------------------------------------------------ comprobaciones previas

preflight() {
  local missing=() tool
  for tool in docker jq flock sha256sum timeout systemctl; do
    command -v "${tool}" > /dev/null || missing+=("${tool}")
  done
  ((${#missing[@]} == 0)) || abort 13 "faltan programas en el servidor: ${missing[*]}"
  # Parado a propósito: `dk info` lo arrancaría por docker.socket, y con él a todos los demás servicios del servidor
  docker_is_running || abort 13 "Docker está parado (docker.service no está activo): no se arranca desde aquí"
  dk info > /dev/null 2>&1 || abort 13 "Docker no responde"
  dk compose version > /dev/null 2>&1 || abort 13 "falta el plugin Docker Compose"
  [[ -f ${env_dir}/compose.yml && -f ${env_dir}/opswatch.env ]] || abort 13 "${env_dir} no tiene compose.yml y opswatch.env (¿se ejecutó install.sh?)"
  refuse_if_stopped
}

take_deploy_lock() {
  { install -d -m 0700 "${ENV_BACKUPS}" && exec 8> "${ENV_BACKUPS}/.deploy.lock"; } 2> /dev/null || abort 13 "no se puede crear el candado en ${ENV_BACKUPS}"
  if ! flock -w "${lock_wait}" 8; then
    abort 13 "otro despliegue o una restauración de ${ENVIRONMENT} sigue en curso"
  fi
  # Un `stop` pudo llegar mientras esperaba el candado
  refuse_if_stopped
}

# Baja la imagen si no está ya en el servidor
ensure_image() {
  dk image inspect "$1" > /dev/null 2>&1 && return 0
  detail "bajando $1"
  run timeout 900 docker pull "$1"
}

firewall() {
  run "${BACKUP_PREFIX}/bin/egress-firewall.sh" apply || return 1
  run "${BACKUP_PREFIX}/bin/egress-firewall.sh" check
}

# La base de producción, en marcha antes de la copia previa. Con `restart: "no"`, tras un reinicio de Docker o del servidor la base no
# sube sola hasta que pasa el vigilante (hasta un minuto), y backup.sh se niega si no la encuentra: se levanta aquí, sola, con la
# imagen pedida (la aplicación no se toca). Sin volumen no hay datos y no hace falta. Un fallo solo se anota: la copia previa dirá
# después, con su motivo, si no hay base
ensure_database_running() {
  local pg volumes
  volumes=$(dk volume ls --quiet --filter "name=^${COMPOSE_PROJECT}_postgres-data\$" 2> /dev/null) || return 0
  [[ $'\n'${volumes}$'\n' == *$'\n'"${COMPOSE_PROJECT}_postgres-data"$'\n'* ]] || return 0
  pg=$(dk ps --quiet --filter "label=com.docker.compose.project=${COMPOSE_PROJECT}" --filter "label=com.docker.compose.service=postgres" \
    --filter status=running 2> /dev/null | sed -n 1p) || return 0
  [[ -z ${pg} ]] || return 0
  detail "PostgreSQL de ${ENVIRONMENT} parado: se levanta antes de la copia previa"
  run env OPSWATCH_IMAGE="${new_image_ref}" timeout $((wait_timeout + 120)) docker compose "${compose_args_no_image[@]}" up -d --wait \
    --wait-timeout "${wait_timeout}" postgres || detail "no se pudo levantar PostgreSQL antes de la copia previa"
}

# Borra las imágenes de OpsWatch que no son la actual ni la anterior de ningún entorno. Solo las del repositorio de la
# aplicación, una a una y sin -f: Docker se niega con una que tenga un contenedor, y las de otros servicios ni se miran. No
# es un `prune`. La lista de las que se quedan sale de los ficheros de los dos entornos: si el otro está desplegando (su
# candado está cogido), su imagen nueva puede estar ya en el servidor sin estar todavía en su image.env, y se borraría. En
# ese caso no se limpia nada y se anota: la próxima vez se limpia. El candado del otro se toma sin esperar, con un descriptor
# aparte (el 8 es el del propio entorno), y solo se retiene lo que dura la limpieza
prune_images() {
  local other=prod other_dir
  [[ ${ENVIRONMENT} == staging ]] || other=staging
  other_dir=${BACKUP_ROOT}/${other}
  if [[ -d ${other_dir} ]]; then
    if ! { exec 7> "${other_dir}/.deploy.lock"; } 2> /dev/null || ! flock -n 7; then
      exec 7>&-
      detail "no se limpian imágenes: ${other} tiene un despliegue o una restauración en curso," \
        "y su imagen nueva podría ser la que se borraría"
      return 0
    fi
  fi
  prune_images_unlocked
  exec 7>&-
  return 0
}

prune_images_unlocked() {
  local environment file keep=" " ref digest
  for environment in staging prod; do
    for file in image.env previous.env deploying.env; do
      ref=$(env_value "${BACKUP_PREFIX}/${environment}/${file}" OPSWATCH_IMAGE)
      [[ ${ref} =~ ${IMAGE_RE} ]] && keep+="${ref##*@} "
    done
  done
  while read -r ref digest; do
    [[ ${ref} == "${image_repo}" && ${digest} =~ ${DIGEST_RE} ]] || continue
    [[ ${keep} != *" ${digest} "* ]] || continue
    if dk image rm "${image_repo}@${digest}" >&3 2>&3; then
      detail "imagen ${digest:0:19} borrada: ya no es la actual ni la anterior de ningún entorno"
    else
      detail "imagen ${digest:0:19}: no se pudo borrar (¿está en uso?)"
    fi
  done < <(dk image ls --digests --no-trunc --format '{{.Repository}} {{.Digest}}' 2> /dev/null || true)
  return 0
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

# ¿Hay datos que copiar antes de cambiar la versión de producción? Devuelve 1 solo si es seguro que no, y deja el motivo en
# NO_DATA_REASON; con cualquier duda (Docker no contesta, PostgreSQL parado o sin contestar, alguna tabla) devuelve 0 y la copia
# sigue siendo obligatoria. No hay datos si:
#   - el volumen de PostgreSQL del entorno no existe (el primer despliegue), o
#   - PostgreSQL está en marcha y contesta que la base `opswatch` no tiene ninguna tabla: el volumen ya existe pero la aplicación
#     cayó antes de migrar (un secreto o el SMTP mal puestos) y backup.sh moriría en el historial de Flyway
has_data_to_copy() {
  local volumes volume found=0 pg count
  NO_DATA_REASON=""
  volumes=$(dk volume ls --quiet --filter "name=^${COMPOSE_PROJECT}_postgres-data\$" 2> /dev/null) || return 0
  while IFS= read -r volume; do
    [[ ${volume} != "${COMPOSE_PROJECT}_postgres-data" ]] || found=1
  done <<< "${volumes}"
  if ((!found)); then
    NO_DATA_REASON="todavía no hay base de datos"
    return 1
  fi
  pg=$(dk ps --quiet --filter "label=com.docker.compose.project=${COMPOSE_PROJECT}" --filter "label=com.docker.compose.service=postgres" \
    --filter status=running 2> /dev/null | sed -n 1p) || return 0
  [[ -n ${pg} ]] || return 0
  count=$(dk exec -i "${pg}" psql -X -q -A -t -U opswatch -d opswatch -c \
    "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_toast%'" \
    2> /dev/null) || return 0
  if [[ ${count} == 0 ]]; then
    NO_DATA_REASON="la base está vacía"
    return 1
  fi
  return 0
}

# La última versión buena según el estado, en GOOD_IMAGE y GOOD_VERSION (vacíos si no hay ninguna). Una sola regla para deploy y
# rollback:
#   - sin fichero de trabajo, la de image.env;
#   - con él, la que guardó: un despliegue cortado deja ahí la versión que estaba bien, y image.env puede ser la nueva a medias;
#   - si lo cortado era un rollback, el fichero de trabajo guarda la versión mala, y el rollback ya había escrito a image.env la
#     buena: es la de image.env si es distinta de la del fichero de trabajo y, si es la misma (el corte llegó antes), la de
#     previous.env. Sin previous.env, GOOD_SOURCE es `rollback-sin-destino`: lo único que queda es la versión mala
# GOOD_SOURCE dice de dónde salió: image, work, previous, rollback-sin-destino o none
resolve_good() {
  local work_image work_version work_operation
  GOOD_IMAGE=""
  GOOD_VERSION=""
  GOOD_SOURCE=none
  if load_state "${work_env}"; then
    work_image=${S_IMAGE}
    work_version=${S_VERSION}
    work_operation=${S_OPERATION}
    GOOD_IMAGE=${work_image}
    GOOD_VERSION=${work_version}
    GOOD_SOURCE=work
    detail "había una operación cortada (${work_operation:-?}): se busca la versión buena a partir de su fichero de trabajo"
    if [[ ${work_operation} == rollback ]]; then
      if load_state "${image_env}" && [[ ${S_IMAGE} != "${work_image}" ]]; then
        GOOD_IMAGE=${S_IMAGE}
        GOOD_VERSION=${S_VERSION}
        GOOD_SOURCE=image
      elif load_state "${previous_env}"; then
        GOOD_IMAGE=${S_IMAGE}
        GOOD_VERSION=${S_VERSION}
        GOOD_SOURCE=previous
      else
        GOOD_SOURCE=rollback-sin-destino
      fi
    fi
  elif load_state "${image_env}"; then
    GOOD_IMAGE=${S_IMAGE}
    GOOD_VERSION=${S_VERSION}
    GOOD_SOURCE=image
  fi
  return 0
}

do_deploy() {
  local good_image="" good_version="" new_image=${image_repo}@${req_digest} running=0 installed_hash=ninguno

  # La versión buena (ver resolve_good)
  resolve_good
  good_image=${GOOD_IMAGE}
  good_version=${GOOD_VERSION}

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
    new_image_ref=${new_image}
    ensure_database_running
    if has_data_to_copy; then
      say "Copia previa de ${ENVIRONMENT}"
      run "${BACKUP_PREFIX}/bin/backup.sh" prod predeploy || abort 12 "falló la copia previa: no se cambió nada"
    else
      # Sin datos, backup.sh no puede correr (no hay historial de Flyway) y el primer despliegue no saldría nunca
      say "${NO_DATA_REASON^} en ${ENVIRONMENT}: no hay datos que copiar, se omite la copia previa"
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
      prune_images || true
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
  # El destino: la última versión buena anterior. Con un fichero de trabajo (una operación cortada), la que dice resolve_good;
  # si no, previous.env
  if [[ -f ${work_env} ]]; then
    resolve_good
    if [[ ${GOOD_SOURCE} != none && ${GOOD_SOURCE} != rollback-sin-destino ]]; then
      target_image=${GOOD_IMAGE}
      target_version=${GOOD_VERSION}
    fi
  fi
  if [[ -z ${target_image} && ${GOOD_SOURCE} != rollback-sin-destino ]] && load_state "${previous_env}"; then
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
  docker_is_running || {
    say "Error: Docker está parado"
    exit 13
  }
  dk info > /dev/null 2>&1 || {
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
