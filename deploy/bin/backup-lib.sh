#!/usr/bin/env bash
# Funciones comunes de backup.sh, restore.sh, restore-check.sh y disk-check.sh (OW-058). Se carga con `source`, nunca se
# ejecuta. Quien la carga define SCRIPT_NAME antes y, si avisa a un vigilante externo, llama a job_begin.
#
# Variables, las mismas que usa install.sh: OPSWATCH_PREFIX (/opt/opswatch), OPSWATCH_ETC (/etc/opswatch) y
# OPSWATCH_BACKUPS (/var/backups/opswatch). OPSWATCH_TOOLS_DIR (<prefijo>/tools, es decir /opt/opswatch/tools) es donde install-tools.sh dejó age y rclone: va el
# primero en el PATH de los scripts, y nunca se instalan en /usr/local/bin, que es de otros servicios del servidor.
#
# La configuración es /etc/opswatch/backup.env (deploy/env/backup.env.example): se carga como un script de shell, 0400 y de
# root. Los avisos son los de Healthchecks.io: <url>/start al empezar, <url> al acabar bien y <url>/fail con el motivo si
# falla. Un aviso que no sale no hace fallar un trabajo que fue bien, pero queda en el registro.

# shellcheck disable=SC2034  # Variables que usan los scripts que cargan esta librería
BACKUP_ETC=${OPSWATCH_ETC:-/etc/opswatch}
BACKUP_ROOT=${OPSWATCH_BACKUPS:-/var/backups/opswatch}
BACKUP_PREFIX=${OPSWATCH_PREFIX:-/opt/opswatch}
BACKUP_TOOLS_DIR=${OPSWATCH_TOOLS_DIR:-${BACKUP_PREFIX}/tools}
export PATH="${BACKUP_TOOLS_DIR}:${PATH}"
# Los remotos de rclone salen de variables RCLONE_CONFIG_<REMOTO>_* (backup.env): sin fichero de configuración, y sin el aviso
# de que no existe
export RCLONE_CONFIG=${RCLONE_CONFIG:-/dev/null}

# Un fallo en una tubería o en una función sigue siendo un fallo, y el ERR de un script llega aquí
set -E
umask 077

: "${SCRIPT_NAME:=opswatch}"
FAIL_REASON=""
ERR_AT=""
PING_URL=""
PING_STATE=idle
# Retención: cuántas copias de cada clase se conservan
KEEP_DAILY=7
KEEP_WEEKLY=4
KEEP_PREDEPLOY=5
# Un nombre de copia es la hora UTC en que empezó: <AAAAMMDDTHHMMSSZ>.dump.age y <AAAAMMDDTHHMMSSZ>.json.age
readonly STEM_RE='[0-9]{8}T[0-9]{6}Z'

log() {
  printf '%s [%s] %s\n' "$(date -u +%FT%TZ)" "${SCRIPT_NAME}" "$*"
}

warn() {
  printf '%s [%s] %s\n' "$(date -u +%FT%TZ)" "${SCRIPT_NAME}" "$*" >&2
}

# Termina con error. El mensaje es también el motivo del aviso /fail: nunca lleva secretos ni lo que dice rclone
die() {
  FAIL_REASON="${SCRIPT_NAME}: $*"
  warn "Error: $*"
  exit 1
}

# ------------------------------------------------------------------ avisos

ping_send() {
  local suffix=$1 body=${2-} err
  [[ -n ${PING_URL} ]] || return 0
  local args=(--config - --silent --show-error --fail --max-time 20 --retry 2 --retry-delay 2 --retry-connrefused)
  if [[ -n ${body} ]]; then
    # Sin caracteres de control y corto: Healthchecks.io guarda los primeros kilobytes
    body=$(printf '%s' "${body:0:2000}" | tr -d '\000-\010\013-\037')
    body=${body:0:500}
    args+=(--data-raw "${body}")
  fi
  # La URL entra por la entrada estándar: ni en `ps` ni en el registro
  if err=$(printf 'url = "%s"\n' "${PING_URL}${suffix}" | curl "${args[@]}" 2>&1 > /dev/null); then
    return 0
  fi
  err=${err//"${PING_URL}"/<url>}
  warn "no se pudo enviar el aviso${suffix:+ (${suffix#/})}: ${err}"
  return 0
}

ping_start() {
  if [[ -z ${PING_URL} ]]; then
    log "Sin URL de aviso configurada para este trabajo: no se avisa a ningún vigilante"
    return 0
  fi
  PING_STATE=started
  ping_send /start
}

ping_ok() {
  PING_STATE=finished
  ping_send ""
}

ping_fail() {
  [[ ${PING_STATE} != finished ]] || return 0
  PING_STATE=finished
  ping_send /fail "$1"
}

# Prepara el aviso del trabajo y la salida: <nombre de la variable con la URL>. Con un fallo, el trap avisa a /fail con
# FAIL_REASON, y si no hay motivo, con la línea del fallo (sin el texto del comando)
job_begin() {
  local var=${1-}
  PING_URL=""
  [[ -z ${var} ]] || PING_URL=${!var:-}
  if [[ -n ${PING_URL} && ! ${PING_URL} =~ ^https?://[^[:space:]\"\\]+$ ]]; then
    PING_URL=""
    warn "${var} no es una URL http(s) válida: no se avisará"
  fi
  PING_URL=${PING_URL%/}
  trap 'ERR_AT="${BASH_SOURCE[0]##*/}:${LINENO}"' ERR
  trap on_exit EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
}

# El aviso de fallo es lo que importa: sale aunque el `cleanup` del script falle (una variable sin definir, un fichero que ya
# no está). Por eso el `cleanup` corre en un subshell, sin `set -eu`, y su fallo solo se anota
on_exit() {
  local rc=$?
  trap - EXIT
  set +eu
  if declare -F cleanup > /dev/null; then
    (
      set +eu
      cleanup
    ) || warn "la limpieza final terminó con error (código $?)"
  fi
  if ((rc != 0)); then
    ping_fail "${FAIL_REASON:-${SCRIPT_NAME}: error inesperado (código ${rc}, ${ERR_AT:-sin línea})}"
  fi
  exit "${rc}"
}

# ------------------------------------------------------------------ sesión de snapshot de PostgreSQL

# backup.sh necesita una sesión de psql que siga abierta mientras dura el volcado, para que el snapshot exportado no caduque.
# Es un coproc: bash BORRA SNAP y SNAP_PID en cuanto el proceso termina, y con `set -u` leerlos después mata el script. Por eso
# se copian el pid y los dos descriptores a snap_pid, snap_r y snap_w justo después de crearlo y no se vuelve a leer SNAP*.
# Escribir en una sesión muerta da SIGPIPE: se hace en un subshell que lo ignora, y es un error normal (return 1).
snap_pid=""
snap_r=""
snap_w=""
SNAP_OUT=""

# snapshot_open <comando…>: el comando es la sesión (docker exec -i … psql). Devuelve 1 si no se pudo abrir
snapshot_open() {
  snap_pid=""
  snap_r=""
  snap_w=""
  coproc SNAP { "$@"; }
  snap_pid=${SNAP_PID:-}
  local out=${SNAP[0]:-} in=${SNAP[1]:-}
  [[ -n ${out} && -n ${in} ]] || return 1
  { exec {snap_w}>&"${in}" {snap_r}<&"${out}"; } 2> /dev/null || { snapshot_release; return 1; }
}

# snapshot_query <SQL>: la respuesta, sin el centinela, en SNAP_OUT. Devuelve 1 si la sesión se cortó o no respondió
# (SNAP_TIMEOUT segundos, 600 por defecto)
snapshot_query() {
  local line
  SNAP_OUT=""
  [[ -n ${snap_w} && -n ${snap_r} ]] || return 1
  (
    trap '' PIPE
    printf '%s\nSELECT %s;\n' "$1" "'__fin__'" >&"${snap_w}"
  ) 2> /dev/null || return 1
  while IFS= read -r -t "${SNAP_TIMEOUT:-600}" line <&"${snap_r}"; do
    [[ ${line} != __fin__ ]] || return 0
    SNAP_OUT+=${line}$'\n'
  done
  return 1
}

# Cierra la sesión: COMMIT y \q, y espera a que termine. Devuelve 1 si ya estaba cerrada (nadie leía su entrada)
snapshot_close() {
  local alive=1
  if [[ -n ${snap_w} ]]; then
    (
      trap '' PIPE
      printf 'COMMIT;\n\\q\n' >&"${snap_w}"
    ) 2> /dev/null || alive=0
  else
    alive=0
  fi
  [[ -z ${snap_pid} ]] || wait "${snap_pid}" 2> /dev/null || true
  snapshot_release
  ((alive == 1))
}

# Suelta los descriptores y, si hace falta, mata la sesión (la limpieza de un fallo)
snapshot_abort() {
  [[ -z ${snap_pid} ]] || kill "${snap_pid}" 2> /dev/null || true
  snapshot_release
}

snapshot_release() {
  if [[ -n ${snap_w} ]]; then
    exec {snap_w}>&-
  fi
  if [[ -n ${snap_r} ]]; then
    exec {snap_r}<&-
  fi
  snap_pid=""
  snap_r=""
  snap_w=""
  return 0
}

# ------------------------------------------------------------------ configuración

# Carga backup.env, prepara el aviso del trabajo (<variable con su URL>) y comprueba lo imprescindible. Con --sin-age no pide
# los destinatarios ni el remoto (disk-check). El aviso se prepara antes de validar: una configuración incompleta avisa a /fail
load_config() {
  local url_var=$1 needs_age=1
  [[ ${2-} != --sin-age ]] || needs_age=0
  local file=${BACKUP_ETC}/backup.env
  if [[ ! -f ${file} ]]; then
    if ((needs_age)); then
      die "falta ${file} (hay un ejemplo en deploy/env/backup.env.example)"
    fi
    warn "no hay ${file}: se sigue con los valores por defecto y sin avisos"
    job_begin ""
    return 0
  fi
  local mode owner
  mode=$(stat -c %a "${file}")
  owner=$(stat -c %u "${file}")
  if ((8#${mode} & 8#077)) || [[ ${owner} != 0 ]]; then
    die "${file} debe ser de root y 0400 (es ${mode}, dueño ${owner}): lleva las credenciales del almacenamiento"
  fi
  # Variables de shell exportadas: las RCLONE_CONFIG_* las lee rclone
  set -a
  # shellcheck disable=SC1090  # Lo escribe una persona en el servidor
  source "${file}"
  set +a
  job_begin "${url_var}"
  ((needs_age)) || return 0

  [[ -n ${BACKUP_REMOTE:-} && ${BACKUP_REMOTE} == *:* ]] || die "BACKUP_REMOTE no está definido o no tiene la forma <remoto>:<bucket> en ${file}"
  BACKUP_REMOTE=${BACKUP_REMOTE%/}

  local recipient seen=" " pq=0
  AGE_ARGS=()
  AGE_RECIPIENT_COUNT=0
  for recipient in ${BACKUP_AGE_RECIPIENTS:-}; do
    # age 1.4 genera por defecto claves híbridas poscuánticas (age1pq1…, unos 1 900 caracteres) y `age-keygen -pq=false` las
    # clásicas. age no deja mezclar las dos familias en un fichero. Se usan las clásicas: el `age` antiguo de muchas
    # distribuciones no abre las poscuánticas, y en una restauración de emergencia hay que poder instalarlo con apt
    [[ ${recipient} =~ ^age1([0-9a-z]{58}|pq1[0-9a-z]{1000,})$ ]] || die "BACKUP_AGE_RECIPIENTS contiene algo que no es una clave pública de age"
    [[ ${seen} != *" ${recipient} "* ]] || continue
    seen+="${recipient} "
    [[ ${recipient} == age1pq1* ]] && pq=$((pq + 1))
    AGE_ARGS+=(-r "${recipient}")
    AGE_RECIPIENT_COUNT=$((AGE_RECIPIENT_COUNT + 1))
  done
  ((AGE_RECIPIENT_COUNT >= 2)) || die "BACKUP_AGE_RECIPIENTS necesita al menos dos claves distintas (la del servidor y la de Ricardo): hay ${AGE_RECIPIENT_COUNT}"
  ((pq == 0 || pq == AGE_RECIPIENT_COUNT)) || die "BACKUP_AGE_RECIPIENTS mezcla claves poscuánticas (age1pq1…) y clásicas: age no lo admite. Genera las dos con age-keygen -pq=false"
}

# Los programas que hacen falta, todos a la vez
require_tools() {
  local missing=() tool
  for tool in "$@"; do
    command -v "${tool}" > /dev/null || missing+=("${tool}")
  done
  if ((${#missing[@]} > 0)); then
    die "faltan programas: ${missing[*]} (age y rclone, con install-tools.sh; jq y curl, con el gestor de paquetes)"
  fi
}

# Docker en marcha, sin arrancarlo. Con Docker parado a propósito (`systemctl stop docker`), `docker.socket` sigue escuchando
# y la primera orden a Docker lo arrancaría otra vez, y con él a todos los demás servicios del servidor: la copia diaria lo
# haría sola a las 03:15. Va antes de la primera orden a Docker de cada script
require_docker_running() {
  systemctl is-active --quiet docker.service \
    || die "Docker está parado (docker.service no está activo): no se arranca desde aquí, es de todos los servicios del servidor"
}

# El entorno (staging o prod) y su proyecto de Compose
require_environment() {
  [[ ${1-} == staging || ${1-} == prod ]] || return 1
  ENVIRONMENT=$1
  COMPOSE_PROJECT=opswatch-${ENVIRONMENT}
  ENV_BACKUPS=${BACKUP_ROOT}/${ENVIRONMENT}
  REMOTE_ENV=${BACKUP_REMOTE:-}/${ENVIRONMENT}
}

# El fichero de la clave privada de age del servidor, que debe corresponder a uno de los destinatarios
AGE_KEY_DEFAULT=${BACKUP_ETC}/backup.agekey

require_server_key() {
  local key=$1 public
  [[ -r ${key} ]] || die "no se puede leer la clave de age ${key}"
  public=$(age-keygen -y "${key}" 2> /dev/null) || die "${key} no es una clave privada de age"
  [[ -n ${public} ]] || die "${key} no es una clave privada de age"
  KEY_PUBLIC=${public}
}

# Una copia que el servidor no pudiera abrir no serviría: la clave de ${key} tiene que estar entre los destinatarios
require_key_in_recipients() {
  require_server_key "$1"
  [[ " ${BACKUP_AGE_RECIPIENTS} " == *" ${KEY_PUBLIC} "* ]] \
    || die "la clave de $1 no está entre los destinatarios de BACKUP_AGE_RECIPIENTS: el servidor no podría abrir sus copias"
}

# Un solo trabajo a la vez por entorno: <nombre> <segundos de espera>
take_lock() {
  local name=$1 wait=$2
  install -d -m 0700 "${ENV_BACKUPS}"
  exec 9> "${ENV_BACKUPS}/.${name}.lock"
  flock -w "${wait}" 9 || die "otro trabajo de ${name} de ${ENVIRONMENT} sigue en curso"
}

# ------------------------------------------------------------------ Docker

# El contenedor en marcha de un servicio de un entorno (vacío si no hay)
compose_container() {
  docker ps --quiet --filter "label=com.docker.compose.project=opswatch-$1" \
    --filter "label=com.docker.compose.service=$2" --filter status=running | sed -n 1p
}

# psql contra una base del PostgreSQL de un contenedor, por el socket (confianza local, como el healthcheck de Compose)
pg_psql() {
  local container=$1 db=$2
  shift 2
  docker exec -i "${container}" psql -X -q -A -t -v ON_ERROR_STOP=1 -U opswatch -d "${db}" "$@"
}

# Recuento exacto de filas por tabla, como un objeto JSON de una línea. Se ejecuta tanto en la base copiada (dentro de la
# sesión del snapshot) como en la restaurada: salen de la misma consulta, y las dos deben coincidir
read -r -d '' COUNTS_SQL << 'SQL' || true
SELECT coalesce(jsonb_object_agg(t.name, t.n), '{}'::jsonb)::text
FROM (
  SELECT format('%I.%I', n.nspname, c.relname) AS name,
         (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint AS n
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
    AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\_toast%'
) t
SQL

read -r -d '' FLYWAY_SQL << 'SQL' || true
SELECT version FROM flyway_schema_history WHERE success ORDER BY installed_rank DESC LIMIT 1
SQL

# ------------------------------------------------------------------ copias: nombres, listas y retención

# De una lista de nombres (por la entrada estándar), los nombres de copia completos —el volcado y su manifiesto—, del más
# nuevo al más viejo. Sin manifiesto una copia no está completa y nadie la usa
complete_stems() {
  local -A dump=() manifest=()
  local name stem
  while IFS= read -r name; do
    if [[ ${name} =~ ^(${STEM_RE})\.dump\.age$ ]]; then
      dump[${BASH_REMATCH[1]}]=1
    elif [[ ${name} =~ ^(${STEM_RE})\.json\.age$ ]]; then
      manifest[${BASH_REMATCH[1]}]=1
    fi
  done
  for stem in "${!dump[@]}"; do
    [[ -z ${manifest[${stem}]:-} ]] || echo "${stem}"
  done | LC_ALL=C sort -r
}

# Un directorio de copias, local (una ruta absoluta) o del remoto: los nombres de lo que hay, uno por línea
list_names() {
  local dir=$1 rc=0 out errors
  if [[ ${dir} == /* ]]; then
    [[ -d ${dir} ]] || return 0
    find "${dir}" -maxdepth 1 -type f -printf '%f\n'
    return 0
  fi
  errors=$(mktemp)
  out=$(rclone lsf --files-only "${dir}" 2> "${errors}") || rc=$?
  # 3 es «directorio no encontrado»: un remoto sin copias todavía, y no es un error
  ((rc == 0 || rc == 3)) || cat "${errors}" >&2
  rm -f "${errors}"
  ((rc == 0 || rc == 3)) || return 1
  [[ -z ${out} ]] || printf '%s\n' "${out}"
}

delete_name() {
  local dir=$1 name=$2
  if [[ ${dir} == /* ]]; then
    rm -f -- "${dir:?}/${name}"
  else
    rclone deletefile "${dir}/${name}"
  fi
}

# Conserva las <n> copias completas más nuevas de <directorio> y borra el resto de los ficheros con nombre de copia, nunca
# la de <protegida> ni nada que no case con el patrón. Solo se llama con una subida ya comprobada
apply_retention() {
  local dir=$1 keep=$2 protected=$3 names newest="" stem name ext
  local -a kept=()
  names=$(list_names "${dir}") || die "no se pudo listar ${dir} para aplicar la retención"
  mapfile -t kept < <(complete_stems <<< "${names}" | sed -n "1,${keep}p")
  kept+=("${protected}")
  # Los ficheros sueltos más nuevos que la copia más nueva conservada no se tocan: pueden ser de una ejecución en curso
  newest=$(printf '%s\n' "${kept[@]}" | LC_ALL=C sort -r | sed -n 1p)
  # El manifiesto primero: una copia a medio borrar se queda sin manifiesto, que es lo mismo que no existir
  for ext in json dump; do
    while IFS= read -r name; do
      [[ ${name} =~ ^(${STEM_RE})\.${ext}\.age$ ]] || continue
      stem=${BASH_REMATCH[1]}
      [[ ${stem} < ${newest} ]] || continue
      [[ " ${kept[*]} " != *" ${stem} "* ]] || continue
      delete_name "${dir}" "${name}" || die "no se pudo borrar ${name} de ${dir}"
      log "Retención: borrada ${name} de ${dir##*:}"
    done <<< "${names}"
  done
}

# ------------------------------------------------------------------ descarga y apertura de una copia

# La última copia completa de una o más clases del remoto, en LATEST_COPY como <clase>/<copia> (vacío si no hay)
latest_remote_copy() {
  local kind stem best="" best_kind="" names
  for kind in "$@"; do
    names=$(list_names "${REMOTE_ENV}/${kind}") || die "no se pudo listar ${REMOTE_ENV}/${kind}"
    stem=$(complete_stems <<< "${names}" | sed -n 1p)
    [[ -n ${stem} ]] || continue
    if [[ -z ${best} || ${stem} > ${best} ]]; then
      best=${stem}
      best_kind=${kind}
    fi
  done
  LATEST_COPY=""
  [[ -z ${best} ]] || LATEST_COPY=${best_kind}/${best}
}

# Baja los dos ficheros de una copia (<clase> <copia> <directorio de destino>)
download_copy() {
  local kind=$1 stem=$2 dest=$3 ext
  for ext in json dump; do
    rclone copyto --immutable "${REMOTE_ENV}/${kind}/${stem}.${ext}.age" "${dest}/${stem}.${ext}.age" \
      || die "no se pudo descargar ${stem}.${ext}.age"
  done
}

# Abre el manifiesto (<clave> <fichero>) y lo deja en MANIFEST. Falla si no se abre con la clave o no tiene la forma esperada
open_manifest() {
  local key=$1 file=$2
  MANIFEST=$(age -d -i "${key}" "${file}" 2> /dev/null) || die "el manifiesto $(basename "${file}") no se abre con la clave de age"
  jq -e '.format == 1 and (.flyway_version | type == "string") and (.dump_sha256 | test("^[0-9a-f]{64}$")) and (.tables | type == "object")' \
    <<< "${MANIFEST}" > /dev/null 2>&1 || die "el manifiesto $(basename "${file}") no tiene la forma esperada"
}

# La suma del volcado cifrado debe ser la del manifiesto (<fichero del volcado>)
verify_dump_sum() {
  local actual expected
  expected=$(jq -r '.dump_sha256' <<< "${MANIFEST}")
  actual=$(sha256sum "$1" | cut -d' ' -f1)
  [[ ${actual} == "${expected}" ]] || die "$(basename "$1") no coincide con su manifiesto: la copia está cortada o alterada"
}

# Compara el historial de Flyway y los recuentos de una base restaurada con el manifiesto (<contenedor> <base>)
verify_restored_db() {
  local container=$1 db=$2 history expected_version counts expected diff
  history=$(pg_psql "${container}" "${db}" -c "SELECT (SELECT count(*) FROM flyway_schema_history WHERE NOT success), (SELECT coalesce(max(installed_rank), 0) - count(*) FROM flyway_schema_history), coalesce((${FLYWAY_SQL}), '')" -F ' ') \
    || die "la base restaurada no tiene historial de Flyway"
  expected_version=$(jq -r '.flyway_version' <<< "${MANIFEST}")
  [[ ${history} == "0 0 ${expected_version}" ]] \
    || die "el historial de Flyway de la copia no es el del manifiesto (migraciones fallidas, huecos y última versión: «${history}», esperada ${expected_version})"
  counts=$(pg_psql "${container}" "${db}" -c "${COUNTS_SQL}") || die "no se pudieron contar las filas de la base restaurada"
  expected=$(jq -S -c '.tables' <<< "${MANIFEST}")
  counts=$(jq -S -c '.' <<< "${counts}")
  if [[ ${counts} != "${expected}" ]]; then
    diff=$(jq -n -r --argjson a "${expected}" --argjson b "${counts}" \
      '[$a, $b] | (.[0] | keys) + (.[1] | keys) | unique | map(select(($a[.] // "falta") != ($b[.] // "falta"))) | join(", ")')
    log "Recuentos distintos en: ${diff}"
    die "los recuentos de filas de la base restaurada no coinciden con el manifiesto"
  fi
}

# Segundos desde la hora que dice el nombre de una copia
stem_age_seconds() {
  local stem=$1 iso
  iso="${stem:0:4}-${stem:4:2}-${stem:6:2}T${stem:9:2}:${stem:11:2}:${stem:13:2}Z"
  echo $(($(date -u +%s) - $(date -u -d "${iso}" +%s)))
}
