#!/usr/bin/env bash
# deploy-check: alone
# El vigilante de cada entorno (OW-063, deploy/bin/supervise.sh): con `restart: "no"` Docker no levanta OpsWatch, y quien lo hace es
# `supervise.sh ensure`, que antes comprueba el firewall de salida. Se prueba sobre staging (producción es el testigo: nada de lo
# que se hace aquí la toca):
#   - con todo en marcha no dice nada y es barato: una consulta de contenedores, una de redes y un `iptables -S`, sin recorrer las
#     reglas una a una (con la huella de la última comprobación; sin ella, las recorre);
#   - la aplicación caída, o solo la base, se levanta; tras reiniciar Docker no queda nada en marcha y `ensure` lo levanta;
#   - una marca de «parado a propósito» (`stop`): para el entorno, el vigilante y `deploy.sh` (13, tanto `deploy` como
#     `rollback`) no lo levantan, y `start` lo devuelve;
#   - con el candado de un despliegue tomado, o sin image.env, no hace nada;
#   - con Docker parado a propósito (`systemctl stop docker`, y `docker.socket` escuchando) no lo arranca ni toca nada;
#   - las unidades de verdad, activadas como dice el runbook (`systemctl link` y `enable --now …@staging.timer`): con la aplicación
#     caída, el timer la levanta sin que nadie llame al script, y cada línea sale una sola vez en el journal;
#   - un firewall que se quitó se vuelve a aplicar; uno que no se puede aplicar (una regla ajena delante de DOCKER-USER en FORWARD)
#     para los contenedores del entorno y sale con 1; Docker que no responde sale con 1 sin tocar nada.
# Cada control, también en rojo: una copia del script SIN ese control hace justo lo que no debe, y la comprobación lo ve. Va solo:
# mata contenedores, para y reinicia Docker y pone una regla ajena en FORWARD. Termina, aunque se corte, con la pila arriba y sin marcas.
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0. Las funciones que llaman wait_for o el trap
# (SC2317 en shellcheck antiguos, SC2329 en los nuevos) no están sin usar
# shellcheck disable=SC2015,SC2317,SC2329,SC2016
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

W=${STATE}/supervise-check
BIN=${PREFIX}/bin
SUP=${BIN}/supervise.sh
UNDER=staging
WITNESS=prod
MARKER=${ETC}/${UNDER}/stopped
LOCK_FILE=${OPSWATCH_BACKUPS}/${UNDER}/.deploy.lock
FP=/run/opswatch-supervise-${UNDER}.fp
FIREWALL=${BIN}/egress-firewall.sh
mkdir -p "${W}/out" "${W}/shim"
holder_pid=""
image_env_moved=0
FOREIGN=(-p tcp --dport 65010 -j ACCEPT)
CHANGING=(-p tcp --dport 65012 -j ACCEPT)
RUN_UNITS=/run/systemd/system
UNIT_DROPIN=${RUN_UNITS}/opswatch-supervise@.service.d
units_on=0

# Quita lo que activa la sección de las unidades de verdad: el timer, los enlaces de `systemctl link --runtime` y el drop-in
units_off() {
  systemctl disable --runtime --now "opswatch-supervise@${UNDER}.timer" > /dev/null 2>&1
  systemctl stop "opswatch-supervise@${UNDER}.service" > /dev/null 2>&1
  rm -f "${RUN_UNITS}/timers.target.wants/opswatch-supervise@${UNDER}.timer" "${RUN_UNITS}/opswatch-supervise@.service" "${RUN_UNITS}/opswatch-supervise@.timer"
  rm -rf "${UNIT_DROPIN}"
  systemctl daemon-reload > /dev/null 2>&1
  systemctl reset-failed "opswatch-supervise@${UNDER}.service" "opswatch-supervise@${UNDER}.timer" > /dev/null 2>&1
  units_on=0
}

cleanup() {
  ((units_on == 0)) || units_off
  ENS_ENV=()
  [[ -z ${holder_pid} ]] || kill "${holder_pid}" 2> /dev/null
  iptables -w -D FORWARD "${FOREIGN[@]}" 2> /dev/null
  while iptables -w 10 -D INPUT "${CHANGING[@]}" 2> /dev/null; do :; done
  rm -f "${MARKER}" "${BIN}"/supervise-sin-*.sh "${BIN}"/deploy-sin-*.sh
  if ((image_env_moved)); then
    mv -f "${PREFIX}/${UNDER}/image.env.guardada" "${PREFIX}/${UNDER}/image.env"
  fi
  systemctl is-active --quiet docker.service || systemctl start docker > /dev/null 2>&1
  "${FIREWALL}" apply > /dev/null 2>&1
  ens cleanup-staging "${UNDER}"
  ens cleanup-prod "${WITNESS}"
  dc_mailpit up -d --wait --wait-timeout 60 > /dev/null 2>&1
  dc_registry up -d --wait --wait-timeout 60 > /dev/null 2>&1
  rm -f "${FP}"
  true
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# ens <nombre> <entorno> [script]: el vigilante con los ficheros de las pruebas. La salida queda en out/<nombre>.txt y el código en
# ENS_RC. ENS_ENV añade variables (un PATH con un docker o un iptables de pega, el tiempo de espera de `up`…)
ENS_ENV=()
ens() {
  local name=$1 environment=$2 script=${3:-${SUP}}
  ENS_RC=0
  env OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/${environment}.test.env" \
    "${ENS_ENV[@]}" bash "${script}" ensure "${environment}" > "${W}/out/${name}.txt" 2>&1 || ENS_RC=$?
}

sup() {
  local name=$1 action=$2 environment=$3
  ENS_RC=0
  env OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/${environment}.test.env" \
    bash "${SUP}" "${action}" "${environment}" > "${W}/out/${name}.txt" 2>&1 || ENS_RC=$?
}

# Contenedores del proyecto de un entorno, en marcha (de un servicio, o de todos)
running_of() {
  local filter=()
  [[ -z ${2-} ]] || filter=(--filter "label=com.docker.compose.service=$2")
  docker ps -q --filter "label=com.docker.compose.project=opswatch-$1" "${filter[@]}" --filter status=running
}
none_running() {
  [[ -z $(running_of "$1") ]]
}
both_healthy() {
  local service
  for service in app postgres; do
    [[ $(docker inspect -f '{{.State.Health.Status}}' "$(container_of "$1" "${service}")" 2> /dev/null) == healthy ]] || return 1
  done
}
# Las horas de arranque de un entorno, para ver que no se tocó
started_at() {
  docker inspect -f '{{.Name}} {{.State.StartedAt}}' "$(container_of "$1" app)" "$(container_of "$1" postgres)" 2> /dev/null
}
docker_up() { docker info > /dev/null 2>&1; }

# Una copia del vigilante sin un control: mutate <nombre> <expresión de sed que lo quita>
mutate() {
  local name=$1 expression=$2
  sed "${expression}" "${SUP}" > "${BIN}/supervise-sin-${name}.sh"
  if cmp -s "${SUP}" "${BIN}/supervise-sin-${name}.sh"; then
    bad "la copia sin «${name}» es igual al vigilante: la prueba en rojo no probaría nada"
    return 1
  fi
}

check_begin "Punto de partida"
[[ -x ${SUP} ]] && ok "supervise.sh está instalado en la pila de pruebas" || { bad "falta ${SUP}"; finish; }
wait_for 120 both_healthy "${UNDER}" && wait_for 120 both_healthy "${WITNESS}" && ok "los dos entornos están en marcha y sanos" || { bad "la pila no está sana al empezar"; finish; }
witness_before=$(started_at "${WITNESS}")

# ---------------------------------------------------------------- con todo en marcha

check_begin "Con todo en marcha: no dice nada y cuesta casi nada"
ens quiet-1 "${UNDER}"
[[ ${ENS_RC} -eq 0 && ! -s ${W}/out/quiet-1.txt ]] && ok "ensure no dice nada y sale con 0 (primera vez: comprueba el firewall entero)" || bad "ensure con todo en marcha: ${ENS_RC}: $(< "${W}/out/quiet-1.txt")"
[[ -s ${FP} ]] && ok "queda la huella de la comprobación buena en ${FP}" || bad "no se escribió la huella del firewall"

# Un docker y un iptables de pega que cuentan las llamadas y delegan en los de verdad
for tool in docker iptables; do
  real=$(command -v "${tool}")
  cat > "${W}/shim/${tool}" << EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "${W}/calls-${tool}.log"
exec ${real} "\$@"
EOF
  chmod 0755 "${W}/shim/${tool}"
done
ENS_ENV=(PATH="${W}/shim:${PATH}")
: > "${W}/calls-docker.log"
: > "${W}/calls-iptables.log"
start=${EPOCHREALTIME/./}
ens cheap "${UNDER}"
elapsed_ms=$(((${EPOCHREALTIME/./} - start) / 1000))
docker_calls=$(wc -l < "${W}/calls-docker.log")
iptables_calls=$(wc -l < "${W}/calls-iptables.log")
[[ ${ENS_RC} -eq 0 && ! -s ${W}/out/cheap.txt ]] && ok "con la huella buena, otra vez en silencio y con 0" || bad "ensure (barato): ${ENS_RC}: $(< "${W}/out/cheap.txt")"
((docker_calls <= 2)) && ok "una vuelta con todo en marcha: ${docker_calls} llamadas a docker (los contenedores y las redes), ${elapsed_ms} ms" || bad "${docker_calls} llamadas a docker: $(< "${W}/calls-docker.log")"
((iptables_calls == 1)) && ok "una sola llamada a iptables (iptables -S): no recorre las reglas una a una" || bad "${iptables_calls} llamadas a iptables con la huella buena"
grep -q '^compose' "${W}/calls-docker.log" && bad "ensure llamó a docker compose con todo en marcha" || ok "ninguna llamada a docker compose"
# En rojo: sin la huella recorre cada regla, y el contador lo ve
rm -f "${FP}"
: > "${W}/calls-iptables.log"
ens costly "${UNDER}"
iptables_calls=$(wc -l < "${W}/calls-iptables.log")
((iptables_calls > 20)) && ok "sin la huella, ${iptables_calls} llamadas a iptables: el contador de arriba discrimina" || bad "sin la huella solo ${iptables_calls} llamadas a iptables: la comprobación de arriba no probaría nada"
ENS_ENV=()

# La huella solo se guarda si las reglas no cambiaron mientras se comprobaba: un firewall de pega que, tras un `check` bueno,
# añade una regla ajena al final de INPUT (no rompe `check`, pero cambia la huella)
check_begin "La huella no se guarda si las reglas cambian durante la comprobación"
cat > "${W}/firewall-cambia.sh" << EOF
#!/usr/bin/env bash
${FIREWALL} "\$@"
rc=\$?
[[ \$1 != check ]] || iptables -w 10 -A INPUT ${CHANGING[*]}
exit \${rc}
EOF
chmod 0755 "${W}/firewall-cambia.sh"
rm -f "${FP}"
ENS_ENV=(OPSWATCH_FIREWALL_SCRIPT="${W}/firewall-cambia.sh")
ens fp-cambia "${UNDER}"
ENS_ENV=()
[[ ${ENS_RC} -eq 0 && ! -e ${FP} ]] \
  && ok "las reglas cambiaron entre la huella de antes y la de después: ensure sale con 0 y no guarda la huella" \
  || bad "con las reglas cambiando: ${ENS_RC}, huella $(ls "${FP}" 2>&1): $(< "${W}/out/fp-cambia.txt")"
while iptables -w 10 -D INPUT "${CHANGING[@]}" 2> /dev/null; do :; done
ens fp-estable "${UNDER}"
[[ ${ENS_RC} -eq 0 && -s ${FP} ]] \
  && ok "sin cambios durante la comprobación, la huella sí se guarda" \
  || bad "sin cambios no se guardó la huella: ${ENS_RC}"
# En rojo: sin la comparación, se guarda una huella que ya no describe las reglas
if mutate huella 's/^  if \[\[ -n \${before} && \${before} == "\${after}" \]\]; then$/  if true; then/'; then
  rm -f "${FP}"
  ENS_ENV=(OPSWATCH_FIREWALL_SCRIPT="${W}/firewall-cambia.sh")
  ens sin-huella "${UNDER}" "${BIN}/supervise-sin-huella.sh"
  ENS_ENV=()
  [[ -s ${FP} ]] \
    && ok "sin la comparación se guarda la huella aunque las reglas cambiaran: la prueba de arriba discrimina" \
    || bad "sin la comparación tampoco se guardó: la prueba no probaría nada"
  while iptables -w 10 -D INPUT "${CHANGING[@]}" 2> /dev/null; do :; done
fi
rm -f "${BIN}"/supervise-sin-*.sh "${FP}"

# ---------------------------------------------------------------- caídas

check_begin "La aplicación caída se levanta"
docker kill "$(container_of "${UNDER}" app)" > /dev/null 2>&1
none_running_app() { [[ -z $(running_of "${UNDER}" app) ]]; }
none_running_app && ok "la aplicación de ${UNDER} está caída (restart: \"no\": Docker no la levanta)" || bad "la aplicación sigue en marcha tras el kill"
sleep 3
none_running_app && ok "pasados unos segundos sigue caída: nadie la levanta" || bad "algo levantó la aplicación por su cuenta"
ens app-down "${UNDER}"
[[ ${ENS_RC} -eq 0 && $(< "${W}/out/app-down.txt") == *"Falta algún contenedor"* ]] && ok "ensure la levanta y lo dice" || bad "ensure (app caída): ${ENS_RC}: $(< "${W}/out/app-down.txt")"
wait_for 150 both_healthy "${UNDER}" && ok "${UNDER} vuelve sano" || bad "${UNDER} no volvió sano"

check_begin "Solo la base caída: se levanta"
docker stop "$(container_of "${UNDER}" postgres)" > /dev/null 2>&1
[[ -z $(running_of "${UNDER}" postgres) ]] && ok "la base de ${UNDER} está parada" || bad "la base sigue en marcha"
ens db-down "${UNDER}"
[[ ${ENS_RC} -eq 0 ]] && ok "ensure sale con 0" || bad "ensure (base parada): ${ENS_RC}: $(< "${W}/out/db-down.txt")"
wait_for 150 both_healthy "${UNDER}" && ok "${UNDER} vuelve sano" || bad "${UNDER} no volvió sano tras levantar la base"

# ---------------------------------------------------------------- reinicio de Docker

check_begin "Tras reiniciar Docker no queda nada en marcha, y el vigilante lo levanta"
systemctl restart docker
wait_for 120 docker_up && ok "Docker volvió" || bad "Docker no volvió tras el reinicio"
none_running "${UNDER}" && none_running "${WITNESS}" && ok "ni staging ni producción arrancaron solos (restart: \"no\")" || bad "Docker levantó contenedores de OpsWatch por su cuenta"
"${FIREWALL}" check > /dev/null 2>&1 && ok "las reglas del firewall siguen puestas" || { "${FIREWALL}" apply > /dev/null 2>&1; ok "(las reglas se reaplicaron antes de seguir)"; }
(ens restart-staging "${UNDER}"; echo "${ENS_RC}" > "${W}/out/restart-staging.rc") &
restart_pid=$!
(ens restart-prod "${WITNESS}"; echo "${ENS_RC}" > "${W}/out/restart-prod.rc") &
wait "${restart_pid}" $!
[[ $(< "${W}/out/restart-staging.rc") -eq 0 && $(< "${W}/out/restart-prod.rc") -eq 0 ]] && ok "ensure sale con 0 en los dos entornos" || bad "ensure tras reiniciar Docker: $(< "${W}/out/restart-staging.txt") $(< "${W}/out/restart-prod.txt")"
wait_for 240 both_healthy "${UNDER}" && wait_for 240 both_healthy "${WITNESS}" && ok "los dos entornos vuelven sanos" || bad "alguno no volvió sano"
dc_mailpit up -d --wait --wait-timeout 60 > /dev/null 2>&1
dc_registry up -d --wait --wait-timeout 60 > /dev/null 2>&1
witness_before=$(started_at "${WITNESS}")

# ---------------------------------------------------------------- parado a propósito

check_begin "Parado a propósito: la marca"
sup stop-1 stop "${UNDER}"
[[ ${ENS_RC} -eq 0 ]] && ok "stop sale con 0" || bad "stop: ${ENS_RC}: $(< "${W}/out/stop-1.txt")"
[[ -e ${MARKER} ]] && ok "queda la marca ${MARKER#"${ETC}"/}" || bad "no se escribió la marca"
none_running "${UNDER}" && ok "los contenedores de ${UNDER} están parados" || bad "stop dejó contenedores en marcha"
[[ $(started_at "${WITNESS}") == "${witness_before}" ]] && both_healthy "${WITNESS}" && ok "producción no se tocó: mismos contenedores, sanos" || bad "stop tocó producción"
ens stopped "${UNDER}"
[[ ${ENS_RC} -eq 0 && ! -s ${W}/out/stopped.txt ]] && none_running "${UNDER}" && ok "ensure con la marca no levanta nada" || bad "ensure con la marca: ${ENS_RC}: $(< "${W}/out/stopped.txt")"
# deploy.sh y rollback salen con 13 sin tocar nada
HASH=$(< "${PREFIX}/deploy.sha256")
deploy_with_marker() {
  local name=$1
  shift
  RC=0
  env -u OPSWATCH_IMAGE OPSWATCH_LOGS="${W}/logs" OPSWATCH_TOOLS_DIR="${W}/tools" OPSWATCH_DEPLOY_TIMEOUT=30 OPSWATCH_LOCK_WAIT=5 \
    OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/${UNDER}.test.env" \
    bash "${BIN}/deploy.sh" "${UNDER}" "$@" > "${W}/out/${name}.txt" 2>&1 || RC=$?
}
image_before=$(sha256sum < "${PREFIX}/${UNDER}/image.env")
deploy_with_marker deploy-stopped deploy 1.0.1 "sha256:$(printf 'a1%.0s' {1..32})" "${HASH}"
[[ ${RC} -eq 13 && $(< "${W}/out/deploy-stopped.txt") == *"parado a propósito"* ]] && ok "deploy.sh con la marca sale con 13 y dice por qué" || bad "deploy.sh con la marca salió con ${RC}: $(< "${W}/out/deploy-stopped.txt")"
deploy_with_marker rollback-stopped rollback
[[ ${RC} -eq 13 && $(< "${W}/out/rollback-stopped.txt") == *"parado a propósito"* ]] && ok "rollback con la marca sale con 13" || bad "rollback con la marca salió con ${RC}: $(< "${W}/out/rollback-stopped.txt")"
[[ $(sha256sum < "${PREFIX}/${UNDER}/image.env") == "${image_before}" ]] && none_running "${UNDER}" && ok "no cambió image.env ni se levantó nada" || bad "un despliegue con la marca cambió algo"
sup stop-again stop "${UNDER}"
[[ ${ENS_RC} -eq 0 ]] && ok "un segundo stop también sale con 0" || bad "el segundo stop salió con ${ENS_RC}"
# En rojo: una copia que ignora la marca levanta el entorno parado
if mutate marca 's|-e \${marker}|-e \${marker}.no-existe|g'; then
  ENS_ENV=(OPSWATCH_SUPERVISE_UP_TIMEOUT=2)
  ens sin-marca "${UNDER}" "${BIN}/supervise-sin-marca.sh"
  ENS_ENV=()
  [[ -n $(running_of "${UNDER}" app) ]] && ok "sin el control de la marca, el vigilante levanta un entorno parado: la prueba de arriba discrimina" \
    || bad "sin el control de la marca el entorno sigue parado: la prueba no probaría nada ($(< "${W}/out/sin-marca.txt"))"
  sup stop-3 stop "${UNDER}"
fi
sup start-1 start "${UNDER}"
[[ ${ENS_RC} -eq 0 && ! -e ${MARKER} ]] && ok "start quita la marca" || bad "start: ${ENS_RC}, marca ${MARKER}: $(< "${W}/out/start-1.txt")"
wait_for 240 both_healthy "${UNDER}" && ok "${UNDER} vuelve sano con start" || bad "${UNDER} no volvió con start: $(< "${W}/out/start-1.txt")"

# ---------------------------------------------------------------- candado, image.env

check_begin "Con un despliegue en curso, o sin image.env, el vigilante no hace nada"
docker kill "$(container_of "${UNDER}" app)" > /dev/null 2>&1
mv "${PREFIX}/${UNDER}/image.env" "${PREFIX}/${UNDER}/image.env.guardada"
image_env_moved=1
ens no-image "${UNDER}"
[[ ${ENS_RC} -eq 0 && ! -s ${W}/out/no-image.txt && -z $(running_of "${UNDER}" app) ]] && ok "sin image.env (todavía no hay un despliegue): sale con 0 y no levanta nada" || bad "sin image.env: ${ENS_RC}: $(< "${W}/out/no-image.txt")"
mv "${PREFIX}/${UNDER}/image.env.guardada" "${PREFIX}/${UNDER}/image.env"
image_env_moved=0
# El candado de deploy.sh, tomado por otro proceso
( exec 8> "${LOCK_FILE}"; flock 8; exec sleep 600 ) &
holder_pid=$!
holding() { ! flock -n 7 7> "${LOCK_FILE}"; }
wait_for 10 holding && ok "otro proceso tiene el candado del despliegue" || bad "no se pudo tomar el candado de la prueba"
ens locked "${UNDER}"
[[ ${ENS_RC} -eq 0 && ! -s ${W}/out/locked.txt && -z $(running_of "${UNDER}" app) ]] && ok "con el candado tomado no levanta nada, y sale con 0 sin esperar" || bad "con el candado tomado: ${ENS_RC}: $(< "${W}/out/locked.txt")"
# En rojo: sin el control del candado, levanta la aplicación en pleno despliegue
if mutate candado '/take_lock 0 || return 0/d'; then
  ENS_ENV=(OPSWATCH_SUPERVISE_UP_TIMEOUT=2)
  ens sin-candado "${UNDER}" "${BIN}/supervise-sin-candado.sh"
  ENS_ENV=()
  [[ -n $(running_of "${UNDER}" app) ]] && ok "sin el control del candado, el vigilante levanta la aplicación en pleno despliegue: la prueba de arriba discrimina" \
    || bad "sin el control del candado no levantó la aplicación: la prueba no probaría nada ($(< "${W}/out/sin-candado.txt"))"
  docker kill "$(container_of "${UNDER}" app)" > /dev/null 2>&1
fi
kill "${holder_pid}" 2> /dev/null
wait "${holder_pid}" 2> /dev/null
holder_pid=""
ens unlocked "${UNDER}"
[[ ${ENS_RC} -eq 0 ]] && ok "con el candado libre, ensure levanta la aplicación" || bad "ensure con el candado libre: ${ENS_RC}: $(< "${W}/out/unlocked.txt")"
wait_for 240 both_healthy "${UNDER}" && ok "${UNDER} vuelve sano" || bad "${UNDER} no volvió sano"

# ---------------------------------------------------------------- firewall

check_begin "Firewall: se vuelve a aplicar, y si no se puede, OpsWatch no corre"
"${FIREWALL}" remove > /dev/null
"${FIREWALL}" check > /dev/null 2>&1 && bad "las reglas siguen puestas tras quitarlas" || ok "las reglas están quitadas"
rm -f "${FP}"
ens fw-reapply "${UNDER}"
[[ ${ENS_RC} -eq 0 && $(< "${W}/out/fw-reapply.txt") == *"Firewall de salida aplicado de nuevo"* ]] && ok "ensure vuelve a aplicar las reglas y lo dice" || bad "ensure con las reglas quitadas: ${ENS_RC}: $(< "${W}/out/fw-reapply.txt")"
"${FIREWALL}" check > /dev/null 2>&1 && ok "las reglas están otra vez y pasan check" || bad "las reglas no volvieron: $("${FIREWALL}" check 2>&1)"
both_healthy "${UNDER}" && ok "${UNDER} sigue en marcha: reaplicar las reglas no lo reinicia" || bad "${UNDER} dejó de estar sano"

# Una regla ajena delante de DOCKER-USER en FORWARD: apply no la toca (no es suya) y check la ve
iptables -w -I FORWARD 1 "${FOREIGN[@]}"
"${FIREWALL}" check > /dev/null 2>&1 && bad "check da por buenas unas reglas con una ajena delante" || ok "con una regla ajena en FORWARD, el firewall no está bien y apply no lo arregla"
# En rojo, antes: sin la comprobación del firewall, el vigilante levanta OpsWatch sin reglas
docker kill "$(container_of "${UNDER}" app)" > /dev/null 2>&1
if mutate firewall 's/if ! firewall_ok; then/if false; then/'; then
  ENS_ENV=(OPSWATCH_SUPERVISE_UP_TIMEOUT=2)
  ens sin-firewall "${UNDER}" "${BIN}/supervise-sin-firewall.sh"
  ENS_ENV=()
  [[ -n $(running_of "${UNDER}" app) ]] && ok "sin la comprobación del firewall, OpsWatch sube con las reglas rotas: la prueba de abajo discrimina" \
    || bad "sin la comprobación del firewall no levantó nada: la prueba no probaría nada ($(< "${W}/out/sin-firewall.txt"))"
fi
ens fw-broken "${UNDER}"
[[ ${ENS_RC} -eq 1 && $(< "${W}/out/fw-broken.txt") == *"no se pudo aplicar"* ]] && ok "con el firewall roto, ensure sale con 1 y dice que para el entorno" || bad "ensure con el firewall roto: ${ENS_RC}: $(< "${W}/out/fw-broken.txt")"
none_running "${UNDER}" && ok "los contenedores de ${UNDER} están parados: sin las reglas, OpsWatch no corre" || bad "quedan contenedores de ${UNDER} en marcha con el firewall roto"
[[ ! -e ${FP} ]] && ok "no queda una huella buena de unas reglas que ya no lo son" || bad "queda la huella del firewall"
ens fw-broken-again "${UNDER}"
[[ ${ENS_RC} -eq 1 ]] && none_running "${UNDER}" && ok "mientras siga roto, cada minuto falla igual y no levanta nada" || bad "con el firewall roto, otra vuelta salió con ${ENS_RC}"
[[ $(started_at "${WITNESS}") == "${witness_before}" ]] && ok "producción no se tocó: el vigilante de ${UNDER} solo para los de ${UNDER}" || bad "el vigilante de ${UNDER} tocó producción"
iptables -w -D FORWARD "${FOREIGN[@]}"
"${FIREWALL}" check > /dev/null 2>&1 && ok "quitada la regla ajena, el firewall vuelve a estar bien" || bad "el firewall sigue mal: $("${FIREWALL}" check 2>&1)"
ens fw-fixed "${UNDER}"
[[ ${ENS_RC} -eq 0 ]] && ok "ensure sale con 0 y levanta ${UNDER}" || bad "ensure con el firewall arreglado: ${ENS_RC}: $(< "${W}/out/fw-fixed.txt")"
wait_for 240 both_healthy "${UNDER}" && ok "${UNDER} vuelve sano" || bad "${UNDER} no volvió sano"
rm -f "${BIN}"/supervise-sin-*.sh

# ---------------------------------------------------------------- Docker no responde

check_begin "Docker que no responde"
printf '#!/usr/bin/env bash\nexit 1\n' > "${W}/shim/docker"
chmod 0755 "${W}/shim/docker"
docker kill "$(container_of "${UNDER}" app)" > /dev/null 2>&1
ENS_ENV=(PATH="${W}/shim:${PATH}")
ens docker-down "${UNDER}"
ENS_ENV=()
[[ ${ENS_RC} -eq 1 && $(< "${W}/out/docker-down.txt") == *"Docker no responde"* ]] && ok "sale con 1 y dice que Docker no responde" || bad "con Docker caído: ${ENS_RC}: $(< "${W}/out/docker-down.txt")"
none_running_app && ok "no levantó nada" || bad "levantó algo con Docker caído"
ens final "${UNDER}"
wait_for 240 both_healthy "${UNDER}" && ok "con Docker de vuelta, ${UNDER} sube" || bad "${UNDER} no volvió"

# ---------------------------------------------------------------- Docker parado a propósito

check_begin "Docker parado a propósito: el vigilante no lo arranca"
# Un firewall de pega que avisa si se ejecuta: con Docker parado ni siquiera se comprueba
printf '#!/usr/bin/env bash\ntouch %q\n' "${W}/firewall-ejecutado" > "${W}/firewall-probe.sh"
chmod 0755 "${W}/firewall-probe.sh"
rm -f "${W}/firewall-ejecutado"
docker_stopped() { ! systemctl is-active --quiet docker.service; }
systemctl stop docker.service > /dev/null 2>&1
docker_stopped && ok "Docker está parado (docker.service)" || bad "docker.service sigue activo tras pararlo"
systemctl is-active --quiet docker.socket && ok "docker.socket sigue escuchando: la primera consulta a Docker lo arrancaría" || bad "docker.socket no está activo: la prueba no probaría nada"
ENS_ENV=(OPSWATCH_FIREWALL_SCRIPT="${W}/firewall-probe.sh")
ens docker-parado "${UNDER}"
ENS_ENV=()
[[ ${ENS_RC} -eq 1 && $(< "${W}/out/docker-parado.txt") == *"Docker está parado"* ]] && ok "ensure sale con 1 y dice que Docker está parado" || bad "ensure con Docker parado: ${ENS_RC}: $(< "${W}/out/docker-parado.txt")"
docker_stopped && ok "tras ensure, Docker sigue parado" || bad "ensure arrancó Docker"
[[ ! -e ${W}/firewall-ejecutado ]] && ok "no ejecutó el firewall (egress-firewall.sh habla con Docker)" || bad "ejecutó el firewall con Docker parado"
sup stop-docker-parado stop "${UNDER}"
[[ ${ENS_RC} -eq 0 && -e ${MARKER} && $(< "${W}/out/stop-docker-parado.txt") == *"no hay nada que parar"* ]] && ok "stop sale con 0, pone la marca y dice que no hay nada que parar" || bad "stop con Docker parado: ${ENS_RC}: $(< "${W}/out/stop-docker-parado.txt")"
docker_stopped && ok "tras stop, Docker sigue parado" || bad "stop arrancó Docker"
sup start-docker-parado start "${UNDER}"
[[ ${ENS_RC} -eq 1 && ! -e ${MARKER} && $(< "${W}/out/start-docker-parado.txt") == *"Docker está parado"* ]] && ok "start quita la marca, sale con 1 y dice que Docker está parado" || bad "start con Docker parado: ${ENS_RC}: $(< "${W}/out/start-docker-parado.txt")"
docker_stopped && ok "tras start, Docker sigue parado" || bad "start arrancó Docker"
# Lo que corre cada hora (opswatch-disk-check) también habla con Docker: disk-check.sh y, desde él, egress-firewall.sh check
bash "${BIN}/disk-check.sh" > "${W}/out/disk-docker-parado.txt" 2>&1
[[ $(< "${W}/out/disk-docker-parado.txt") == *"Docker está parado"* ]] && ok "la comprobación horaria avisa de que Docker está parado" || bad "disk-check.sh con Docker parado: $(< "${W}/out/disk-docker-parado.txt")"
docker_stopped && ok "y no lo arranca" || bad "disk-check.sh arrancó Docker"
# Los scripts de copias, de restauración y de despliegue: con Docker parado ni siquiera lo arrancan (la copia diaria lo haría
# sola a las 03:15). Con programas de pega (age, rclone) y una configuración mínima para llegar a la comprobación
mkdir -p "${W}/stubs" "${W}/etc-parado"
for tool in age age-keygen rclone; do
  printf '#!/bin/sh\nexit 0\n' > "${W}/stubs/${tool}"
  chmod 0755 "${W}/stubs/${tool}"
done
printf 'BACKUP_REMOTE="bkt:/nada"\nBACKUP_AGE_RECIPIENTS="age1%s age1%s"\n' "$(printf 'q%.0s' {1..58})" "$(printf 'p%.0s' {1..58})" > "${W}/etc-parado/backup.env"
chown 0:0 "${W}/etc-parado/backup.env"
chmod 0400 "${W}/etc-parado/backup.env"
stopped_script() {
  local name=$1
  shift
  RC=0
  env PATH="${W}/stubs:${PATH}" OPSWATCH_ETC="${W}/etc-parado" "$@" > "${W}/out/${name}.txt" 2>&1 || RC=$?
}
for script_ in "backup.sh staging daily" "restore.sh staging latest --yes" "restore-check.sh staging"; do
  # shellcheck disable=SC2086 # El nombre y sus argumentos
  set -- ${script_}
  stopped_script "parado-$1" bash "${BIN}/$1" "${@:2}"
  [[ ${RC} -ne 0 && $(< "${W}/out/parado-$1.txt") == *"Docker está parado"* ]] \
    && ok "$1 con Docker parado: falla y lo dice" \
    || bad "$1 con Docker parado: ${RC}: $(< "${W}/out/parado-$1.txt")"
  docker_stopped && ok "$1 no arrancó Docker" || bad "$1 arrancó Docker"
done
deploy_with_marker deploy-parado deploy 1.0.1 "sha256:$(printf 'a1%.0s' {1..32})" "${HASH}"
[[ ${RC} -eq 13 && $(< "${W}/out/deploy-parado.txt") == *"Docker está parado"* ]] \
  && ok "deploy.sh deploy con Docker parado: sale con 13 y lo dice" \
  || bad "deploy.sh con Docker parado: ${RC}: $(< "${W}/out/deploy-parado.txt")"
docker_stopped && ok "deploy.sh no arrancó Docker" || bad "deploy.sh arrancó Docker"
deploy_with_marker status-parado status
[[ ${RC} -eq 13 && $(< "${W}/out/status-parado.txt") == *"Docker está parado"* ]] \
  && ok "deploy.sh status con Docker parado: sale con 13 y lo dice" \
  || bad "deploy.sh status con Docker parado: ${RC}: $(< "${W}/out/status-parado.txt")"
docker_stopped && ok "deploy.sh status no arrancó Docker" || bad "deploy.sh status arrancó Docker"
# En rojo (deploy.sh status, que llega a Docker sin más configuración): sin la comprobación, la primera consulta arranca
# Docker
sed 's/^  systemctl is-active --quiet docker.service$/  return 0/' "${BIN}/deploy.sh" > "${BIN}/deploy-sin-docker-parado.sh"
if cmp -s "${BIN}/deploy.sh" "${BIN}/deploy-sin-docker-parado.sh"; then
  bad "la copia de deploy.sh sin la comprobación es igual al original"
else
  RC=0
  env -u OPSWATCH_IMAGE OPSWATCH_LOGS="${W}/logs" OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/${UNDER}.test.env" \
    bash "${BIN}/deploy-sin-docker-parado.sh" "${UNDER}" status > "${W}/out/sin-deploy-parado.txt" 2>&1 || RC=$?
  systemctl is-active --quiet docker.service && ok "sin la comprobación, deploy.sh status arranca Docker por docker.socket: la prueba de arriba discrimina" \
    || bad "sin la comprobación Docker sigue parado: la prueba no probaría nada ($(< "${W}/out/sin-deploy-parado.txt"))"
  systemctl stop docker.service > /dev/null 2>&1
  docker_stopped && ok "Docker parado otra vez para lo que sigue" || bad "docker.service no se paró"
fi
rm -f "${BIN}"/deploy-sin-*.sh
# En rojo: sin la comprobación, la primera consulta arranca Docker por el socket, para todos los servicios del servidor
if mutate docker-parado 's/^  systemctl is-active --quiet docker.service$/  true/'; then
  ENS_ENV=(OPSWATCH_SUPERVISE_UP_TIMEOUT=2)
  ens sin-docker-parado "${UNDER}" "${BIN}/supervise-sin-docker-parado.sh"
  ENS_ENV=()
  systemctl is-active --quiet docker.service && ok "sin la comprobación, el vigilante arranca Docker por docker.socket: la prueba de arriba discrimina" \
    || bad "sin la comprobación Docker sigue parado: la prueba no probaría nada ($(< "${W}/out/sin-docker-parado.txt"))"
fi
rm -f "${BIN}"/supervise-sin-*.sh
# Se deja todo como estaba: Docker en marcha, las reglas, los dos entornos y los servicios de las pruebas
systemctl is-active --quiet docker.service || systemctl start docker > /dev/null 2>&1
wait_for 120 docker_up && ok "Docker vuelve" || bad "Docker no volvió"
"${FIREWALL}" check > /dev/null 2>&1 || "${FIREWALL}" apply > /dev/null 2>&1
ens vuelta-staging "${UNDER}"
ens vuelta-prod "${WITNESS}"
wait_for 240 both_healthy "${UNDER}" && wait_for 240 both_healthy "${WITNESS}" && ok "los dos entornos vuelven sanos" || bad "alguno no volvió sano"
dc_mailpit up -d --wait --wait-timeout 60 > /dev/null 2>&1
dc_registry up -d --wait --wait-timeout 60 > /dev/null 2>&1
witness_before=$(started_at "${WITNESS}")

# ---------------------------------------------------------------- las unidades de verdad

check_begin "El vigilante activado como dice el runbook: la aplicación caída vuelve sola, por el timer"
# Las unidades de <prefijo>/systemd, enlazadas y activadas como en el runbook (en /run, para que un reinicio no deje nada).
# Un drop-in apunta el script y las variables a la instalación de pruebas: las unidades traen /opt/opswatch, y sus ficheros de
# prueba viven en /tmp y en el directorio del runner (PrivateTmp y ProtectHome de la unidad los esconderían)
units_on=1
mkdir -p "${UNIT_DROPIN}"
cat > "${UNIT_DROPIN}/pruebas.conf" << EOF
[Service]
ExecStart=
ExecStart=${SUP} ensure %i
Environment=OPSWATCH_PREFIX=${PREFIX}
Environment=OPSWATCH_ETC=${ETC}
Environment=OPSWATCH_BACKUPS=${OPSWATCH_BACKUPS}
Environment=OPSWATCH_EXTRA_COMPOSE_FILE=${TESTDIR}/compose.test.yml
Environment=OPSWATCH_EXTRA_ENV_FILE=${STATE}/%i.test.env
PrivateTmp=no
ProtectHome=read-only
EOF
systemctl link --runtime "${PREFIX}/systemd/opswatch-supervise@.service" "${PREFIX}/systemd/opswatch-supervise@.timer" > "${W}/out/link.txt" 2>&1 \
  && ok "systemctl link de la plantilla del servicio y la del timer" || bad "systemctl link falló: $(< "${W}/out/link.txt")"
systemctl daemon-reload
since=$(date '+%Y-%m-%d %H:%M:%S')
systemctl enable --runtime --now "opswatch-supervise@${UNDER}.timer" > "${W}/out/enable.txt" 2>&1 \
  && ok "systemctl enable --now opswatch-supervise@${UNDER}.timer" || bad "enable --now falló: $(< "${W}/out/enable.txt")"
systemctl is-active --quiet "opswatch-supervise@${UNDER}.timer" && ok "el timer está activo" || bad "el timer no está activo"
docker kill "$(container_of "${UNDER}" app)" > /dev/null 2>&1
none_running_app && ok "la aplicación de ${UNDER} está caída, y esta prueba no llama al script" || bad "la aplicación sigue en marcha tras el kill"
# El timer dispara cada minuto (y una vez al activarse)
wait_for 200 both_healthy "${UNDER}" && ok "el timer levantó ${UNDER} sin que nadie llamara al vigilante" || bad "${UNDER} no volvió por el timer: $(journalctl -u "opswatch-supervise@${UNDER}.service" --no-pager -o cat --since "${since}" 2>&1 | tail -n 5)"
[[ $(systemctl show -p Result --value "opswatch-supervise@${UNDER}.service") == success ]] && ok "la unidad del vigilante terminó bien (Result=success)" || bad "la unidad terminó con $(systemctl show -p Result --value "opswatch-supervise@${UNDER}.service")"
lines=$(journalctl -t opswatch-supervise --no-pager -o cat --since "${since}" 2>&1 | grep -c "Falta algún contenedor de ${UNDER}")
[[ ${lines} -eq 1 ]] && ok "cada línea sale una sola vez en el journal, con el identificador opswatch-supervise (run.sh lo guarda con -t)" || bad "la línea «Falta algún contenedor» sale ${lines} veces en el journal (-t opswatch-supervise)"
[[ $(started_at "${WITNESS}") == "${witness_before}" ]] && ok "producción no se tocó" || bad "el timer de ${UNDER} tocó producción"
units_off
systemctl is-active --quiet "opswatch-supervise@${UNDER}.timer" && bad "el timer sigue activo tras la limpieza" || ok "limpio: el timer está desactivado y sin enlaces ni drop-in"
[[ ! -e ${UNIT_DROPIN} && ! -e ${RUN_UNITS}/opswatch-supervise@.service ]] && ok "y sin los enlaces ni el drop-in" || bad "quedaron unidades en ${RUN_UNITS}"

[[ $(started_at "${WITNESS}") == "${witness_before}" ]] && ok "producción terminó la prueba con los mismos contenedores que al empezar: nada de esto la tocó" || bad "producción cambió durante la prueba"

finish
