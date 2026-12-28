#!/usr/bin/env bash
# deploy-check: alone
# OpsWatch no agota CPU, memoria ni disco del servidor compartido (OW-063):
#   - los topes están puestos, en el compose y en los contenedores que corren: CPU (producción 1 y 0,5; staging 0,5 y 0,25),
#     procesos, `oom_score_adj` positivo (si el kernel se queda sin memoria, mata antes a OpsWatch que a un vecino), `restart:
#     "no"`, memoria, ningún puerto publicado y la IP fija de la aplicación con su gateway. Cada uno, también en rojo: sin él, la
#     misma comprobación falla;
#   - tras tres despliegues buenos de staging quedan en el servidor las imágenes de la aplicación de la actual y la de la anterior, y
#     no la primera; las de otros repositorios no se tocan; sin la limpieza de deploy.sh, las tres siguen ahí (en rojo).
# Los despliegues usan la aplicación falsa y su registro de pruebas: cambian la imagen de staging, y al salir la dejan como estaba.
# Por eso corre solo. Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0. Las funciones que llaman
# wait_for o el trap (SC2317 en shellcheck antiguos, SC2329 en los nuevos) no están sin usar, y los listados de imágenes son de
# nombres sin espacios (SC2012)
# shellcheck disable=SC2015,SC2317,SC2329,SC2012
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

W=${STATE}/limits-check
BIN=${PREFIX}/bin
mkdir -p "${W}/out" "${W}/logs"
REPO_A=${TEST_REGISTRY:-127.0.0.1:15000}/fake-limits
REPO_B=${TEST_REGISTRY:-127.0.0.1:15000}/fake-limits-red
OTHER_TAG=ow-limits-other:keep
ORIG_IMAGE_ENV=${W}/staging.image.env.orig
bg_pids=()
restore_needed=0

cleanup() {
  local pid
  for pid in "${bg_pids[@]}"; do
    kill "${pid}" 2> /dev/null
  done
  rm -f "${BIN}"/deploy-sin-*.sh
  if ((restore_needed)); then
    rm -f "${PREFIX}/staging/previous.env" "${PREFIX}/staging/deploying.env" "${PREFIX}/staging"/*.new
    cp -p "${ORIG_IMAGE_ENV}" "${PREFIX}/staging/image.env"
    dc staging up -d --wait --wait-timeout 150 > "${W}/out/restore-staging.log" 2>&1
  fi
  local ref
  for ref in $(docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -E "^(${REPO_A}|${REPO_B}):" || true); do
    docker image rm "${ref}" > /dev/null 2>&1
  done
  for ref in $(docker image ls --digests --format '{{.Repository}}@{{.Digest}}' | grep -E "^(${REPO_A}|${REPO_B})@sha256" || true); do
    docker image rm "${ref}" > /dev/null 2>&1
  done
  docker image rm "${OTHER_TAG}" > /dev/null 2>&1
  true
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# El registro de pruebas: `egress.sh` reinicia Docker y no lo levantaba, y los despliegues de abajo suben imágenes a él
dc_registry up -d --wait --wait-timeout 60 > "${W}/out/registry.log" 2>&1

# ---------------------------------------------------------------- los topes

# Lo que el compose de un entorno tiene que decir, sobre su `docker compose config` en JSON: <json> <app cpus> <db cpus> <IP de la app>.
# Sale con 0 si se cumple todo; si no, deja en LIMITS_WHY el primer motivo
limits_ok() {
  local json=$1 app_cpus=$2 db_cpus=$3 app_ip=$4 service
  LIMITS_WHY=""
  jq -e --argjson want "${app_cpus}" '.services.app.cpus == $want' <<< "${json}" > /dev/null 2>&1 || { LIMITS_WHY="la aplicación no tiene cpus: ${app_cpus}"; return 1; }
  jq -e --argjson want "${db_cpus}" '.services.postgres.cpus == $want' <<< "${json}" > /dev/null 2>&1 || { LIMITS_WHY="PostgreSQL no tiene cpus: ${db_cpus}"; return 1; }
  for service in app postgres; do
    jq -e --arg s "${service}" '.services[$s].pids_limit > 0' <<< "${json}" > /dev/null 2>&1 || { LIMITS_WHY="${service} sin pids_limit"; return 1; }
    jq -e --arg s "${service}" '.services[$s].oom_score_adj > 0' <<< "${json}" > /dev/null 2>&1 || { LIMITS_WHY="${service} sin oom_score_adj positivo"; return 1; }
    jq -e --arg s "${service}" '.services[$s].restart == "no"' <<< "${json}" > /dev/null 2>&1 || { LIMITS_WHY="${service} no es restart: \"no\""; return 1; }
    jq -e --arg s "${service}" '.services[$s].mem_limit != null' <<< "${json}" > /dev/null 2>&1 || { LIMITS_WHY="${service} sin límite de memoria"; return 1; }
    jq -e --arg s "${service}" '.services[$s].memswap_limit != null and .services[$s].memswap_limit == .services[$s].mem_limit' <<< "${json}" > /dev/null 2>&1 \
      || { LIMITS_WHY="${service} sin memswap_limit igual a la memoria: usaría el swap de todo el servidor"; return 1; }
    jq -e --arg s "${service}" '(.services[$s].ports // []) | length == 0' <<< "${json}" > /dev/null 2>&1 || { LIMITS_WHY="${service} publica puertos"; return 1; }
  done
  jq -e --arg ip "${app_ip}" '.services.app.networks.edge.ipv4_address == $ip' <<< "${json}" > /dev/null 2>&1 || { LIMITS_WHY="la aplicación no tiene la IP fija ${app_ip}"; return 1; }
  jq -e --arg ip "${app_ip%.2}.1" '.networks.edge.ipam.config[0].gateway == $ip' <<< "${json}" > /dev/null 2>&1 || { LIMITS_WHY="la red edge no declara el gateway ${app_ip%.2}.1"; return 1; }
  return 0
}

check_begin "Los topes de CPU, procesos y memoria, y el oom_score_adj: en el compose"
declare -A APP_CPUS=([prod]=1 [staging]=0.5)
declare -A DB_CPUS=([prod]=0.5 [staging]=0.25)
declare -A APP_IP=([prod]=172.30.61.2 [staging]=172.30.62.2)
for environment in prod staging; do
  json=$(dc "${environment}" config --format json 2> "${W}/out/config-${environment}.err")
  if limits_ok "${json}" "${APP_CPUS[${environment}]}" "${DB_CPUS[${environment}]}" "${APP_IP[${environment}]}"; then
    ok "${environment}: aplicación ${APP_CPUS[${environment}]} CPU y PostgreSQL ${DB_CPUS[${environment}]}, pids_limit, oom_score_adj positivo, restart \"no\", memoria, sin puertos, IP ${APP_IP[${environment}]}"
  else
    bad "${environment}: ${LIMITS_WHY}"
  fi
  [[ $(jq -r '.services.app.environment.SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES' <<< "${json}") == "${APP_IP[${environment}]%.2}.1/32" ]] \
    && ok "${environment}: el único proxy de confianza es el gateway ${APP_IP[${environment}]%.2}.1/32" || bad "${environment}: el proxy de confianza no es el gateway"
  [[ $(jq -r '.services.app.oom_score_adj > .services.postgres.oom_score_adj' <<< "${json}") == true ]] \
    && ok "${environment}: la aplicación muere antes que la base si falta memoria (oom_score_adj mayor)" || bad "${environment}: la base muere antes que la aplicación"
done
# En rojo: cada control quitado, y la misma comprobación falla
json=$(dc staging config --format json 2> /dev/null)
red() {
  local description=$1 filter=$2 mutated
  mutated=$(jq "${filter}" <<< "${json}")
  if limits_ok "${mutated}" 0.5 0.25 172.30.62.2; then
    bad "sin ${description}, la comprobación sigue pasando: no discrimina"
  else
    ok "en rojo: sin ${description}, la comprobación falla (${LIMITS_WHY})"
  fi
}
red "los cpus de la aplicación" 'del(.services.app.cpus)'
red "los cpus de PostgreSQL" 'del(.services.postgres.cpus)'
red "el pids_limit" 'del(.services.app.pids_limit)'
red "el oom_score_adj" '.services.postgres.oom_score_adj = 0'
red "restart: \"no\"" '.services.app.restart = "unless-stopped"'
red "el tope de memoria" 'del(.services.app.mem_limit)'
red "memswap_limit igual a la memoria" 'del(.services.postgres.memswap_limit)'
red "la IP fija" 'del(.services.app.networks.edge.ipv4_address)'
red "el gateway explícito" 'del(.networks.edge.ipam.config[0].gateway)'
red "el ningún-puerto-publicado" '.services.app.ports = [{"target": 8080, "published": "8080"}]'

check_begin "Los topes en los contenedores que corren"
for environment in prod staging; do
  for service in app postgres; do
    container=$(container_of "${environment}" "${service}")
    nano=$(docker inspect -f '{{.HostConfig.NanoCpus}}' "${container}")
    want=$(jq -n --argjson c "$([[ ${service} == app ]] && echo "${APP_CPUS[${environment}]}" || echo "${DB_CPUS[${environment}]}")" '$c * 1000000000 | floor')
    [[ ${nano} == "${want}" ]] && ok "${environment}/${service}: ${want} NanoCpus" || bad "${environment}/${service}: NanoCpus ${nano}, esperaba ${want}"
    pids=$(docker inspect -f '{{.HostConfig.PidsLimit}}' "${container}")
    [[ ${pids} =~ ^[0-9]+$ && ${pids} -gt 0 ]] && ok "${environment}/${service}: pids_limit ${pids}" || bad "${environment}/${service}: sin tope de procesos (${pids})"
    oom=$(docker inspect -f '{{.HostConfig.OomScoreAdj}}' "${container}")
    ((oom > 0)) && ok "${environment}/${service}: oom_score_adj ${oom}" || bad "${environment}/${service}: oom_score_adj ${oom}"
    # Lo que ve el kernel de verdad
    pid=$(docker inspect -f '{{.State.Pid}}' "${container}")
    [[ $(< "/proc/${pid}/oom_score_adj") == "${oom}" ]] && ok "${environment}/${service}: el proceso tiene el oom_score_adj en /proc" || bad "${environment}/${service}: /proc no dice ${oom}"
    [[ $(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "${container}") == no ]] && ok "${environment}/${service}: restart no" || bad "${environment}/${service}: política de reinicio $(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "${container}")"
    memory=$(docker inspect -f '{{.HostConfig.Memory}}' "${container}")
    ((memory > 0)) && ok "${environment}/${service}: memoria limitada a $((memory / 1048576)) MiB" || bad "${environment}/${service}: sin tope de memoria"
    swap_total=$(docker inspect -f '{{.HostConfig.MemorySwap}}' "${container}")
    [[ ${swap_total} == "${memory}" ]] \
      && ok "${environment}/${service}: memoria más swap igual a la memoria: no usa el swap del servidor" \
      || bad "${environment}/${service}: MemorySwap ${swap_total} y Memory ${memory}"
  done
  [[ $(app_ip_of "${environment}") == "${APP_IP[${environment}]}" ]] && ok "${environment}: la aplicación tiene la IP ${APP_IP[${environment}]}" || bad "${environment}: la aplicación tiene otra IP: $(app_ip_of "${environment}")"
done
[[ $(< "/proc/$(docker inspect -f '{{.State.Pid}}' "$(container_of prod app)")/oom_score_adj") -gt $(< /proc/self/oom_score_adj) ]] \
  && ok "la aplicación de producción tiene mayor oom_score_adj que un proceso normal: el kernel la mata antes que a un vecino" || bad "el oom_score_adj de la aplicación no supera al de un proceso normal"

# ---------------------------------------------------------------- las imágenes viejas

check_begin "Imágenes viejas: tras tres despliegues quedan la actual y la anterior"
HASH=$(< "${PREFIX}/deploy.sha256")
cp -p "${PREFIX}/staging/image.env" "${ORIG_IMAGE_ENV}"
rm -f "${PREFIX}/staging/previous.env" "${PREFIX}/staging/deploying.env"
restore_needed=1

build_fake() {
  local repo=$1 tag=$2 version=$3
  docker build -q --build-arg "FAKE_VERSION=${version}" -t "${repo}:${tag}" "${TESTDIR}/fake-app" > /dev/null \
    && docker push -q "${repo}:${tag}" > /dev/null \
    && docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "${repo}:${tag}" | sed -n "s|^${repo}@||p" | sed -n 1p > "${W}/digest-${tag}-${repo##*/}"
}
declare -A DIGEST
for repo in "${REPO_A}" "${REPO_B}"; do
  name=${repo##*/}
  for spec in "t1 1.7.1" "t2 1.7.2" "t3 1.7.3"; do
    # shellcheck disable=SC2086  # Dos palabras
    set -- ${spec}
    (build_fake "${repo}" "$1" "$2" > "${W}/out/build-$1-${name}.log" 2>&1 || echo fallo > "${W}/out/build-$1-${name}.fail") &
    bg_pids+=($!)
  done
done
wait
for repo in "${REPO_A}" "${REPO_B}"; do
  name=${repo##*/}
  for tag in t1 t2 t3; do
    [[ -s ${W}/digest-${tag}-${name} ]] || { bad "no se pudo construir y subir ${repo}:${tag}: $(cat "${W}/out/build-${tag}-${name}.log" 2> /dev/null)"; finish; }
    DIGEST[${name}:${tag}]=$(< "${W}/digest-${tag}-${name}")
    # Fuera del equipo: el despliegue la baja del registro, como en el servidor
    docker rmi "${repo}:${tag}" > /dev/null 2>&1
    docker rmi "${repo}@${DIGEST[${name}:${tag}]}" > /dev/null 2>&1
  done
done
ok "seis imágenes falsas en el registro de pruebas (tres por repositorio) y ninguna en local"

# Una imagen de otro repositorio, la misma de la pila con otro nombre: no es de OpsWatch y no se mira
docker tag "${OPSWATCH_IMAGE}" "${OTHER_TAG}"

deploy_with() {
  local script=$1 repo=$2 tag=$3 version=$4 name
  name=${repo##*/}
  RC=0
  env -u OPSWATCH_IMAGE OPSWATCH_IMAGE_REPO="${repo}" OPSWATCH_LOGS="${W}/logs" OPSWATCH_DEPLOY_TIMEOUT=60 \
    OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/staging.test.env" \
    bash "${script}" staging deploy "${version}" "${DIGEST[${name}:${tag}]}" "${HASH}" > "${W}/out/deploy-${tag}-${name}.txt" 2>&1 || RC=$?
}
images_of() {
  docker image ls --digests --no-trunc --format '{{.Repository}} {{.Digest}}' | awk -v repo="$1" '$1 == repo && $2 ~ /^sha256:/ { print $2 }' | LC_ALL=C sort
}

for tag_version in "t1 1.7.1" "t2 1.7.2" "t3 1.7.3"; do
  # shellcheck disable=SC2086
  set -- ${tag_version}
  deploy_with "${BIN}/deploy.sh" "${REPO_A}" "$1" "$2"
  [[ ${RC} -eq 0 ]] && ok "despliegue de la ${2} (staging): sale con 0" || { bad "la ${2} salió con ${RC}: $(< "${W}/out/deploy-$1-fake-limits.txt")"; finish; }
  echo "$(images_of "${REPO_A}" | wc -l) imágenes de ${REPO_A##*/} tras la ${2}" >> "${W}/out/counts.txt"
done
remaining=$(images_of "${REPO_A}")
current=$(sed -n 's/^OPSWATCH_IMAGE=.*@//p' "${PREFIX}/staging/image.env")
previous=$(sed -n 's/^OPSWATCH_IMAGE=.*@//p' "${PREFIX}/staging/previous.env")
[[ $(wc -l <<< "${remaining}") -eq 2 ]] && ok "tras tres despliegues quedan dos imágenes de la aplicación ($(tr '\n' ' ' < "${W}/out/counts.txt" | sed 's/ \+$//'))" || bad "quedan $(wc -l <<< "${remaining}") imágenes: $(tr '\n' ' ' <<< "${remaining}")"
[[ ${current} == "${DIGEST[fake-limits:t3]}" && ${previous} == "${DIGEST[fake-limits:t2]}" ]] && ok "image.env es la 1.7.3 y previous.env la 1.7.2" || bad "estado: actual ${current:0:19}, anterior ${previous:0:19}"
[[ ${remaining} == "$(printf '%s\n%s\n' "${DIGEST[fake-limits:t2]}" "${DIGEST[fake-limits:t3]}" | LC_ALL=C sort)" ]] \
  && ok "y son la actual y la anterior" || bad "las que quedan no son la actual y la anterior"
docker image inspect "${REPO_A}@${DIGEST[fake-limits:t1]}" > /dev/null 2>&1 && bad "la primera sigue en el servidor" || ok "la primera (1.7.1) se borró"
docker image inspect "${OTHER_TAG}" > /dev/null 2>&1 && ok "la imagen de otro repositorio no se tocó" || bad "se borró una imagen que no es de OpsWatch"
docker image inspect "${OPSWATCH_IMAGE}" > /dev/null 2>&1 && ok "ni la de la pila de pruebas" || bad "se borró la imagen de la pila"
grep -q 'borrada' "${W}"/logs/deploy-staging-*.log && ok "el detalle del borrado queda en el fichero del servidor, no en la salida" || bad "no hay rastro del borrado en el detalle"
grep -q 'borrada' "${W}/out/deploy-t3-fake-limits.txt" && bad "la salida de SSH habla del borrado de imágenes" || ok "la salida (la de SSH, pública) no lo cuenta"

# En rojo: sin la limpieza de deploy.sh, las tres siguen en el servidor
sed 's/^      prune_images || true$/      :/' "${BIN}/deploy.sh" > "${BIN}/deploy-sin-limpieza.sh"
if cmp -s "${BIN}/deploy.sh" "${BIN}/deploy-sin-limpieza.sh"; then
  bad "la copia sin limpieza es igual a deploy.sh: la prueba en rojo no probaría nada"
else
  rm -f "${PREFIX}/staging/previous.env"
  for tag_version in "t1 1.7.1" "t2 1.7.2" "t3 1.7.3"; do
    # shellcheck disable=SC2086
    set -- ${tag_version}
    deploy_with "${BIN}/deploy-sin-limpieza.sh" "${REPO_B}" "$1" "$2"
    [[ ${RC} -eq 0 ]] || { bad "sin limpieza, la ${2} salió con ${RC}: $(< "${W}/out/deploy-$1-fake-limits-red.txt")"; finish; }
  done
  [[ $(images_of "${REPO_B}" | wc -l) -eq 3 ]] && ok "en rojo: sin la limpieza quedan las tres imágenes: la prueba de arriba discrimina" || bad "sin la limpieza quedan $(images_of "${REPO_B}" | wc -l) imágenes, no tres"
fi

# Un fallo al borrar no hace fallar el despliegue: un docker de pega que no borra imágenes
mkdir -p "${W}/shim"
real_docker=$(command -v docker)
cat > "${W}/shim/docker" << EOF
#!/usr/bin/env bash
if [[ \$1 == image && \$2 == rm ]]; then
  echo "Error response from daemon: simulado" >&2
  exit 1
fi
exec ${real_docker} "\$@"
EOF
chmod 0755 "${W}/shim/docker"
for tag in t1 t2 t3; do
  docker pull -q "${REPO_A}@${DIGEST[fake-limits:${tag}]}" > /dev/null 2>&1
done
rm -f "${PREFIX}/staging/previous.env"
RC=0
env -u OPSWATCH_IMAGE PATH="${W}/shim:${PATH}" OPSWATCH_IMAGE_REPO="${REPO_A}" OPSWATCH_LOGS="${W}/logs" OPSWATCH_DEPLOY_TIMEOUT=60 \
  OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/staging.test.env" \
  bash "${BIN}/deploy.sh" staging deploy 1.7.1 "${DIGEST[fake-limits:t1]}" "${HASH}" > "${W}/out/deploy-fail-rm.txt" 2>&1 || RC=$?
[[ ${RC} -eq 0 ]] && ok "si borrar una imagen falla, el despliegue sale con 0 igualmente" || bad "un fallo al borrar hizo fallar el despliegue (${RC}): $(< "${W}/out/deploy-fail-rm.txt")"
grep -q 'no se pudo borrar' "${W}"/logs/deploy-staging-*.log && ok "y el fallo queda en el detalle del servidor" || bad "el fallo al borrar no quedó anotado"

# ---------------------------------------------------------------- el otro entorno desplegando

check_begin "Con el otro entorno desplegando no se limpian imágenes"
# La imagen que baja un despliegue de producción puede estar ya en el servidor sin estar todavía en su image.env: la limpieza
# de staging no la ve entre las que se quedan, y la borraría. Con el candado de producción cogido, no limpia y lo anota
PROD_LOCK=${OPSWATCH_BACKUPS}/prod/.deploy.lock
holder_pid=""
hold_prod() {
  ( exec 8> "${PROD_LOCK}"; flock 8; exec sleep 600 ) &
  holder_pid=$!
  bg_pids+=("${holder_pid}")
  holding() { ! flock -n 7 7> "${PROD_LOCK}"; }
  wait_for 10 holding
}
release_prod() {
  kill "${holder_pid}" 2> /dev/null
  wait "${holder_pid}" 2> /dev/null
  holder_pid=""
}
has_image() { images_of "${REPO_A}" | grep -qxF "${DIGEST[fake-limits:$1]}"; }
pull_image() { docker pull -q "${REPO_A}@${DIGEST[fake-limits:$1]}" > /dev/null 2>&1; }
rm -f "${PREFIX}/staging/previous.env"
deploy_with "${BIN}/deploy.sh" "${REPO_A}" t1 1.7.1
[[ ${RC} -eq 0 ]] && ok "punto de partida: staging con la 1.7.1" || { bad "la 1.7.1 salió con ${RC}: $(< "${W}/out/deploy-t1-fake-limits.txt")"; finish; }
pull_image t2
pull_image t3
hold_prod \
  && ok "otro proceso tiene el candado de producción (como un despliegue en curso)" \
  || bad "no se pudo tomar el candado de producción"
deploy_with "${BIN}/deploy.sh" "${REPO_A}" t2 1.7.2
[[ ${RC} -eq 0 ]] \
  && ok "con el candado de producción cogido, el despliegue de staging sale con 0" \
  || bad "el despliegue salió con ${RC}: $(< "${W}/out/deploy-t2-fake-limits.txt")"
has_image t3 \
  && ok "no borró la imagen que sobraba (la 1.7.3): podría ser la de producción" \
  || bad "borró una imagen con el otro entorno desplegando"
grep -q 'no se limpian imágenes' "${W}"/logs/deploy-staging-*.log \
  && ok "y lo anota en el detalle del servidor" \
  || bad "no anota que se saltó la limpieza"
grep -q 'no se limpian imágenes' "${W}/out/deploy-t2-fake-limits.txt" && bad "la salida de SSH habla de la limpieza" || ok "la salida (la de SSH, pública) no lo cuenta"
release_prod
# Con el candado libre sí limpia, y el candado de producción no queda retenido
deploy_with "${BIN}/deploy.sh" "${REPO_A}" t3 1.7.3
[[ ${RC} -eq 0 ]] \
  && ok "con el candado libre, el siguiente despliegue sale con 0" \
  || bad "el despliegue salió con ${RC}: $(< "${W}/out/deploy-t3-fake-limits.txt")"
has_image t1 && bad "con el candado libre no se borró la 1.7.1" || ok "con el candado libre, la 1.7.1 (ni la actual ni la anterior) se borró"
free_lock() { flock -n 7 7> "${PROD_LOCK}"; }
free_lock \
  && ok "la limpieza no deja retenido el candado de producción" \
  || bad "el candado de producción sigue cogido tras el despliegue"
# En rojo: sin la comprobación, borra con el otro entorno desplegando
sed 's/^    if ! { exec 7> .*$/    if false; then/' "${BIN}/deploy.sh" > "${BIN}/deploy-sin-candado-otro.sh"
if cmp -s "${BIN}/deploy.sh" "${BIN}/deploy-sin-candado-otro.sh"; then
  bad "la copia sin la comprobación del candado es igual a deploy.sh"
else
  pull_image t1
  hold_prod || bad "no se pudo tomar el candado de producción"
  deploy_with "${BIN}/deploy-sin-candado-otro.sh" "${REPO_A}" t2 1.7.2
  has_image t1 && bad "sin la comprobación tampoco se borró la 1.7.1: la prueba no probaría nada ($(< "${W}/out/deploy-t2-fake-limits.txt"))" \
    || ok "sin la comprobación, borra la imagen aunque el otro entorno esté desplegando: la prueba de arriba discrimina"
  release_prod
fi

finish
