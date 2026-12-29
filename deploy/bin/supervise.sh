#!/usr/bin/env bash
# El vigilante de un entorno de OpsWatch en un servidor compartido (OW-063). Como root.
#
#   supervise.sh ensure <staging|prod>   lo que hace cada minuto la unidad opswatch-supervise@<entorno>.timer
#   supervise.sh stop <staging|prod>     deja la marca de «parado a propósito» y para los contenedores del entorno
#   supervise.sh start <staging|prod>    quita la marca y levanta el entorno (como `ensure`)
#
# Los contenedores de OpsWatch llevan `restart: "no"` (deploy/compose.yml): Docker no levanta nada por su cuenta, porque al
# arrancar volvería a poner en marcha lo que tuviera `unless-stopped` antes de que estén las reglas del firewall de salida, y el
# firewall ya no es requisito de Docker (opswatch-egress-firewall.service): si falla, los demás servicios del servidor arrancan
# igual. Quien arranca OpsWatch es este script, que antes comprueba el firewall. También cubre el arranque del servidor y un
# reinicio de Docker. Una caída de la aplicación tarda hasta un minuto en recuperarse.
#
# `ensure`, en orden, y sin hacer nada (ni escribir una línea) mientras todo está bien:
#   1. si el entorno está parado a propósito (/etc/opswatch/<entorno>/stopped), o todavía no hay un despliegue (sin image.env),
#      no hace nada;
#   2. toma el candado de deploy.sh (<copias>/<entorno>/.deploy.lock) SIN esperar: un despliegue o una restauración en curso es
#      lo que se está encargando del entorno, y lo deja para el siguiente minuto;
#   3. comprueba el firewall de salida y, si falta algo, lo aplica. Si sigue mal, PARA los contenedores del entorno, lo dice y
#      sale con 1: sin las reglas, OpsWatch no corre. Es lo único que hace con los contenedores sin el firewall;
#   4. si falta algún contenedor (la aplicación o PostgreSQL), `docker compose up -d --wait` con la versión de image.env.
# Lo caro de cada minuto es lo del paso 3. Con todo en marcha, mira el estado de los contenedores (una consulta a Docker) y
# compara la huella de las reglas de iptables y de las redes de Docker con la de la última comprobación buena
# (/run/opswatch-supervise-<entorno>.fp): si no cambió, sigue siendo buena y no vuelve a recorrer las reglas una por una. Una
# huella nueva (un reinicio del servidor, un vecino que arranca un contenedor) pasa por `egress-firewall.sh check` entero.
#
# `stop` es también la respuesta rápida a una queja por abuso: para solo OpsWatch y deja la marca. Con ella, ni el vigilante ni un
# despliegue (deploy.sh sale con 13) lo levantan, y se mantiene tras un reinicio. `start` la quita. `stop` y `start` esperan hasta
# un minuto al candado de un despliegue en curso; si no llega, `stop` para igualmente (la marca ya impide que se levante).
#
# Con Docker parado (docker.service inactivo: alguien lo paró a propósito) no habla con él, ni aplica el firewall: `ensure` y `start`
# lo dicen y salen con 1; `stop` deja la marca y sale con 0, porque no hay nada que parar. `docker.socket` seguiría escuchando y
# cualquier consulta arrancaría Docker para todo el servidor.
#
# Cada consulta a Docker lleva un tope de tiempo: con el demonio colgado, un `docker ps` sin límite dejaría esto esperando con el
# candado cogido. Nunca reinicia ni para Docker, y nunca toca contenedores, volúmenes ni redes que no sean del proyecto
# opswatch-<entorno>.
#
# Sale con 0 (nada que hacer o hecho) o con 1 (el firewall no quedó bien, Docker no responde o el entorno no quedó listo).
# Variables, las de deploy.sh, para las pruebas: OPSWATCH_PREFIX, OPSWATCH_ETC, OPSWATCH_BACKUPS, OPSWATCH_EXTRA_COMPOSE_FILE y
# OPSWATCH_EXTRA_ENV_FILE; y OPSWATCH_RUN (/run), OPSWATCH_FIREWALL_SCRIPT (el egress-firewall.sh de al lado) y
# OPSWATCH_SUPERVISE_UP_TIMEOUT (segundos que espera a que el entorno quede sano, 150).
set -euo pipefail

umask 077
export LC_ALL=C
exec < /dev/null

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
export OPSWATCH_PREFIX=${OPSWATCH_PREFIX:-$(dirname "${script_dir}")}
SCRIPT_NAME=supervise
# shellcheck source=deploy/bin/backup-lib.sh
source "${script_dir}/backup-lib.sh"

run_dir=${OPSWATCH_RUN:-/run}
firewall_script=${OPSWATCH_FIREWALL_SCRIPT:-${script_dir}/egress-firewall.sh}
up_timeout=${OPSWATCH_SUPERVISE_UP_TIMEOUT:-150}

usage() {
  echo "Uso: $0 <ensure|start|stop> <staging|prod>" >&2
  exit 2
}

[[ $# -eq 2 ]] || usage
action=$1
case ${action} in
  ensure | start | stop) ;;
  *) usage ;;
esac
require_environment "$2" || usage
[[ ${up_timeout} =~ ^[0-9]{1,4}$ ]] || usage

[[ $(id -u) -eq 0 ]] || {
  echo "Error: hace falta root" >&2
  exit 1
}

env_dir=${BACKUP_PREFIX}/${ENVIRONMENT}
image_env=${env_dir}/image.env
marker=${BACKUP_ETC}/${ENVIRONMENT}/stopped
fingerprint_file=${run_dir}/opswatch-supervise-${ENVIRONMENT}.fp
lock_file=${ENV_BACKUPS}/.deploy.lock

# Bajo systemd la salida ya va al journal con el identificador de la unidad (SyslogIdentifier): `logger` la repetiría
say() {
  printf '%s\n' "$*"
  [[ -n ${JOURNAL_STREAM:-} ]] || logger -t opswatch-supervise -- "${ENVIRONMENT}: $*" > /dev/null 2>&1 || true
}

# ¿Está Docker en marcha? Alguien pudo pararlo a propósito (`systemctl stop docker`), para todos los servicios del servidor, y
# `docker.socket` sigue escuchando: la primera consulta a Docker lo arrancaría otra vez. Por eso se pregunta a systemd, antes de
# hablar con Docker. Una parada de Docker no es de OpsWatch: aquí no se arranca
docker_running() {
  systemctl is-active --quiet docker.service
}

# Las consultas a Docker, con un tope (como `dk` en deploy.sh)
dk() {
  timeout 30 docker "$@"
}

# Los ficheros de Compose, los mismos que deploy.sh (las pruebas añaden los suyos al final)
compose_args=(-f "${env_dir}/compose.yml")
[[ -z ${OPSWATCH_EXTRA_COMPOSE_FILE:-} ]] || compose_args+=(-f "${OPSWATCH_EXTRA_COMPOSE_FILE}")
compose_args+=(--env-file "${env_dir}/opswatch.env" --env-file "${image_env}")
[[ -z ${OPSWATCH_EXTRA_ENV_FILE:-} ]] || compose_args+=(--env-file "${OPSWATCH_EXTRA_ENV_FILE}")

# Una variable del entorno gana a image.env en Compose
unset OPSWATCH_IMAGE OPSWATCH_VERSION

# El candado de deploy.sh y restore.sh, en el descriptor 8. <segundos de espera, 0 para no esperar>. Devuelve 1 si no lo consigue
take_lock() {
  install -d -m 0700 "${ENV_BACKUPS}"
  exec 8> "${lock_file}"
  if (($1 == 0)); then
    flock -n 8
  else
    flock -w "$1" 8
  fi
}

# ------------------------------------------------------------------ Docker

# Los contenedores del proyecto, uno por línea: «<servicio> <estado>» (running, exited, created…). Vacío si no hay ninguno.
# Sale con 1 si Docker no responde
project_containers() {
  dk ps -a --filter "label=com.docker.compose.project=${COMPOSE_PROJECT}" \
    --format '{{.Label "com.docker.compose.service"}} {{.State}}'
}

# Para los contenedores del proyecto, la aplicación antes que la base (sus tiempos de parada son los de compose.yml)
stop_project() {
  local service ids
  for service in app postgres; do
    ids=$(dk ps -q --filter "label=com.docker.compose.project=${COMPOSE_PROJECT}" \
      --filter "label=com.docker.compose.service=${service}" --filter status=running) || return 1
    [[ -z ${ids} ]] || {
      # shellcheck disable=SC2086  # Una lista de ids
      timeout 120 docker stop ${ids} > /dev/null || return 1
    }
  done
  # Lo que quede del proyecto (un servicio nuevo, un contenedor reiniciándose)
  ids=$(dk ps -q --filter "label=com.docker.compose.project=${COMPOSE_PROJECT}" --filter status=running) || return 1
  [[ -z ${ids} ]] || {
    # shellcheck disable=SC2086
    timeout 120 docker stop ${ids} > /dev/null || return 1
  }
}

# ------------------------------------------------------------------ firewall

# La huella del estado del que depende `egress-firewall.sh check`: las reglas de iptables y el bridge de las redes de Docker de
# los dos entornos (una sola llamada de cada). Igual huella que la de una comprobación buena, igual resultado
fingerprint() {
  {
    iptables -w 10 -S
    dk network inspect -f '{{.Name}} {{.Id}} {{index .Options "com.docker.network.bridge.name"}}' \
      opswatch-prod-edge opswatch-prod-data opswatch-staging-edge opswatch-staging-data 2> /dev/null || true
  } | sha256sum | cut -d' ' -f1
}

# 0 si el firewall está bien (aplicándolo si hace falta). Con el resultado en FIREWALL_NOTE. La huella se calcula justo antes
# del `check` bueno y otra vez justo después, y solo se guarda si coinciden: si Docker o una persona cambió las reglas entre
# medias, lo comprobado no vale para la huella nueva, y la próxima vuelta lo vuelve a recorrer entero
FIREWALL_NOTE=""
firewall_ok() {
  local before after
  before=$(fingerprint 2> /dev/null) || before=""
  if [[ -n ${before} && -f ${fingerprint_file} && $(< "${fingerprint_file}") == "${before}" ]]; then
    return 0
  fi
  if "${firewall_script}" check > /dev/null 2>&1; then
    FIREWALL_NOTE=""
  else
    FIREWALL_NOTE="aplicado de nuevo"
    "${firewall_script}" apply > /dev/null 2>&1 || true
    # Las reglas de ahora son las que se comprueban: su huella es la de «antes» del `check` bueno
    before=$(fingerprint 2> /dev/null) || before=""
    "${firewall_script}" check > /dev/null 2>&1 || return 1
  fi
  after=$(fingerprint 2> /dev/null) || after=""
  if [[ -n ${before} && ${before} == "${after}" ]]; then
    printf '%s\n' "${after}" > "${fingerprint_file}.new" && mv -f "${fingerprint_file}.new" "${fingerprint_file}"
  fi
  return 0
}

# ------------------------------------------------------------------ acciones

# La parte común de `ensure` y `start`, con el candado ya tomado
bring_up() {
  local containers app_state db_state line
  if [[ -e ${marker} ]]; then
    return 0
  fi
  if ! docker_running; then
    say "Docker está parado (docker.service no está activo): no se arranca desde aquí ni se toca nada de ${COMPOSE_PROJECT}"
    return 1
  fi
  if ! containers=$(project_containers); then
    say "Docker no responde: no se puede comprobar ${COMPOSE_PROJECT}"
    return 1
  fi
  if ! firewall_ok; then
    rm -f -- "${fingerprint_file}"
    say "El firewall de salida no está bien y no se pudo aplicar: se paran los contenedores de ${ENVIRONMENT} (egress-firewall.sh check dice qué falta)"
    stop_project || say "Tampoco se pudieron parar todos los contenedores de ${COMPOSE_PROJECT}: hace falta una persona"
    return 1
  fi
  [[ -z ${FIREWALL_NOTE} ]] || say "Firewall de salida ${FIREWALL_NOTE}"

  app_state=""
  db_state=""
  while IFS= read -r line; do
    case ${line} in
      "app "*) app_state=${line#app } ;;
      "postgres "*) db_state=${line#postgres } ;;
    esac
  done <<< "${containers}"
  if [[ ${app_state} == running && ${db_state} == running ]]; then
    return 0
  fi

  say "Falta algún contenedor de ${ENVIRONMENT} (aplicación: ${app_state:-ausente}, base: ${db_state:-ausente}): se levanta"
  if timeout $((up_timeout + 120)) docker compose "${compose_args[@]}" up -d --wait --wait-timeout "${up_timeout}" > /dev/null 2>&1; then
    say "${COMPOSE_PROJECT} levantado"
  else
    say "${COMPOSE_PROJECT} no quedó listo (docker compose up falló o venció)"
    return 1
  fi
}

do_ensure() {
  [[ ! -e ${marker} ]] || return 0
  # Todavía no hay un despliegue: no hay con qué versión levantar nada
  [[ -f ${image_env} ]] || return 0
  [[ -f ${env_dir}/compose.yml && -f ${env_dir}/opswatch.env ]] || return 0
  # Un despliegue o una restauración en curso se encarga: sin esperar
  take_lock 0 || return 0
  bring_up
}

do_stop() {
  [[ -d $(dirname "${marker}") ]] || install -d -m 0750 "$(dirname "${marker}")"
  : > "${marker}"
  say "Parado a propósito: ${marker} impide que el vigilante o un despliegue lo levanten (supervise.sh start ${ENVIRONMENT} lo quita)"
  if ! docker_running; then
    say "Docker está parado: la marca está puesta y no hay nada que parar (no se arranca desde aquí)"
    return 0
  fi
  take_lock 60 || say "Un despliegue o una restauración de ${ENVIRONMENT} sigue en curso: se para igualmente (la marca ya está puesta)"
  if ! dk info > /dev/null 2>&1; then
    say "Docker no responde: la marca está puesta, pero los contenedores no se han podido parar"
    return 1
  fi
  stop_project || {
    say "No se pudieron parar todos los contenedores de ${COMPOSE_PROJECT}"
    return 1
  }
  say "Contenedores de ${COMPOSE_PROJECT} parados"
}

do_start() {
  rm -f -- "${marker}"
  say "Marca quitada: ${ENVIRONMENT} puede arrancar"
  [[ -f ${image_env} ]] || {
    say "Todavía no hay un despliegue (falta ${image_env}): lo levantará el primer despliegue"
    return 0
  }
  take_lock 60 || {
    say "Un despliegue o una restauración de ${ENVIRONMENT} sigue en curso: el vigilante lo levantará después"
    return 0
  }
  bring_up
}

case ${action} in
  ensure) do_ensure ;;
  stop) do_stop ;;
  start) do_start ;;
esac
