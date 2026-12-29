#!/usr/bin/env bash
# Restaura una copia de seguridad en la base de un entorno (OW-058).
#
#   restore.sh <staging|prod> <latest|nombre> [--key <fichero de la clave de age>] [--yes]
#
# `latest` es la copia completa más reciente (diaria o de predeploy) del remoto; `nombre` es <AAAAMMDDTHHMMSSZ>, o
# <clase>/<AAAAMMDDTHHMMSSZ> con la clase daily, weekly o predeploy. La clave de age es la del servidor
# (/etc/opswatch/backup.agekey) o, con --key, otra: la de Ricardo en una máquina nueva.
#
# El orden está pensado para que la base actual siga intacta hasta el último momento:
#   1. descarga la copia y comprueba el SHA-256 del manifiesto;
#   2. restaura en una base NUEVA (opswatch_restaurada_<fecha>) con pg_restore --exit-on-error, sin detener nada;
#   3. compara el historial de Flyway y los recuentos de filas con el manifiesto;
#   4. solo entonces detiene la aplicación, renombra la base actual a opswatch_antes_<fecha>, pone la restaurada en su lugar y
#      arranca la aplicación (los dos renombrados, en una sola transacción).
# Nunca borra la base anterior: al final imprime cómo hacerlo. Vale también en otra máquina con una base vacía: hace falta el
# PostgreSQL del entorno en marcha (docker compose up -d postgres), con o sin aplicación.
#
# Pide confirmación escrita; --yes la omite (las pruebas). Comparte el candado de backup.sh (espera si hay una copia en curso) y
# el del despliegue (deploy.sh), que toma antes: un despliegue no arranca la aplicación mientras se renombra la base. Orden único
# en todos los scripts: el despliegue y después la copia.
set -euo pipefail

SCRIPT_NAME=restore
# shellcheck source=deploy/bin/backup-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-lib.sh"

usage() {
  echo "Uso: $0 <staging|prod> <latest|nombre> [--key <fichero>] [--yes]" >&2
  exit 2
}

[[ $# -ge 2 ]] || usage
env_arg=$1
wanted=$2
shift 2
key=""
assume_yes=0
while (($# > 0)); do
  case $1 in
    --yes) assume_yes=1 ;;
    --key)
      [[ $# -ge 2 ]] || usage
      key=$2
      shift
      ;;
    *) usage ;;
  esac
  shift
done
[[ ${env_arg} == staging || ${env_arg} == prod ]] || usage
if [[ ${wanted} != latest && ! ${wanted} =~ ^((daily|weekly|predeploy)/)?${STEM_RE}$ ]]; then
  usage
fi

workdir=""
new_db=""
new_db_created=0
swapped=0
app=""
app_stopped=0
app_started=0

# Si algo falla antes del cambio, la base nueva a medias se borra (es nuestra) y la aplicación vuelve a arrancar
cleanup() {
  [[ -z ${workdir} ]] || rm -rf -- "${workdir}"
  if ((new_db_created && !swapped)); then
    pg_psql "${pg}" postgres -c "DROP DATABASE IF EXISTS \"${new_db}\"" > /dev/null 2>&1 || warn "no se pudo borrar ${new_db}: bórrala a mano"
  fi
  if ((app_stopped && !app_started)); then
    warn "volviendo a arrancar la aplicación"
    docker start "${app}" > /dev/null 2>&1 || warn "no se pudo arrancar ${app}: arráncala a mano"
  fi
}

load_config ""
require_environment "${env_arg}"
require_tools docker age age-keygen rclone jq flock sha256sum
require_docker_running
key=${key:-${AGE_KEY_DEFAULT}}
require_server_key "${key}"
# El del despliegue, en el descriptor 8 (el de la copia es el 9): si hay un despliegue en curso, espera hasta 15 minutos
install -d -m 0700 "${ENV_BACKUPS}"
exec 8> "${ENV_BACKUPS}/.deploy.lock"
flock -w 900 8 || die "un despliegue de ${ENVIRONMENT} sigue en curso"
take_lock backup 900

pg=$(compose_container "${ENVIRONMENT}" postgres)
[[ -n ${pg} ]] || die "no hay un contenedor de PostgreSQL en marcha para ${COMPOSE_PROJECT}"

# Qué copia
kind=""
stem=""
if [[ ${wanted} == latest ]]; then
  latest_remote_copy daily predeploy
  [[ -n ${LATEST_COPY} ]] || die "no hay ninguna copia completa de ${ENVIRONMENT} en el remoto"
  kind=${LATEST_COPY%%/*}
  stem=${LATEST_COPY#*/}
elif [[ ${wanted} == */* ]]; then
  kind=${wanted%%/*}
  stem=${wanted#*/}
else
  stem=${wanted}
  for candidate in daily predeploy weekly; do
    names=$(list_names "${REMOTE_ENV}/${candidate}") || die "no se pudo listar ${REMOTE_ENV}/${candidate}"
    complete=$(complete_stems <<< "${names}")
    # Sin grep -q en una tubería: con pipefail, un grep que cierra antes de tiempo hace morir al productor y daría un falso «no existe»
    if [[ $'\n'${complete}$'\n' == *$'\n'"${stem}"$'\n'* ]]; then
      kind=${candidate}
      break
    fi
  done
  [[ -n ${kind} ]] || die "no hay una copia completa llamada ${stem} en el remoto"
fi
workdir=$(mktemp -d "${ENV_BACKUPS}/.restore.XXXXXX")
log "Descargando ${kind}/${stem}"
download_copy "${kind}" "${stem}" "${workdir}"
open_manifest "${key}" "${workdir}/${stem}.json.age"
verify_dump_sum "${workdir}/${stem}.dump.age"

total_rows=$(jq '[.tables[]] | add // 0' <<< "${MANIFEST}")
cat << EOF

Copia ${kind}/${stem}
  entorno de origen   $(jq -r '.environment' <<< "${MANIFEST}")
  hecha               $(jq -r '.created_at' <<< "${MANIFEST}")
  Flyway              $(jq -r '.flyway_version' <<< "${MANIFEST}")
  imagen              $(jq -r '.app_digest' <<< "${MANIFEST}")
  contenido           $(jq -r '.tables | length' <<< "${MANIFEST}") tablas, ${total_rows} filas

Se restaurará en una base nueva y, si coincide con el manifiesto, sustituirá a la actual de ${ENVIRONMENT}: la aplicación
se detiene unos segundos y la base actual queda guardada como opswatch_antes_<fecha>.
EOF
if ((!assume_yes)); then
  read -r -p "Escribe «restaurar ${ENVIRONMENT}» para continuar: " answer || answer=""
  [[ ${answer} == "restaurar ${ENVIRONMENT}" ]] || die "cancelado: no se escribió la confirmación"
fi

stamp=$(date -u +%Y%m%d_%H%M%S)
new_db=opswatch_restaurada_${stamp}
old_db=opswatch_antes_${stamp}
pg_psql "${pg}" postgres -c "CREATE DATABASE \"${new_db}\"" || die "no se pudo crear la base ${new_db}"
new_db_created=1

log "Restaurando en ${new_db}"
age -d -i "${key}" "${workdir}/${stem}.dump.age" \
  | docker exec -i "${pg}" pg_restore --format=custom --exit-on-error -U opswatch -d "${new_db}" || die "pg_restore falló: la base actual no se tocó"
verify_restored_db "${pg}" "${new_db}"
log "La base restaurada coincide con el manifiesto: historial de Flyway y recuentos exactos"

app=$(compose_container "${ENVIRONMENT}" app)
if [[ -n ${app} ]]; then
  log "Deteniendo la aplicación"
  docker stop "${app}" > /dev/null || die "no se pudo detener la aplicación"
  app_stopped=1
fi
# Sin la aplicación nadie más usa estas bases; si queda alguna conexión suelta, se corta
pg_psql "${pg}" postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('opswatch', '${new_db}') AND pid <> pg_backend_pid()" > /dev/null \
  || die "no se pudieron cerrar las conexiones a la base"
pg_psql "${pg}" postgres -c "ALTER DATABASE opswatch RENAME TO \"${old_db}\"; ALTER DATABASE \"${new_db}\" RENAME TO opswatch;" \
  || die "no se pudo cambiar la base: la actual sigue en su sitio"
swapped=1
log "La base restaurada es ahora opswatch; la anterior es ${old_db}"

if [[ -n ${app} ]]; then
  log "Arrancando la aplicación"
  docker start "${app}" > /dev/null || die "no se pudo arrancar la aplicación (la base ya está cambiada)"
  app_started=1
  deadline=$((SECONDS + 240))
  until [[ $(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${app}") =~ ^(healthy|running)$ ]]; do
    ((SECONDS < deadline)) || die "la aplicación no quedó lista en 240 s: mira sus registros. La base anterior sigue guardada como ${old_db}"
    sleep 2
  done
  log "La aplicación está lista"
fi

pg_name=$(docker inspect --format '{{.Name}}' "${pg}")
cat << EOF

Restauración terminada. La base anterior sigue en el servidor como ${old_db} y no se borra sola.
Cuando ya no la necesites:
  docker exec ${pg_name#/} psql -U opswatch -d postgres -c 'DROP DATABASE "${old_db}"'
Para deshacer el cambio (con la aplicación detenida): renombra opswatch a otro nombre y ${old_db} a opswatch.
EOF
