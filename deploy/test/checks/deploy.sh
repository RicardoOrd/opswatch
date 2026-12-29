#!/usr/bin/env bash
# deploy-check: alone
# deploy.sh, el instalado en la pila de pruebas (OW-059), con una aplicación falsa (deploy/test/fake-app) y con las imágenes de
# verdad. Staging y producción corren a la vez, cada uno con lo suyo.
#
#   - versión buena (y su `status`); una que no arranca, una que no queda sana y una que dice otra versión: salen con 20, la
#     anterior sigue en marcha y responde a través de Caddy, y la versión guardada no se pierde;
#   - lo que no cambia nada: hash de deploy/ distinto (11), copia previa fallida en prod (12), firewall que no se puede comprobar,
#     imagen que no existe o entorno parado a propósito (supervise.sh stop) (13): mismo contenedor, mismos ficheros de estado, sin copia nueva;
#   - producción con copia previa buena: hay una copia `predeploy` nueva;
#   - dos despliegues a la vez: el segundo espera, y `status` no espera;
#   - `rollback` vuelve a la anterior y un segundo da 13; un corte a medias (kill -9) y un despliegue que falla después vuelven a
#     la última versión buena;
#   - la salida (la de SSH, pública) no lleva registros de la aplicación, secretos ni IP;
#   - con la imagen de la pila desplegada por digest y `rollback` a una anterior (la v0.5.0 en amd64), también con una migración futura (V999) en el
#     historial de Flyway.
#
# Cambia las imágenes de los dos entornos y al salir los deja como estaban (imagen, ficheros de estado y fila de Flyway), por eso
# corre solo. El registro de pruebas da los digests; las copias de prod usan age y rclone (install-tools.sh) con un remoto local.
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0
# Los checks llaman a sus funciones por trap y en segundo plano (SC2317, SC2329) y listan ficheros con nombre fijo (SC2012, SC2010)
# shellcheck disable=SC2015,SC2317,SC2329,SC2012,SC2010
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

# La imagen real a la que vuelve el rollback. En amd64, la v0.5.0 (tag sha-091e443 de un paquete público): no publica build.version
# y trae un esquema anterior. Las imágenes de antes de OW-062 no existen para arm64: ahí es la de la pila con una etiqueta más,
# que tiene otro digest (se construye más abajo)
OLD_IMAGE=ghcr.io/ricardoord/opswatch@sha256:5595ed7bb1d2e9564f10945a505e20d81d27ee2361ac60b33231a329a7220a34
OLD_VERSION=0.5.0
OLD_NAME="la v0.5.0"

W=${STATE}/deploy-check
BIN=${PREFIX}/bin
DEPLOY=${BIN}/deploy.sh
TOOLS=${W}/tools
DEPLOY_ETC=${W}/etc
BROKEN_ETC=${W}/etc-broken
LOGS=${W}/logs
ORIG=${W}/orig
REPO=${TEST_REGISTRY:-127.0.0.1:15000}/fake-app
STAGING_KEY=$(< "${ETC}/caddy/staging-key")
mkdir -p "${W}/out" "${LOGS}" "${ORIG}" "${W}/shim"
bg_pids=()
V999_INSERTED=0

# ------------------------------------------------------------------ al salir, la pila como estaba

# Lo que pase, la pila vuelve a lo que era: la imagen de cada entorno, sin ficheros de estado de despliegue, sin la fila de
# Flyway de la prueba y sus aplicaciones levantadas con ella
restore_stack() {
  local pid environment
  for pid in "${bg_pids[@]}"; do
    kill -9 -- "-${pid}" 2> /dev/null
    kill "${pid}" 2> /dev/null
  done
  if ((V999_INSERTED)); then
    delete_v999
  fi
  for environment in staging prod; do
    [[ -f ${ORIG}/${environment}.image.env ]] || continue
    rm -f "${PREFIX}/${environment}/previous.env" "${PREFIX}/${environment}/deploying.env" "${PREFIX}/${environment}"/*.new
    cp -p "${ORIG}/${environment}.image.env" "${PREFIX}/${environment}/image.env"
    (
      # Producción sin base (los casos del primer despliegue la borraron): la aplicación de verdad la migra al arrancar
      if [[ ${environment} == prod && -f ${W}/prod-wiped ]]; then
        dc prod down -v > /dev/null 2>&1
      fi
      dc "${environment}" up -d --wait --wait-timeout 150 > "${W}/out/restore-${environment}.log" 2>&1
    ) &
  done
  wait
}
# Con Ctrl+C o un kill, el trap de EXIT también corre
trap restore_stack EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# ------------------------------------------------------------------ utilidades

app_container() {
  docker ps -aq --filter "label=com.docker.compose.project=opswatch-$1" --filter "label=com.docker.compose.service=app" | sed -n 1p
}

# El digest con el que corre la aplicación de un entorno (sin «sha256:» delante no: tal cual, para compararlo)
running_digest() {
  local container
  container=$(app_container "$1")
  [[ -z ${container} ]] || docker inspect -f '{{.Config.Image}}' "${container}" | sed -n 's/.*@\(sha256:[0-9a-f]\{64\}\)$/\1/p'
}

# La versión que dice la aplicación (/actuator/info, por dentro del contenedor)
app_version() {
  local container
  container=$(app_container "$1")
  [[ -z ${container} ]] || docker exec "${container}" wget -q -O - -T 5 http://127.0.0.1:8081/actuator/info 2> /dev/null | jq -r '.build.version // empty'
}

# Lo que se ve desde fuera, a través de Caddy (staging pide su clave)
via_caddy() {
  local environment=$1 extra=()
  [[ ${environment} == staging ]] && extra=(-H "X-Staging-Key: ${STAGING_KEY}")
  curl_env "${environment}" "${extra[@]}" "https://$(host_of "${environment}")${2:-/}"
}

# Lo que un `rollback` o un despliegue no tocan si no cambian nada: el contenedor (id y hora de arranque), los ficheros de
# estado y las copias previas de prod
snapshot() {
  local environment=$1 container file
  container=$(app_container "${environment}")
  echo "contenedor=${container} $(docker inspect -f '{{.Id}} {{.State.StartedAt}} {{.Config.Image}}' "${container}" 2> /dev/null)"
  for file in image.env previous.env deploying.env; do
    if [[ -f ${PREFIX}/${environment}/${file} ]]; then
      printf '%s=%s\n' "${file}" "$(sha256sum < "${PREFIX}/${environment}/${file}")"
    else
      printf '%s=ninguno\n' "${file}"
    fi
  done
  echo "copias-predeploy=$(predeploy_copies "${environment}" | wc -l)"
  echo "ficheros-nuevos=$(ls "${PREFIX}/${environment}" | grep -c '\.new$')"
}

# Los nombres de las copias predeploy locales de un entorno (el volcado de cada una)
predeploy_copies() {
  find "${OPSWATCH_BACKUPS}/$1/predeploy" -maxdepth 1 -name '*.dump.age' -printf '%f\n' 2> /dev/null | LC_ALL=C sort
}

EXTRA_ENV=()
RC=0
# d <nombre de la salida> <entorno> <argumentos de deploy.sh…>: deploy.sh con el entorno de las pruebas. La salida (la que
# vería quien despliega por SSH) queda en out/<nombre>.txt y el código en RC. EXTRA_ENV añade variables a una llamada
d() {
  local name=$1 environment=$2
  shift 2
  RC=0
  # Sin OPSWATCH_IMAGE: run.sh la exporta, y una variable del entorno gana a image.env en Compose. En el servidor no existe
  env -u OPSWATCH_IMAGE OPSWATCH_IMAGE_REPO="${REPO}" OPSWATCH_ETC="${DEPLOY_ETC}" OPSWATCH_LOGS="${LOGS}" OPSWATCH_TOOLS_DIR="${TOOLS}" \
    OPSWATCH_DEPLOY_TIMEOUT="${DEPLOY_TIMEOUT:-60}" OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" \
    OPSWATCH_EXTRA_ENV_FILE="${STATE}/${environment}.test.env" "${EXTRA_ENV[@]}" \
    bash "${DEPLOY}" "${environment}" "$@" > "${W}/out/${name}.txt" 2>&1 || RC=$?
}

HASH=$(< "${PREFIX}/deploy.sha256")
# Un script que lanza deploy.sh como lo hace d(), para los casos que lo arrancan aparte (cortes de la conexión): <entorno> <args…>
RUNNER=${W}/run-deploy.sh
cat > "${RUNNER}" <<EOF
#!/usr/bin/env bash
environment=\$1
shift
exec env -u OPSWATCH_IMAGE OPSWATCH_IMAGE_REPO="${REPO}" OPSWATCH_ETC="${DEPLOY_ETC}" OPSWATCH_LOGS="${LOGS}" OPSWATCH_TOOLS_DIR="${TOOLS}" \\
  OPSWATCH_DEPLOY_TIMEOUT=60 OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/\${environment}.test.env" \\
  bash "${DEPLOY}" "\${environment}" "\$@"
EOF
# deploy <nombre> <entorno> <versión> <digest> [hash]
dep() {
  d "$1" "$2" deploy "$3" "$4" "${5:-${HASH}}"
}

# El valor de CLAVE= de un fichero de estado
state_of() {
  sed -n "s/^$2=//p" "${PREFIX}/$1/$3" 2> /dev/null | sed -n 1p
}

# El último fichero de detalle de un entorno
last_log() {
  ls -1 "${LOGS}"/deploy-"$1"-*.log 2> /dev/null | LC_ALL=C sort | tail -n 1
}

# ------------------------------------------------------------------ preparación

check_begin "Preparación: herramientas de copias, imágenes falsas y estado de partida"
[[ -x ${DEPLOY} ]] && ok "deploy.sh está instalado en la pila de pruebas" || { bad "falta ${DEPLOY}"; finish; }
[[ -n ${TEST_REGISTRY} ]] && ok "hay registro de pruebas (${TEST_REGISTRY})" || { bad "TEST_REGISTRY no está definido: run.sh up no levantó el registro"; finish; }
# Otro check (egress.sh reinicia Docker) pudo dejarlo parado: se levanta aquí
dc_registry up -d --wait --wait-timeout 60 > /dev/null 2>&1
registry_up() { curl -fsS --max-time 3 "http://${TEST_REGISTRY}/v2/" > /dev/null 2>&1; }
wait_for 60 registry_up && ok "el registro de pruebas responde" || { bad "el registro de pruebas no responde"; finish; }

# Estado de partida: lo que dejó run.sh. Se guarda para volver a él
for environment in staging prod; do
  cp -p "${PREFIX}/${environment}/image.env" "${ORIG}/${environment}.image.env"
  rm -f "${PREFIX}/${environment}/previous.env" "${PREFIX}/${environment}/deploying.env"
done
REAL_VERSION=$(app_version staging)
[[ -n ${REAL_VERSION} ]] && ok "la aplicación de la pila publica su versión (${REAL_VERSION})" || bad "la aplicación de la pila no publica build.version"

(
  bash "${BIN}/install-tools.sh" "${TOOLS}" > "${W}/out/tools.log" 2>&1
  echo $? > "${W}/out/tools.rc"
) &
bg_pids+=($!)

build_fake() {
  local tag=$1 version=$2 mode=$3 delay=$4
  docker build -q --build-arg "FAKE_VERSION=${version}" --build-arg "FAKE_MODE=${mode}" --build-arg "FAKE_DELAY=${delay}" \
    -t "${REPO}:${tag}" "${TESTDIR}/fake-app" > /dev/null \
    && docker push -q "${REPO}:${tag}" > /dev/null \
    && docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "${REPO}:${tag}" | sed -n "s|^${REPO}@||p" | sed -n 1p > "${W}/digest-${tag}"
}
#            etiqueta  versión que dice  modo     retraso
for spec in "g1 1.0.1 ok 0" "g2 1.0.2 ok 0" "crash 1.0.3 crash 0" "wrong 9.9.9 ok 0" "unready 1.0.5 unready 0" "slow 1.0.6 ok 8"; do
  # shellcheck disable=SC2086  # Cuatro palabras
  (build_fake ${spec} > "${W}/out/build-${spec%% *}.log" 2>&1 || echo fallo > "${W}/out/build-${spec%% *}.fail") &
  bg_pids+=($!)
done
wait_for 240 test -s "${W}/out/tools.rc" || bad "install-tools.sh no terminó"
for tag in g1 g2 crash wrong unready slow; do
  wait_for 240 test -s "${W}/digest-${tag}" || { bad "no se pudo construir y subir la imagen falsa ${tag}: $(cat "${W}/out/build-${tag}.log" 2> /dev/null)"; finish; }
done
[[ $(< "${W}/out/tools.rc") == 0 ]] && ok "age y rclone instalados" || { bad "install-tools.sh falló: $(< "${W}/out/tools.log")"; finish; }
declare -A DIGEST
for tag in g1 g2 crash wrong unready slow; do
  DIGEST[${tag}]=$(< "${W}/digest-${tag}")
done
ok "seis imágenes falsas en el registro de pruebas (cada una con su digest)"
# Fuera del equipo, para que el primer despliegue de cada una la baje del registro (lo que hace deploy.sh con una imagen nueva)
for tag in g1 g2 crash wrong unready slow; do
  docker rmi "${REPO}:${tag}" > /dev/null 2>&1
  docker image inspect "${REPO}@${DIGEST[${tag}]}" > /dev/null 2>&1 && docker rmi "${REPO}@${DIGEST[${tag}]}" > /dev/null 2>&1
done
docker image inspect "${REPO}@${DIGEST[g1]}" > /dev/null 2>&1 && bad "la imagen g1 sigue en local: la prueba de la descarga no sería real" || ok "las imágenes falsas ya no están en local: se bajarán del registro"

# La configuración de las copias de prod: una buena (remoto local de rclone) y una rota (un remoto que no responde)
for name in server ricardo; do
  "${TOOLS}/age-keygen" -pq=false -o "${W}/${name}.key" > /dev/null 2>&1
done
SERVER_PUB=$("${TOOLS}/age-keygen" -y "${W}/server.key")
RICARDO_PUB=$("${TOOLS}/age-keygen" -y "${W}/ricardo.key")
write_config() {
  local dir=$1 remote=$2
  install -d -m 0755 "${dir}"
  {
    echo "BACKUP_REMOTE=\"${remote}\""
    echo 'RCLONE_CONFIG_BKT_TYPE="local"'
    echo 'RCLONE_CONFIG_BROKEN_TYPE="s3"'
    echo 'RCLONE_CONFIG_BROKEN_PROVIDER="Other"'
    echo 'RCLONE_CONFIG_BROKEN_ENDPOINT="http://127.0.0.1:9"'
    echo 'RCLONE_CONFIG_BROKEN_ACCESS_KEY_ID="a"'
    echo 'RCLONE_CONFIG_BROKEN_SECRET_ACCESS_KEY="b"'
    echo 'RCLONE_CONFIG_BROKEN_NO_CHECK_BUCKET="true"'
    echo 'RCLONE_RETRIES="1"'
    echo 'RCLONE_LOW_LEVEL_RETRIES="1"'
    echo "BACKUP_AGE_RECIPIENTS=\"${SERVER_PUB} ${RICARDO_PUB}\""
  } > "${dir}/backup.env"
  chown 0:0 "${dir}/backup.env"
  chmod 0400 "${dir}/backup.env"
  install -m 0400 -o 0 -g 0 "${W}/server.key" "${dir}/backup.agekey"
}
write_config "${DEPLOY_ETC}" "bkt:${W}/remote"
write_config "${BROKEN_ETC}" "broken:cubo"
ok "configuración de copias lista (una buena y una con el remoto roto)"

PROD_OUT=${W}/prod-section.out

# ================================================================== producción (en segundo plano) y staging

# Producción: lo que lleva copia previa
prod_section() {
  local before copies_before new_copy

  check_begin "prod: petición no válida (10)"
  before=$(snapshot prod)
  dep prod-snapshot prod 1.0.9-SNAPSHOT "${DIGEST[g1]}"
  [[ ${RC} == 10 ]] && ok "una versión -SNAPSHOT en prod sale con 10" || bad "una -SNAPSHOT en prod salió con ${RC}"
  [[ $(snapshot prod) == "${before}" ]] && ok "y no cambió nada" || bad "una petición no válida cambió algo"

  check_begin "prod: hash de deploy/ distinto (11), copia previa fallida (12) y firewall (13): no cambian nada"
  before=$(snapshot prod)
  dep prod-hash prod 1.0.1 "${DIGEST[g1]}" "$(printf '%064d' 0)"
  [[ ${RC} == 11 ]] && ok "con otro hash de deploy/ sale con 11" || bad "con otro hash salió con ${RC}: $(< "${W}/out/prod-hash.txt")"
  [[ $(snapshot prod) == "${before}" ]] && ok "11: mismo contenedor, mismos ficheros y sin copia nueva" || bad "11 cambió algo: $(diff <(echo "${before}") <(snapshot prod))"

  EXTRA_ENV=(OPSWATCH_ETC="${BROKEN_ETC}")
  dep prod-backup-failed prod 1.0.1 "${DIGEST[g1]}"
  EXTRA_ENV=()
  [[ ${RC} == 12 ]] && ok "con la copia previa fallida sale con 12" || bad "con la copia previa fallida salió con ${RC}: $(< "${W}/out/prod-backup-failed.txt")"
  # La copia que no se pudo subir se queda en el servidor (backup.sh no borra tras una subida fallida): lo que no puede haber es
  # una copia completa, ni cambios en el contenedor o en los ficheros de estado
  [[ $(snapshot prod | grep -v '^copias-predeploy=') == "$(echo "${before}" | grep -v '^copias-predeploy=')" ]] \
    && ok "12: mismo contenedor y mismos ficheros de estado" || bad "12 cambió algo: $(diff <(echo "${before}") <(snapshot prod))"
  [[ $(find "${W}/remote/prod/predeploy" -name '*.json.age' 2> /dev/null | wc -l) == 0 ]] && ok "12: ninguna copia completa en el remoto" || bad "12 dejó una copia en el remoto"
  grep -q 'copia previa' "${W}/out/prod-backup-failed.txt" && ok "12 dice que fue la copia previa" || bad "el mensaje del 12 no nombra la copia previa"
  before=$(snapshot prod)

  EXTRA_ENV=(PATH="${W}/shim:${PATH}")
  dep prod-firewall prod 1.0.1 "${DIGEST[g1]}"
  EXTRA_ENV=()
  [[ ${RC} == 13 ]] && ok "con un firewall que no se puede comprobar sale con 13" || bad "con el firewall roto salió con ${RC}: $(< "${W}/out/prod-firewall.txt")"
  [[ $(snapshot prod) == "${before}" ]] && ok "13 (firewall): nada cambió" || bad "13 (firewall) cambió algo: $(diff <(echo "${before}") <(snapshot prod))"

  dep prod-noimage prod 1.0.1 "sha256:$(printf '%064d' 1)"
  [[ ${RC} == 13 ]] && ok "con una imagen que no existe sale con 13" || bad "con una imagen que no existe salió con ${RC}: $(< "${W}/out/prod-noimage.txt")"
  [[ $(snapshot prod) == "${before}" ]] && ok "13 (imagen): nada cambió" || bad "13 (imagen) cambió algo: $(diff <(echo "${before}") <(snapshot prod))"

  check_begin "prod: con PostgreSQL parado, el despliegue lo levanta antes de la copia previa"
  pg_prod=$(container_of prod postgres)
  docker stop "${pg_prod}" > /dev/null 2>&1
  pg_state() { docker inspect -f '{{.State.Running}}' "${pg_prod}" 2> /dev/null; }
  [[ $(pg_state) == false ]] && ok "PostgreSQL de prod está parado" || bad "PostgreSQL de prod sigue en marcha tras pararlo"
  # En rojo: sin ensure_database_running, la copia previa no encuentra PostgreSQL y el despliegue sale con 12 sin cambiar
  # nada
  sed 's/^    ensure_database_running$/    :/' "${BIN}/deploy.sh" > "${BIN}/deploy-sin-base.sh"
  if cmp -s "${BIN}/deploy.sh" "${BIN}/deploy-sin-base.sh"; then
    bad "la copia sin ensure_database_running es igual a deploy.sh: la prueba en rojo no probaría nada"
  else
    DEPLOY=${BIN}/deploy-sin-base.sh dep prod-sin-base prod 1.0.1 "${DIGEST[g1]}"
    [[ ${RC} == 12 && $(pg_state) == false ]] && ok "en rojo: sin levantarla, la copia previa falla (12) y PostgreSQL sigue parado: la prueba de abajo discrimina" \
      || bad "sin ensure_database_running salió con ${RC} y PostgreSQL en marcha=$(pg_state): la prueba no probaría nada ($(< "${W}/out/prod-sin-base.txt"))"
    rm -f "${BIN}/deploy-sin-base.sh"
  fi

  check_begin "prod: despliegue con copia previa buena"
  copies_before=$(predeploy_copies prod)
  dep prod-good prod 1.0.1 "${DIGEST[g1]}"
  [[ ${RC} == 0 ]] && ok "la versión buena se despliega en prod (0)" || bad "el despliegue bueno en prod salió con ${RC}: $(< "${W}/out/prod-good.txt")"
  grep -q 'PostgreSQL de prod parado: se levanta antes de la copia previa' "$(last_log prod)" \
    && ok "con PostgreSQL parado, el detalle dice que lo levantó antes de la copia" \
    || bad "el detalle no dice que levantó PostgreSQL"
  new_copy=$(comm -13 <(echo "${copies_before}") <(predeploy_copies prod) | tail -n 1)
  [[ -n ${new_copy} ]] && ok "hay una copia predeploy nueva (${new_copy%.dump.age})" || bad "no hay una copia predeploy nueva"
  [[ $(app_version prod) == 1.0.1 && $(via_caddy prod /) == "fake-app 1.0.1" ]] && ok "prod responde la 1.0.1 a través de Caddy" || bad "prod no responde la 1.0.1: $(via_caddy prod / | head -c 100)"
  [[ -n ${new_copy} && -s ${W}/remote/prod/predeploy/${new_copy%.dump.age}.json.age ]] && ok "la copia subió también al remoto, con su manifiesto" || bad "la copia previa no está completa en el remoto"

  check_begin "prod: una versión que no queda lista también pasa por la copia, y vuelve a la anterior"
  dep prod-crash prod 1.0.3 "${DIGEST[crash]}"
  [[ ${RC} == 20 ]] && ok "una versión que no arranca en prod sale con 20" || bad "una versión que no arranca en prod salió con ${RC}: $(< "${W}/out/prod-crash.txt")"
  [[ $(running_digest prod) == "${DIGEST[g1]}" && $(via_caddy prod /) == "fake-app 1.0.1" ]] && ok "prod sigue en la 1.0.1 y responde a través de Caddy" || bad "prod no volvió a la 1.0.1"
  [[ $(state_of prod OPSWATCH_IMAGE image.env) == "${REPO}@${DIGEST[g1]}" ]] && ok "image.env vuelve a la buena" || bad "image.env no volvió a la buena"
}

mkdir -p "${W}/shim"
# El firewall «que no se puede comprobar»: un iptables que no responde. Solo lo ve el deploy.sh de esa llamada (PATH)
printf '#!/bin/sh\necho "iptables: simulado, no responde" >&2\nexit 1\n' > "${W}/shim/iptables"
cp "${W}/shim/iptables" "${W}/shim/iptables-restore"
chmod +x "${W}/shim/iptables" "${W}/shim/iptables-restore"

(prod_section > "${PROD_OUT}" 2>&1) &
prod_pid=$!
bg_pids+=("${prod_pid}")

# ------------------------------------------------------------------ staging

check_begin "staging: una petición no válida (10) no cambia nada"
before=$(snapshot staging)
d invalid staging deploy 1.0.1 "${DIGEST[g1]}"
[[ ${RC} == 10 ]] && ok "faltan argumentos: 10" || bad "faltan argumentos: salió con ${RC}"
d invalid staging deploy "1.0.1; reboot" "${DIGEST[g1]}" "${HASH}"
[[ ${RC} == 10 ]] && ok "una versión con un «;»: 10" || bad "una versión con un ; salió con ${RC}"
d invalid staging deploy 1.0.1 "sha256:abc" "${HASH}"
[[ ${RC} == 10 ]] && ok "un digest corto: 10" || bad "un digest corto salió con ${RC}"
d invalid staging reinicia
[[ ${RC} == 10 ]] && ok "una acción que no existe: 10" || bad "una acción que no existe salió con ${RC}"
[[ $(snapshot staging) == "${before}" ]] && ok "y no cambió nada" || bad "una petición no válida cambió algo"

check_begin "staging: parado a propósito (supervise.sh stop): deploy y rollback salen con 13 y no cambian nada"
# La marca es un fichero de /etc/opswatch/<entorno>/stopped. Con ella, ni un despliegue ni un rollback tocan el entorno
before=$(snapshot staging)
mkdir -p "${DEPLOY_ETC}/staging"
: > "${DEPLOY_ETC}/staging/stopped"
dep stopped staging 1.0.1 "${DIGEST[g1]}"
[[ ${RC} == 13 ]] && ok "deploy con la marca sale con 13" || bad "deploy con la marca salió con ${RC}: $(< "${W}/out/stopped.txt")"
grep -q 'parado a propósito' "${W}/out/stopped.txt" && ok "y dice que está parado a propósito y cómo reactivarlo" || bad "el mensaje del 13 no dice que está parado: $(< "${W}/out/stopped.txt")"
d stopped-rollback staging rollback
[[ ${RC} == 13 ]] && ok "rollback con la marca sale con 13" || bad "rollback con la marca salió con ${RC}: $(< "${W}/out/stopped-rollback.txt")"
[[ $(snapshot staging) == "${before}" ]] && ok "13 (parado): mismo contenedor, mismos ficheros de estado" || bad "13 (parado) cambió algo: $(diff <(echo "${before}") <(snapshot staging))"
d stopped-status staging status
[[ ${RC} == 0 ]] && ok "status sigue respondiendo con la marca" || bad "status con la marca salió con ${RC}"
rm -f "${DEPLOY_ETC}/staging/stopped"
# En rojo: sin la marca, el mismo despliegue (el de abajo, con la misma versión) sale con 0: la marca es lo que lo detenía

check_begin "staging: versión buena, con la imagen bajada del registro"
dep good1 staging 1.0.1 "${DIGEST[g1]}"
[[ ${RC} == 0 ]] && ok "la 1.0.1 se despliega (0)" || bad "la 1.0.1 salió con ${RC}: $(< "${W}/out/good1.txt")"
[[ $(running_digest staging) == "${DIGEST[g1]}" && $(app_version staging) == 1.0.1 ]] && ok "corre ese digest y dice ser la 1.0.1" || bad "no corre la 1.0.1"
[[ $(via_caddy staging /) == "fake-app 1.0.1" ]] && ok "responde a través de Caddy" || bad "no responde a través de Caddy"
[[ $(state_of staging OPSWATCH_VERSION image.env) == 1.0.1 && ! -e ${PREFIX}/staging/previous.env ]] && ok "image.env lleva la versión y todavía no hay anterior" || bad "image.env o previous.env mal tras el primer despliegue"
d status staging status
status_line=$(< "${W}/out/status.txt")
[[ ${RC} == 0 && ${status_line} == "entorno=staging version=1.0.1 digest=${DIGEST[g1]} salud=healthy anterior=ninguna" ]] && ok "status: ${status_line%% digest*} … salud=healthy" || bad "status: ${status_line}"

dep good2 staging 1.0.2 "${DIGEST[g2]}"
[[ ${RC} == 0 ]] && ok "la 1.0.2 se despliega (0)" || bad "la 1.0.2 salió con ${RC}: $(< "${W}/out/good2.txt")"
[[ $(state_of staging OPSWATCH_VERSION previous.env) == 1.0.1 && $(state_of staging OPSWATCH_IMAGE previous.env) == "${REPO}@${DIGEST[g1]}" ]] && ok "previous.env guarda la 1.0.1" || bad "previous.env no guarda la 1.0.1"
d status staging status
[[ $(< "${W}/out/status.txt") == *"version=1.0.2 "*"anterior=1.0.1" ]] && ok "status dice 1.0.2 con la 1.0.1 de anterior" || bad "status: $(< "${W}/out/status.txt")"

check_begin "staging: el mismo digest que ya corre no hace nada"
before=$(snapshot staging)
dep same staging 1.0.2 "${DIGEST[g2]}"
[[ ${RC} == 0 ]] && ok "volver a pedir lo que corre sale con 0" || bad "pedir lo mismo salió con ${RC}: $(< "${W}/out/same.txt")"
[[ $(snapshot staging) == "${before}" ]] && ok "sin reinicio, sin tocar previous.env" || bad "pedir lo mismo cambió algo: $(diff <(echo "${before}") <(snapshot staging))"

check_begin "staging: una versión que no queda lista vuelve a la anterior (20)"
before=$(state_of staging OPSWATCH_IMAGE previous.env)
dep crash staging 1.0.3 "${DIGEST[crash]}"
[[ ${RC} == 20 ]] && ok "una versión que no arranca sale con 20" || bad "una versión que no arranca salió con ${RC}: $(< "${W}/out/crash.txt")"
[[ $(running_digest staging) == "${DIGEST[g2]}" && $(via_caddy staging /) == "fake-app 1.0.2" ]] && ok "la 1.0.2 sigue en marcha y responde a través de Caddy" || bad "la 1.0.2 no volvió: $(via_caddy staging / | head -c 100)"
[[ $(state_of staging OPSWATCH_IMAGE image.env) == "${REPO}@${DIGEST[g2]}" && $(state_of staging OPSWATCH_IMAGE previous.env) == "${before}" ]] \
  && ok "image.env vuelve a la 1.0.2 y previous.env sigue guardando la 1.0.1" || bad "los ficheros de estado no quedaron como antes"
[[ ! -e ${PREFIX}/staging/deploying.env ]] && ok "no queda fichero de trabajo" || bad "queda deploying.env"
! grep -q 'FAKE-APP-LOG' "${W}/out/crash.txt" && ok "la salida no lleva el registro de la aplicación" || bad "la salida lleva el registro de la aplicación"
grep -q 'FAKE-APP-LOG' "$(last_log staging)" && ok "pero el fichero de detalle del servidor sí" || bad "el fichero de detalle no tiene el registro de la aplicación"
grep -q "$(basename "$(last_log staging)")\|deploy-staging-" "${W}/out/crash.txt" && ok "y el mensaje dice qué fichero mirar" || bad "el mensaje no dice qué fichero mirar"

dep wrong staging 1.0.4 "${DIGEST[wrong]}"
[[ ${RC} == 20 ]] && ok "una imagen que dice otra versión que la pedida sale con 20" || bad "una versión distinta de la pedida salió con ${RC}: $(< "${W}/out/wrong.txt")"
[[ $(running_digest staging) == "${DIGEST[g2]}" && $(via_caddy staging /) == "fake-app 1.0.2" && $(state_of staging OPSWATCH_IMAGE previous.env) == "${before}" ]] \
  && ok "vuelve a la 1.0.2 y la versión guardada sigue ahí" || bad "no volvió a la 1.0.2"

DEPLOY_TIMEOUT=15 dep unready staging 1.0.5 "${DIGEST[unready]}"
[[ ${RC} == 20 ]] && ok "una versión que arranca pero no queda sana sale con 20" || bad "una versión que no queda sana salió con ${RC}: $(< "${W}/out/unready.txt")"
[[ $(running_digest staging) == "${DIGEST[g2]}" && $(via_caddy staging /) == "fake-app 1.0.2" ]] && ok "vuelve a la 1.0.2" || bad "no volvió a la 1.0.2"

check_begin "staging: 11 y 13 no cambian nada"
before=$(snapshot staging)
dep hash staging 1.0.1 "${DIGEST[g1]}" "$(printf '%064d' 0)"
[[ ${RC} == 11 ]] && ok "otro hash de deploy/: 11" || bad "otro hash salió con ${RC}: $(< "${W}/out/hash.txt")"
[[ $(snapshot staging) == "${before}" ]] && ok "11: nada cambió" || bad "11 cambió algo: $(diff <(echo "${before}") <(snapshot staging))"
EXTRA_ENV=(PATH="${W}/shim:${PATH}")
dep firewall staging 1.0.1 "${DIGEST[g1]}"
EXTRA_ENV=()
[[ ${RC} == 13 ]] && ok "firewall que no se puede comprobar: 13" || bad "firewall roto salió con ${RC}: $(< "${W}/out/firewall.txt")"
[[ $(snapshot staging) == "${before}" ]] && ok "13 (firewall): nada cambió" || bad "13 cambió algo: $(diff <(echo "${before}") <(snapshot staging))"
dep noimage staging 1.0.1 "sha256:$(printf '%064d' 1)"
[[ ${RC} == 13 ]] && ok "imagen que no existe: 13" || bad "imagen que no existe salió con ${RC}: $(< "${W}/out/noimage.txt")"
[[ $(snapshot staging) == "${before}" ]] && ok "13 (imagen): nada cambió" || bad "13 (imagen) cambió algo: $(diff <(echo "${before}") <(snapshot staging))"
grep -q '^Error: no se pudo descargar la imagen' "${W}/out/noimage.txt" && ok "y el mensaje es el de deploy.sh, no el de Docker" || bad "el mensaje del 13 no es el esperado: $(head -n 2 "${W}/out/noimage.txt")"

check_begin "staging: rollback"
d rollback1 staging rollback
[[ ${RC} == 0 ]] && ok "rollback sale con 0" || bad "rollback salió con ${RC}: $(< "${W}/out/rollback1.txt")"
[[ $(running_digest staging) == "${DIGEST[g1]}" && $(via_caddy staging /) == "fake-app 1.0.1" ]] && ok "vuelve a la 1.0.1 y responde a través de Caddy" || bad "rollback no dejó la 1.0.1"
[[ ! -e ${PREFIX}/staging/previous.env ]] && ok "previous.env se borra" || bad "previous.env sigue tras el rollback"
before=$(snapshot staging)
d rollback2 staging rollback
[[ ${RC} == 13 ]] && ok "un segundo rollback sale con 13" || bad "el segundo rollback salió con ${RC}: $(< "${W}/out/rollback2.txt")"
[[ $(snapshot staging) == "${before}" ]] && ok "y no cambia nada" || bad "el segundo rollback cambió algo: $(diff <(echo "${before}") <(snapshot staging))"
dep good2b staging 1.0.2 "${DIGEST[g2]}"
[[ ${RC} == 0 && $(state_of staging OPSWATCH_VERSION previous.env) == 1.0.1 ]] && ok "se vuelve a desplegar la 1.0.2 (con la 1.0.1 de anterior)" || bad "no se pudo volver a desplegar la 1.0.2 (${RC})"

check_begin "staging: dos despliegues a la vez"
# El primero tarda (la imagen lenta espera 12 s antes de escuchar): el segundo llega con el candado tomado
(dep slow1 staging 1.0.6 "${DIGEST[slow]}"; echo "${RC}" > "${W}/out/slow1.rc"; date +%s > "${W}/out/slow1.end") &
slow_pid=$!
bg_pids+=("${slow_pid}")
# shellcheck disable=SC2329  # Lo llama wait_for
slow_started() { grep -q 'Levantando' "${W}/out/slow1.txt" 2> /dev/null; }
wait_for 60 slow_started && ok "el primer despliegue tomó el candado y está levantando" || bad "el primer despliegue no llegó a levantar"
d status-during staging status
[[ ${RC} == 0 && $(< "${W}/out/status-during.txt") == "entorno=staging"* ]] && ok "status no espera el candado" || bad "status durante un despliegue: ${RC} $(< "${W}/out/status-during.txt")"
second_start=$(date +%s)
dep second staging 1.0.1 "${DIGEST[g1]}"
second_rc=${RC}
second_end=$(date +%s)
wait "${slow_pid}"
[[ $(< "${W}/out/slow1.rc") == 0 && ${second_rc} == 0 ]] && ok "los dos acaban bien" || bad "los dos no acabaron bien: ${W}/out/slow1.rc=$(< "${W}/out/slow1.rc") segundo=${second_rc}: $(< "${W}/out/second.txt")"
((second_end >= $(< "${W}/out/slow1.end") && second_end - second_start >= 3)) && ok "el segundo esperó al primero ($((second_end - second_start)) s)" || bad "el segundo no esperó al primero ($((second_end - second_start)) s)"
[[ $(app_version staging) == 1.0.1 && $(state_of staging OPSWATCH_VERSION previous.env) == 1.0.6 ]] && ok "quedó la del segundo, con la del primero de anterior" || bad "estado final mal: versión $(app_version staging), anterior $(state_of staging OPSWATCH_VERSION previous.env)"

check_begin "staging: corte a medias (kill -9) y despliegue siguiente que no arranca"
good_before=$(state_of staging OPSWATCH_IMAGE image.env)
setsid bash "${RUNNER}" staging deploy 1.0.6 "${DIGEST[slow]}" "${HASH}" > "${W}/out/cut.txt" 2>&1 &
cut_pid=$!
bg_pids+=("${cut_pid}")
# shellcheck disable=SC2329
cut_midway() { [[ -f ${PREFIX}/staging/deploying.env && $(state_of staging OPSWATCH_IMAGE image.env) == "${REPO}@${DIGEST[slow]}" ]]; }
wait_for 30 cut_midway && ok "el despliegue está a medias (hay fichero de trabajo e image.env ya es la nueva)" || bad "el despliegue no llegó a medias"
kill -9 -- "-${cut_pid}" 2> /dev/null
wait "${cut_pid}" 2> /dev/null
[[ -f ${PREFIX}/staging/deploying.env && $(state_of staging OPSWATCH_IMAGE deploying.env) == "${good_before}" ]] && ok "tras el corte, deploying.env guarda la versión buena" || bad "deploying.env no guarda la versión buena"
dep after-cut staging 1.0.3 "${DIGEST[crash]}"
[[ ${RC} == 20 ]] && ok "el despliegue siguiente, que no arranca, sale con 20" || bad "el despliegue siguiente salió con ${RC}: $(< "${W}/out/after-cut.txt")"
[[ $(running_digest staging) == "${good_before##*@}" && $(via_caddy staging /) == "fake-app 1.0.1" ]] && ok "vuelve a la última versión buena (1.0.1), no a la que se cortó" || bad "no volvió a la última buena: corre $(running_digest staging)"
[[ ! -e ${PREFIX}/staging/deploying.env && $(state_of staging OPSWATCH_IMAGE image.env) == "${good_before}" ]] && ok "y limpia el fichero de trabajo" || bad "no limpió el estado"

check_begin "staging: sin versión anterior, una versión que no arranca sale con 21"
# Sin ficheros de estado: no hay a qué volver
rm -f "${PREFIX}/staging/image.env" "${PREFIX}/staging/previous.env" "${PREFIX}/staging/deploying.env"
dep first-bad staging 1.0.3 "${DIGEST[crash]}"
[[ ${RC} == 21 ]] && ok "sin versión anterior, una versión que no arranca sale con 21" || bad "sin versión anterior salió con ${RC}: $(< "${W}/out/first-bad.txt")"
[[ ! -e ${PREFIX}/staging/image.env && ! -e ${PREFIX}/staging/previous.env && ! -e ${PREFIX}/staging/deploying.env ]] && ok "image.env se quita: no queda la versión rota" || bad "quedó algún fichero de estado tras el 21"
d status-21 staging status
[[ ${RC} == 0 && $(< "${W}/out/status-21.txt") == *"version=desconocida"* ]] && ok "status lo aguanta (version=desconocida)" || bad "status tras el 21: ${RC} $(< "${W}/out/status-21.txt")"
grep -q 'puede estar caído' "${W}/out/first-bad.txt" && ok "el 21 dice que hace falta una persona" || bad "el mensaje del 21 no avisa"
dep first-good staging 1.0.1 "${DIGEST[g1]}"
[[ ${RC} == 0 && ! -e ${PREFIX}/staging/previous.env && $(via_caddy staging /) == "fake-app 1.0.1" ]] && ok "el siguiente despliegue bueno sale con 0, sin previous.env, y responde" || bad "el despliegue bueno tras el 21 salió con ${RC}: $(< "${W}/out/first-good.txt")"

check_begin "staging: la conexión se corta a medias (HUP al grupo y la tubería de la salida cerrada)"
# El lector de la salida se va tras la primera línea; después llega un HUP a todo el grupo, con el cambio en marcha
rm -f "${W}/out/hup.rc"
# shellcheck disable=SC2016  # Lo expande el bash de dentro, con sus argumentos
setsid bash -c 'trap "" HUP; bash "$1" staging deploy 1.0.6 "$2" "$3" 2>&1 | { read -r _; }; echo "${PIPESTATUS[0]}" > "$4"' _ "${RUNNER}" "${DIGEST[slow]}" "${HASH}" "${W}/out/hup.rc" > /dev/null 2>&1 &
hup_pid=$!
bg_pids+=("${hup_pid}")
wait_for 30 cut_midway && ok "el despliegue está a medias" || bad "el despliegue no llegó a medias"
kill -HUP -- "-${hup_pid}" 2> /dev/null
wait_for 90 test -s "${W}/out/hup.rc" && ok "deploy.sh terminó tras el corte" || bad "deploy.sh no terminó tras el corte"
[[ $(< "${W}/out/hup.rc") == 0 ]] && ok "y salió con 0 (ignora HUP y PIPE)" || bad "salió con $(< "${W}/out/hup.rc")"
[[ $(running_digest staging) == "${DIGEST[slow]}" && $(app_version staging) == 1.0.6 && $(via_caddy staging /) == "fake-app 1.0.6" ]] && ok "la 1.0.6 quedó en marcha y responde" || bad "la 1.0.6 no quedó en marcha tras el corte"
[[ ! -e ${PREFIX}/staging/deploying.env && $(state_of staging OPSWATCH_IMAGE image.env) == "${REPO}@${DIGEST[slow]}" && $(state_of staging OPSWATCH_VERSION previous.env) == 1.0.1 ]] \
  && ok "estado limpio: sin fichero de trabajo, image.env nuevo y la 1.0.1 de anterior" || bad "el estado no quedó limpio tras el corte"
grep -q 'Desplegada la versión 1.0.6' "$(last_log staging)" && ok "el fichero de detalle dice que se desplegó" || bad "el fichero de detalle no dice que se desplegó"

check_begin "staging: candado agotado, y restore.sh espera el mismo candado"
exec 7> "${OPSWATCH_BACKUPS}/staging/.deploy.lock"
flock -n 7 && ok "el candado de staging está tomado" || bad "no se pudo tomar el candado de staging"
before=$(snapshot staging)
EXTRA_ENV=(OPSWATCH_LOCK_WAIT=2)
lock_start=${SECONDS}
dep lock-busy staging 1.0.2 "${DIGEST[g2]}"
EXTRA_ENV=()
[[ ${RC} == 13 && $((SECONDS - lock_start)) -lt 30 ]] && ok "con el candado tomado y poca espera sale con 13 ($((SECONDS - lock_start)) s)" || bad "con el candado tomado salió con ${RC}: $(< "${W}/out/lock-busy.txt")"
grep -q 'sigue en curso' "${W}/out/lock-busy.txt" && ok "y dice que otro despliegue sigue en curso" || bad "el mensaje no dice que hay otro despliegue"
[[ $(snapshot staging) == "${before}" ]] && ok "13 (candado): nada cambió" || bad "13 (candado) cambió algo: $(diff <(echo "${before}") <(snapshot staging))"
# restore.sh con una configuración sin copias: sin el candado falla enseguida; con él, espera (el timeout lo corta con 124)
RC=0
env -u OPSWATCH_IMAGE OPSWATCH_ETC="${BROKEN_ETC}" OPSWATCH_TOOLS_DIR="${TOOLS}" timeout 8 bash "${BIN}/restore.sh" staging latest --yes > "${W}/out/restore-locked.txt" 2>&1 || RC=$?
[[ ${RC} == 124 ]] && ok "restore.sh espera el candado del despliegue (sigue esperando a los 8 s)" || bad "restore.sh no esperó el candado (salió con ${RC}): $(< "${W}/out/restore-locked.txt")"
[[ $(snapshot staging) == "${before}" ]] && ok "y no tocó la aplicación" || bad "restore.sh cambió algo con el candado tomado"
flock -u 7
exec 7>&-
RC=0
env -u OPSWATCH_IMAGE OPSWATCH_ETC="${BROKEN_ETC}" OPSWATCH_TOOLS_DIR="${TOOLS}" timeout 60 bash "${BIN}/restore.sh" staging latest --yes > "${W}/out/restore-free.txt" 2>&1 || RC=$?
[[ ${RC} != 124 && ${RC} != 0 ]] && ok "sin el candado, la misma restauración falla enseguida (${RC}): la espera era del candado" || bad "sin el candado salió con ${RC}: $(tail -n 3 "${W}/out/restore-free.txt")"
[[ $(snapshot staging) == "${before}" ]] && ok "y la aplicación sigue como estaba" || bad "restore.sh sin copias cambió la aplicación"

wait "${prod_pid}" 2> /dev/null
cat "${PROD_OUT}"
prod_failed=$(grep -c '^  FAIL' "${PROD_OUT}")
checks_failed=$((checks_failed + prod_failed))

# Producción: el primer despliegue y la copia previa que no existe todavía. Borra la base de prod (al salir, restore_stack
# la deja migrada por la aplicación de verdad), así que va a la vez que la parte de staging con las imágenes reales
prod_fresh() {
  local before
  prod_volume() { docker volume ls -q --filter "name=^opswatch-prod_postgres-data\$" | grep -qx opswatch-prod_postgres-data; }
  prod_wipe() {
    touch "${W}/prod-wiped"
    dc prod down -v > /dev/null 2>&1
    rm -f "${PREFIX}/prod/previous.env" "${PREFIX}/prod/deploying.env" "${PREFIX}/prod/image.env"
  }
  prod_pg() { docker exec -i "$(app_container_of prod postgres)" psql -X -q -U opswatch -d opswatch "$@"; }

  check_begin "prod: el primer despliegue, sin contenedores ni volumen de datos, se salta la copia"
  prod_wipe
  [[ -z $(app_container prod) ]] && ! prod_volume && ok "prod no tiene contenedores ni volumen de datos" || bad "prod no quedó vacío"
  before=$(predeploy_copies prod)
  dep prod-first prod 1.0.1 "${DIGEST[g1]}"
  [[ ${RC} == 0 ]] && ok "el primer despliegue sale con 0" || bad "el primer despliegue de prod salió con ${RC}: $(< "${W}/out/prod-first.txt")"
  grep -q 'se omite la copia previa' "${W}/out/prod-first.txt" && ok "y dice que omite la copia previa" || bad "no dice que omite la copia previa: $(< "${W}/out/prod-first.txt")"
  [[ $(predeploy_copies prod) == "${before}" ]] && ok "sin copia nueva" || bad "hizo una copia sin base de datos"
  [[ $(via_caddy prod /) == "fake-app 1.0.1" ]] && ok "prod responde a través de Caddy" || bad "prod no responde"

  check_begin "prod: un primer despliegue que no arranca (21) no deja al siguiente en 12"
  prod_wipe
  dep prod-first-bad prod 1.0.3 "${DIGEST[crash]}"
  [[ ${RC} == 21 ]] && ok "el primer despliegue que no arranca sale con 21" || bad "salió con ${RC}: $(< "${W}/out/prod-first-bad.txt")"
  prod_volume && ok "PostgreSQL ya creó su volumen (la base existe, sin tablas)" || bad "no hay volumen tras el 21"
  [[ ! -e ${PREFIX}/prod/image.env ]] && ok "image.env se quita" || bad "image.env sigue tras el 21"
  dep prod-after-bad prod 1.0.1 "${DIGEST[g1]}"
  [[ ${RC} == 0 && ! -e ${PREFIX}/prod/previous.env ]] && ok "el siguiente despliegue sale con 0 (no 12) y sin previous.env" || bad "el siguiente despliegue salió con ${RC}: $(< "${W}/out/prod-after-bad.txt")"
  [[ $(via_caddy prod /) == "fake-app 1.0.1" ]] && ok "prod responde" || bad "prod no responde tras el segundo intento"

  check_begin "prod: con tablas y la copia rota, 12"
  prod_pg -c 'create table deploy_check_marker (id int)' > /dev/null && ok "la base tiene una tabla" || bad "no se pudo crear la tabla"
  before=$(snapshot prod | grep -v '^copias-predeploy=')
  EXTRA_ENV=(OPSWATCH_ETC="${BROKEN_ETC}")
  dep prod-tables-broken prod 1.0.2 "${DIGEST[g2]}"
  EXTRA_ENV=()
  [[ ${RC} == 12 ]] && ok "con tablas y la copia rota sale con 12" || bad "con tablas y la copia rota salió con ${RC}: $(< "${W}/out/prod-tables-broken.txt")"
  [[ $(snapshot prod | grep -v '^copias-predeploy=') == "${before}" ]] && ok "y no cambió nada" || bad "el 12 cambió algo"
}
app_container_of() {
  docker ps -q --filter "label=com.docker.compose.project=opswatch-$1" --filter "label=com.docker.compose.service=$2" | sed -n 1p
}
PROD2_OUT=${W}/prod-fresh.out
(prod_fresh > "${PROD2_OUT}" 2>&1) &
prod2_pid=$!
bg_pids=("${prod2_pid}")

# ------------------------------------------------------------------ las imágenes de verdad

check_begin "imágenes reales: la de la pila por digest, y rollback a una imagen anterior"
docker tag "${OPSWATCH_IMAGE}" "${TEST_REGISTRY}/opswatch:stack"
docker push -q "${TEST_REGISTRY}/opswatch:stack" > /dev/null 2>&1 || bad "no se pudo subir la imagen de la pila al registro de pruebas"
STACK_DIGEST=$(docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "${TEST_REGISTRY}/opswatch:stack" | sed -n "s|^${TEST_REGISTRY}/opswatch@||p" | sed -n 1p)
[[ -n ${STACK_DIGEST} ]] && ok "la imagen de la pila tiene digest en el registro de pruebas" || { bad "la imagen de la pila no tiene digest"; finish; }
real() {
  # real <nombre> <argumentos de deploy.sh…>, contra staging con la imagen de la pila
  local name=$1
  shift
  EXTRA_ENV=(OPSWATCH_IMAGE_REPO="${TEST_REGISTRY}/opswatch")
  DEPLOY_TIMEOUT=150 d "${name}" staging "$@"
  EXTRA_ENV=()
}
real_ready() {
  # La aplicación responde a través de Caddy (la readiness es lo único que sale) y la API contesta
  [[ $(via_caddy staging /actuator/health/readiness | jq -r .status 2> /dev/null) == UP && $(status staging /api/v1/me -H "X-Staging-Key: ${STAGING_KEY}") == 401 ]]
}
STACK_DEPLOY=(deploy "${REAL_VERSION}" "${STACK_DIGEST}" "${HASH}")
if [[ $(uname -m) == aarch64 ]]; then
  printf 'FROM %s\nLABEL check=previous\n' "${TEST_REGISTRY}/opswatch:stack" | docker build -q -t "${TEST_REGISTRY}/opswatch:previous" - > /dev/null 2>&1 \
    && docker push -q "${TEST_REGISTRY}/opswatch:previous" > /dev/null 2>&1 || bad "no se pudo preparar la imagen anterior"
  OLD_IMAGE=$(docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "${TEST_REGISTRY}/opswatch:previous" | grep -F "${TEST_REGISTRY}/opswatch@" | sed -n 1p)
  OLD_VERSION=${REAL_VERSION}
  OLD_NAME="la imagen anterior"
  [[ -n ${OLD_IMAGE} && ${OLD_IMAGE##*@} != "${STACK_DIGEST}" ]] && ok "la imagen anterior tiene su propio digest" || { bad "la imagen anterior no tiene un digest distinto (${OLD_IMAGE:-nada})"; finish; }
fi

real stack-1 "${STACK_DEPLOY[@]}"
[[ ${RC} == 0 ]] && ok "la imagen de la pila se despliega por digest (${REAL_VERSION})" || bad "la imagen de la pila salió con ${RC}: $(< "${W}/out/stack-1.txt")"
[[ $(running_digest staging) == "${STACK_DIGEST}" && $(app_version staging) == "${REAL_VERSION}" ]] && real_ready && ok "corre ese digest, publica su versión y responde a través de Caddy" || bad "la imagen de la pila no quedó respondiendo"

printf 'OPSWATCH_IMAGE=%s\nOPSWATCH_VERSION=%s\n' "${OLD_IMAGE}" "${OLD_VERSION}" > "${PREFIX}/staging/previous.env"
real rollback-v050 rollback
[[ ${RC} == 0 ]] && ok "rollback a ${OLD_NAME} sale con 0" || bad "rollback a ${OLD_NAME} salió con ${RC}: $(< "${W}/out/rollback-v050.txt")"
[[ $(running_digest staging) == "${OLD_IMAGE##*@}" ]] && real_ready && ok "${OLD_NAME} arranca con la base que dejó la versión actual y responde" || bad "${OLD_NAME} no quedó respondiendo"

real stack-2 "${STACK_DEPLOY[@]}"
[[ ${RC} == 0 && $(running_digest staging) == "${STACK_DIGEST}" ]] && real_ready && ok "y se vuelve a la imagen de la pila" || bad "volver a la imagen de la pila salió con ${RC}: $(< "${W}/out/stack-2.txt")"
[[ $(state_of staging OPSWATCH_IMAGE previous.env) == "${OLD_IMAGE}" ]] && ok "previous.env guarda ${OLD_NAME}" || bad "previous.env no guarda ${OLD_NAME}"

check_begin "imágenes reales: con una migración futura (V999) en el historial de Flyway"
V999_INSERTED=1
insert_v999() {
  docker exec -i "$(container_of staging postgres)" psql -X -q -v ON_ERROR_STOP=1 -U opswatch -d opswatch -c \
    "INSERT INTO flyway_schema_history (installed_rank, version, description, type, script, checksum, installed_by, execution_time, success)
     SELECT max(installed_rank) + 1, '999', 'future migration of the deploy check', 'SQL', 'V999__future.sql', 0, 'opswatch', 0, true FROM flyway_schema_history"
}
delete_v999() {
  docker exec -i "$(container_of staging postgres)" psql -X -q -U opswatch -d opswatch -c "DELETE FROM flyway_schema_history WHERE version = '999'" > /dev/null 2>&1
}
insert_v999 && ok "la fila V999 está en flyway_schema_history" || bad "no se pudo insertar la fila V999"
real rollback-v999 rollback
[[ ${RC} == 0 ]] && ok "rollback a ${OLD_NAME} con V999 sale con 0" || bad "rollback a ${OLD_NAME} con V999 salió con ${RC}: $(< "${W}/out/rollback-v999.txt")"
[[ $(running_digest staging) == "${OLD_IMAGE##*@}" ]] && real_ready && ok "${OLD_NAME} arranca con una migración futura en la base y responde" || bad "${OLD_NAME} no arrancó con V999"
real stack-3 "${STACK_DEPLOY[@]}"
[[ ${RC} == 0 && $(running_digest staging) == "${STACK_DIGEST}" ]] && real_ready && ok "la imagen de la pila arranca con V999 y responde" || bad "la imagen de la pila con V999 salió con ${RC}: $(< "${W}/out/stack-3.txt")"
delete_v999
V999_INSERTED=0
[[ $(docker exec -i "$(container_of staging postgres)" psql -X -q -A -t -U opswatch -d opswatch -c "SELECT count(*) FROM flyway_schema_history WHERE version = '999'") == 0 ]] \
  && ok "la fila V999 se quitó" || bad "la fila V999 sigue en la base"

wait "${prod2_pid}" 2> /dev/null
bg_pids=()
cat "${PROD2_OUT}"
checks_failed=$((checks_failed + $(grep -c '^  FAIL' "${PROD2_OUT}")))

# ------------------------------------------------------------------ lo que dijo deploy.sh

check_begin "La salida de deploy.sh (la que verían los registros de Actions) y su registro"
leaks=0
secrets=("$(< "${ETC}/prod/secrets/spring.datasource.password")" "$(< "${ETC}/staging/secrets/spring.datasource.password")" "${STAGING_KEY}")
for out in "${W}"/out/*.txt; do
  # Solo lo que dice deploy.sh: restore.sh (que se prueba con el candado) escribe lo suyo
  [[ ${out##*/} != restore-* ]] || continue
  grep -q 'FAKE-APP-LOG' "${out}" && { bad "la salida ${out##*/} lleva el registro de la aplicación"; leaks=1; }
  grep -qE '(^|[^0-9.])([0-9]{1,3}\.){3}[0-9]{1,3}([^0-9.]|$)' "${out}" && { bad "la salida ${out##*/} lleva una IP: $(grep -E '([0-9]{1,3}\.){3}[0-9]{1,3}' "${out}" | head -n 1)"; leaks=1; }
  for secret in "${secrets[@]}"; do
    grep -qF -- "${secret}" "${out}" && { bad "la salida ${out##*/} lleva un secreto"; leaks=1; }
  done
  grep -qE 'Network opswatch|Container opswatch|Pulling|Creating|Started|Waiting|Healthy' "${out}" && { bad "la salida ${out##*/} lleva la salida de Docker Compose"; leaks=1; }
done
((leaks == 0)) && ok "ninguna salida lleva registros de la aplicación, secretos, IP ni la salida de Docker" || true
modes=$(stat -c %a "${LOGS}"/*.log | sort -u | tr '\n' ' ')
[[ ${modes} == "600 " ]] && ok "los ficheros de detalle son 0600" || bad "los ficheros de detalle tienen permisos ${modes}"
second_changed() {
  [[ $(date +%s) != "$1" ]]
}
# Retención: con 24 ficheros de detalle viejos de más, una sola petición que abre el suyo (el firewall roto la rechaza con 13)
# deja los 20 últimos y borra los más viejos
for n in $(seq 0 23); do
  old=$(printf '%s/deploy-staging-20200101T0000%02dZ.log' "${LOGS}" "${n}")
  (umask 077 && echo "viejo" > "${old}")
done
EXTRA_ENV=(PATH="${W}/shim:${PATH}")
dep retention staging 1.0.1 "${DIGEST[g1]}"
EXTRA_ENV=()
count=$(ls "${LOGS}"/deploy-staging-*.log | wc -l)
[[ ${count} == 20 && ! -e ${LOGS}/deploy-staging-20200101T000000Z.log && -e $(last_log staging) ]] \
  && ok "staging: con 24 ficheros viejos de más y una petición, quedan los 20 últimos y los más viejos se borraron" || bad "staging: ${count} ficheros de detalle (se esperaban 20)"
count=$(ls "${LOGS}"/deploy-prod-*.log | wc -l)
((count > 0 && count <= 20)) && ok "prod: ${count} ficheros de detalle" || bad "prod: ${count} ficheros de detalle"
if command -v journalctl > /dev/null; then
  journal=$(journalctl -t opswatch-deploy --no-pager -n 400 2> /dev/null)
  [[ ${journal} == *"entorno=staging petición=deploy"*"salida=0"* && ${journal} == *"salida=10"* && ${journal} == *"salida=11"* && ${journal} == *"salida=13"* ]] \
    && ok "el journal tiene cada petición, también las rechazadas (opswatch-deploy)" || bad "el journal no tiene todas las peticiones: $(echo "${journal}" | tail -n 3)"
else
  bad "no hay journalctl para mirar el registro de peticiones"
fi

finish
