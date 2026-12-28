#!/usr/bin/env bash
# deploy-check: alone
# La puerta SSH del despliegue (OW-059, T-63 del modelo de amenazas): un sshd real y propio, en 127.0.0.1 y otro puerto, con
# el usuario opswatch-deploy, el sudoers y las líneas de authorized_keys de deploy/ssh (solo cambia el prefijo de la ruta de
# gate.sh), y el cliente de release.yml (.github/scripts/deploy-ssh.sh) donde se puede. Lo que la clave de CI no debe poder
# hacer sale con código distinto de 0 y, sobre todo, sin llegar a ejecutar deploy.sh: un deploy.sh sustituto anota cada
# ejecución y se comprueba que no hubo ninguna. Rechazados: sesión sin comando, shell, scp y sftp, inyección, peticiones mal
# formadas, el otro entorno, reenvíos de puertos (local y remoto) y de agente, variables mandadas con SendEnv y sudo a
# cualquier otra cosa. Aceptado: deploy, rollback y status, con la traducción de cada código de salida de deploy.sh, y un
# `status` real de punta a punta con el deploy.sh de verdad.
#
# Crea y borra un usuario, un fichero de /etc/sudoers.d y un sshd: es para el runner o un laboratorio, nunca para un servidor.
# Se niega a empezar si el usuario o el sudoers ya existen. Instala openssh-server si falta.
# Las funciones que llama el trap (SC2317 en shellcheck antiguos, SC2329 en los nuevos) no están sin usar. Un `a && ok || bad` es
# seguro: ok y bad solo hacen echo y siempre salen con 0
# shellcheck disable=SC2015,SC2317,SC2329,SC2016
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

check_begin "puerta SSH: gate.sh, sudoers y authorized_keys de deploy/ssh"

USER_NAME=opswatch-deploy
SUDOERS_FILE=/etc/sudoers.d/opswatch-deploy
WORK=""
SSHD_PID=""
AGENT_PID=""
SSH_INSTALLED=0
USER_CREATED=0
PORT=""

cleanup() {
  [[ -z ${AGENT_PID} ]] || kill "${AGENT_PID}" > /dev/null 2>&1
  [[ -z ${SSHD_PID} ]] || kill "${SSHD_PID}" > /dev/null 2>&1
  if ((USER_CREATED)); then
    pkill -KILL -u "${USER_NAME}" > /dev/null 2>&1
    userdel -r "${USER_NAME}" > /dev/null 2>&1
    rm -f "${SUDOERS_FILE}"
  fi
  if ((SSH_INSTALLED)); then
    systemctl stop ssh.service ssh.socket > /dev/null 2>&1
  fi
  [[ -z ${WORK} ]] || rm -rf "${WORK}"
}
trap cleanup EXIT

fatal() {
  bad "$*"
  finish
}

# ---------------------------------------------------------------- requisitos

[[ $(id -u) -eq 0 ]] || fatal "hace falta root"
for tool in ssh ssh-keygen scp sftp ssh-agent ssh-add sudo visudo useradd userdel runuser; do
  command -v "${tool}" > /dev/null || fatal "falta ${tool}"
done
if id "${USER_NAME}" > /dev/null 2>&1 || [[ -e ${SUDOERS_FILE} ]]; then
  fatal "ya existe el usuario ${USER_NAME} o ${SUDOERS_FILE}: esto no es un servidor de pruebas"
fi
SSHD=$(command -v sshd || true)
if [[ -z ${SSHD} && -x /usr/sbin/sshd ]]; then
  SSHD=/usr/sbin/sshd
fi
if [[ -z ${SSHD} ]]; then
  (apt-get update -q && apt-get install -y -q --no-install-recommends openssh-server) > /dev/null 2>&1 || fatal "no se pudo instalar openssh-server"
  SSH_INSTALLED=1
  SSHD=/usr/sbin/sshd
fi
[[ -x ${SSHD} ]] || fatal "no hay sshd"

WORK=$(mktemp -d)
chmod 755 "${WORK}"
SB=${WORK}/opt/opswatch
install -d -m 755 "${SB}/bin" "${SB}/staging" "${SB}/prod" "${WORK}/tmp"
for file in gate.sh deploy.sh backup-lib.sh; do
  install -m 755 "${ROOT}/deploy/bin/${file}" "${SB}/bin/${file}"
done
install -d -m 755 "${WORK}/real"
install -m 755 "${ROOT}/deploy/bin/deploy.sh" "${WORK}/real/deploy.sh"
# El sustituto: anota cada ejecución (argumentos, el entorno que ve y el usuario) y sale con el código que diga next-exit
cat > "${WORK}/stub-deploy.sh" << 'EOF'
#!/usr/bin/env bash
prefix=$(cd "$(dirname "$0")/.." && pwd)
{
  printf 'CALL'
  printf ' [%s]' "$@"
  printf '\n'
  env | sort | grep -E '^(OPSWATCH|SSH_|LD_|SENT_)' | sed 's/^/ENV /'
  echo "UID $(id -u)"
  echo "PATH $PATH"
} >> "${prefix}/calls.log"
code=0
[[ ! -f ${prefix}/next-exit ]] || code=$(< "${prefix}/next-exit")
echo "sustituto: $*"
exit "${code}"
EOF
install -m 755 "${WORK}/stub-deploy.sh" "${SB}/bin/deploy.sh"
: > "${SB}/calls.log"

calls() {
  grep -c '^CALL' "${SB}/calls.log" || true
}

# ---------------------------------------------------------------- los ficheros de deploy/ssh

SUDOERS_SRC=${ROOT}/deploy/ssh/sudoers
KEYS_SRC=${ROOT}/deploy/ssh/authorized_keys.example
assert "el sudoers del repo es válido (visudo -c)" visudo -cf "${SUDOERS_SRC}"
[[ $(grep -c '^opswatch-deploy ' "${SUDOERS_SRC}") -eq 2 ]] && ok "el sudoers tiene exactamente dos líneas de comando" || bad "el sudoers no tiene dos líneas de comando"
if grep -E '^opswatch-deploy ' "${SUDOERS_SRC}" | grep -qE '[*?\\]|ALL$|NOPASSWD: ALL'; then
  bad "el sudoers tiene comodines o permite todo"
else
  ok "el sudoers no tiene comodines"
fi
[[ $(grep -E '^opswatch-deploy ' "${SUDOERS_SRC}" | sed 's/.*NOPASSWD: //' | sort | tr '\n' ' ') == "/opt/opswatch/bin/gate.sh prod /opt/opswatch/bin/gate.sh staging " ]] \
  && ok "solo gate.sh staging y gate.sh prod" || bad "los comandos del sudoers no son gate.sh staging y gate.sh prod"
[[ $(grep -E '^Defaults' "${SUDOERS_SRC}") == 'Defaults:opswatch-deploy env_keep = "SSH_ORIGINAL_COMMAND"' ]] \
  && ok "env_keep solo de SSH_ORIGINAL_COMMAND" || bad "el sudoers no conserva solo SSH_ORIGINAL_COMMAND"
[[ $(grep -cE '^restrict,command="sudo -n /opt/opswatch/bin/gate.sh (staging|prod)" ssh-ed25519 ' "${KEYS_SRC}") -eq 2 ]] \
  && ok "authorized_keys.example: una línea por entorno, con restrict y comando forzado" || bad "authorized_keys.example no tiene las dos líneas con restrict"

# ---------------------------------------------------------------- usuario, sudoers, claves y sshd

useradd --create-home --shell /bin/bash --password '*' "${USER_NAME}" || fatal "no se pudo crear el usuario"
USER_CREATED=1
sed "s#/opt/opswatch#${SB}#g" "${SUDOERS_SRC}" > "${SUDOERS_FILE}"
chmod 0440 "${SUDOERS_FILE}"
visudo -cf "${SUDOERS_FILE}" > /dev/null || fatal "el sudoers con la ruta de prueba no es válido"

for name in staging prod control agentprobe host; do
  ssh-keygen -q -t ed25519 -N '' -C "check-${name}" -f "${WORK}/key_${name}"
done
body() { cut -d' ' -f2 "${WORK}/key_$1.pub"; }
{
  grep -v '^#' "${KEYS_SRC}" | sed -e "s#/opt/opswatch#${SB}#g" -e "s#<CLAVE-PUBLICA-DE-STAGING>#$(body staging)#" -e "s#<CLAVE-PUBLICA-DE-PROD>#$(body prod)#"
  # Para ver qué reenvía sshd sin pasar por sudo: la línea de staging del repo (con su `restrict`) con `env` de comando, y la de
  # control, sin `restrict`, que demuestra que las pruebas verían un reenvío si lo hubiera
  grep -E "^restrict" "${KEYS_SRC}" | sed -n 1p | sed -e 's#command="[^"]*"#command="env"#' -e "s#<CLAVE-PUBLICA-DE-STAGING>#$(body agentprobe)#"
  echo "no-pty,command=\"env\" ssh-ed25519 $(body control) check-control"
} > "${WORK}/authorized_keys"
chmod 644 "${WORK}/authorized_keys"

for port in $(seq 22220 22260); do
  if ! (exec 3<> "/dev/tcp/127.0.0.1/${port}") 2> /dev/null; then
    PORT=${port}
    break
  fi
done
[[ -n ${PORT} ]] || fatal "no hay un puerto libre para el sshd de prueba"
install -d -m 755 /run/sshd
cat > "${WORK}/sshd_config" << EOF
Port ${PORT}
ListenAddress 127.0.0.1
HostKey ${WORK}/key_host
PidFile ${WORK}/sshd.pid
AuthorizedKeysFile ${WORK}/authorized_keys
StrictModes no
UsePAM no
AllowUsers ${USER_NAME}
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
PermitRootLogin no
# Todo lo que una clave sin restricciones podría hacer, abierto: lo único que lo impide es la línea de authorized_keys
AcceptEnv *
AllowTcpForwarding yes
AllowAgentForwarding yes
X11Forwarding yes
PermitTTY yes
PermitUserEnvironment no
EOF
"${SSHD}" -t -f "${WORK}/sshd_config" || fatal "la configuración del sshd de prueba no es válida"
"${SSHD}" -D -e -f "${WORK}/sshd_config" > "${WORK}/sshd.log" 2>&1 &
SSHD_PID=$!
wait_for 15 bash -c "exec 3<> /dev/tcp/127.0.0.1/${PORT}" || fatal "el sshd de prueba no escucha en ${PORT}"
echo "[127.0.0.1]:${PORT} $(cut -d' ' -f1,2 "${WORK}/key_host.pub")" > "${WORK}/known_hosts"

# ---------------------------------------------------------------- clientes

SSH_OPTS=(-F /dev/null -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes
  -o UserKnownHostsFile="${WORK}/known_hosts" -o GlobalKnownHostsFile=/dev/null -o ConnectTimeout=10 -p "${PORT}")

# rawssh <clave> [opciones de ssh…] -- [comando…]
rawssh() {
  local key=$1 opts=()
  shift
  while [[ $1 != -- ]]; do
    opts+=("$1")
    shift
  done
  shift
  ${EXEC:-} ssh "${SSH_OPTS[@]}" -i "${WORK}/key_${key}" "${opts[@]}" "${USER_NAME}@127.0.0.1" "$@"
}

# Lo mismo que hace release.yml: deploy-ssh.sh <petición…>, con las variables que le pasa el workflow
viascript() {
  local key=$1
  shift
  DEPLOY_HOST=127.0.0.1 DEPLOY_PORT=${VS_PORT:-${PORT}} DEPLOY_SSH_KEY=$(< "${WORK}/key_${key}") DEPLOY_KNOWN_HOSTS=$(< "${WORK}/known_hosts") \
    TMPDIR=${WORK}/tmp bash "${ROOT}/.github/scripts/deploy-ssh.sh" "$@"
}

DIGEST=sha256:$(printf 'a1%.0s' {1..32})
HASH=$(printf 'b2%.0s' {1..32})

# rejected <descripción> <clave> <petición>: sale con 10 por deploy-ssh.sh y no ejecuta deploy.sh
rejected() {
  local description=$1 key=$2 request=$3 before out rc=0
  before=$(calls)
  out=$(viascript "${key}" "${request}" 2>&1) || rc=$?
  if [[ ${rc} -eq 10 && $(calls) == "${before}" ]]; then
    ok "rechazada (10) sin llegar a deploy.sh: ${description}"
  else
    bad "${description}: salida ${rc}, ejecuciones de deploy.sh $(($(calls) - before)): ${out}"
  fi
}

# ---------------------------------------------------------------- lo que se rechaza

echo "-- sin comando, shell, scp y sftp"
before=$(calls)
rc=0
out=$(rawssh staging -T -- < /dev/null 2>&1) || rc=$?
[[ ${rc} -eq 10 && $(calls) == "${before}" ]] && ok "sesión sin comando: 10" || bad "sesión sin comando: salida ${rc}: ${out}"
for command in /bin/sh "bash -c id" "sh -c 'id; whoami'" id "ls /" "cat /etc/shadow" "sudo -n /bin/sh" "/opt/opswatch/bin/deploy.sh staging status"; do
  rc=0
  out=$(rawssh staging -T -- "${command}" < /dev/null 2>&1) || rc=$?
  [[ ${rc} -eq 10 && $(calls) == "${before}" ]] && ok "comando ajeno rechazado: ${command}" || bad "comando ajeno «${command}»: salida ${rc}: ${out}"
done
echo "contenido" > "${WORK}/subida"
for mode in "" "-O"; do
  rc=0
  # shellcheck disable=SC2086  # $mode es una opción o nada
  out=$(scp ${mode} "${SSH_OPTS[@]/-p/-P}" -i "${WORK}/key_staging" "${WORK}/subida" "${USER_NAME}@127.0.0.1:/tmp/subida-${PORT}" 2>&1 < /dev/null) || rc=$?
  [[ ${rc} -ne 0 && ! -e /tmp/subida-${PORT} && ! -e /home/${USER_NAME}/subida-${PORT} && $(calls) == "${before}" ]] \
    && ok "scp${mode:+ ${mode}} rechazado" || bad "scp${mode:+ ${mode}}: salida ${rc}, fichero creado o deploy.sh ejecutado: ${out}"
done
rc=0
out=$(printf 'ls /\n' | sftp -b - "${SSH_OPTS[@]/-p/-P}" -i "${WORK}/key_staging" "${USER_NAME}@127.0.0.1" 2>&1) || rc=$?
[[ ${rc} -ne 0 && $(calls) == "${before}" ]] && ok "sftp rechazado" || bad "sftp: salida ${rc}: ${out}"

echo "-- inyección y peticiones mal formadas"
rm -f "${WORK}"/pwn*
for key in staging prod; do
  rejected "${key}: punto y coma" "${key}" "status; touch ${WORK}/pwn1"
  rejected "${key}: &&" "${key}" "status && touch ${WORK}/pwn2"
  rejected "${key}: sustitución \$( )" "${key}" "status \$(touch ${WORK}/pwn3)"
  rejected "${key}: comillas invertidas" "${key}" "status \`touch ${WORK}/pwn4\`"
  rejected "${key}: tubería" "${key}" "status | touch ${WORK}/pwn5"
  rejected "${key}: redirección" "${key}" "status > ${WORK}/pwn6"
  rejected "${key}: comillas simples" "${key}" "'status'"
  rejected "${key}: comillas dobles" "${key}" "\"status\""
  rejected "${key}: salto de línea" "${key}" $'status\ntouch '"${WORK}/pwn7"
  rejected "${key}: salto de línea al final" "${key}" $'rollback\n'
  rejected "${key}: retorno de carro" "${key}" $'status\r'
  rejected "${key}: espacio delante" "${key}" " status"
  rejected "${key}: espacio detrás" "${key}" "rollback "
  rejected "${key}: tabulador" "${key}" $'status\t'
  rejected "${key}: mayúsculas" "${key}" "STATUS"
  rejected "${key}: argumentos de más en rollback" "${key}" "rollback now"
  rejected "${key}: argumentos de más en status" "${key}" "status --verbose"
  rejected "${key}: el entorno staging en la petición" "${key}" "status staging"
  rejected "${key}: el entorno prod en la petición" "${key}" "status prod"
  rejected "${key}: rollback prod" "${key}" "rollback prod"
  rejected "${key}: deploy con el entorno delante" "${key}" "deploy prod 1.0.0 ${DIGEST} ${HASH}"
  rejected "${key}: deploy sin argumentos" "${key}" "deploy"
  rejected "${key}: deploy sin hash" "${key}" "deploy 1.0.0 ${DIGEST}"
  rejected "${key}: deploy con un argumento de más" "${key}" "deploy 1.0.0 ${DIGEST} ${HASH} extra"
  rejected "${key}: dos espacios entre argumentos" "${key}" "deploy 1.0.0  ${DIGEST} ${HASH}"
  rejected "${key}: deploy seguido de otro comando" "${key}" "deploy 1.0.0 ${DIGEST} ${HASH}; touch ${WORK}/pwn8"
  rejected "${key}: sustitución en la versión" "${key}" "deploy \$(touch ${WORK}/pwn9) ${DIGEST} ${HASH}"
  rejected "${key}: sustitución en el hash" "${key}" "deploy 1.0.0 ${DIGEST} \$(touch ${WORK}/pwn10)"
  rejected "${key}: versión vX.Y.Z" "${key}" "deploy v1.0.0 ${DIGEST} ${HASH}"
  rejected "${key}: versión sin patch" "${key}" "deploy 1.0 ${DIGEST} ${HASH}"
  rejected "${key}: versión con ceros a la izquierda" "${key}" "deploy 01.0.0 ${DIGEST} ${HASH}"
  rejected "${key}: versión con sufijo rc" "${key}" "deploy 1.0.0-rc1 ${DIGEST} ${HASH}"
  rejected "${key}: -snapshot en minúsculas" "${key}" "deploy 1.0.0-snapshot ${DIGEST} ${HASH}"
  rejected "${key}: versión con metadatos" "${key}" "deploy 1.0.0+build ${DIGEST} ${HASH}"
  rejected "${key}: digest corto" "${key}" "deploy 1.0.0 sha256:${DIGEST#sha256:}0 ${HASH}"
  rejected "${key}: digest sin sha256:" "${key}" "deploy 1.0.0 ${DIGEST#sha256:} ${HASH}"
  rejected "${key}: digest con mayúsculas" "${key}" "deploy 1.0.0 sha256:$(printf 'A1%.0s' {1..32}) ${HASH}"
  rejected "${key}: digest de otra familia" "${key}" "deploy 1.0.0 sha512:${DIGEST#sha256:} ${HASH}"
  rejected "${key}: tag en vez de digest" "${key}" "deploy 1.0.0 latest ${HASH}"
  rejected "${key}: hash de 63 caracteres" "${key}" "deploy 1.0.0 ${DIGEST} ${HASH:1}"
  rejected "${key}: hash de 65 caracteres" "${key}" "deploy 1.0.0 ${DIGEST} ${HASH}0"
  rejected "${key}: hash con mayúsculas" "${key}" "deploy 1.0.0 ${DIGEST} ${HASH^^}"
  rejected "${key}: hash que no es hexadecimal" "${key}" "deploy 1.0.0 ${DIGEST} ${HASH:0:60}zzzz"
done
[[ -z $(compgen -G "${WORK}/pwn*" || true) ]] && ok "ninguna inyección creó un fichero" || bad "una inyección creó un fichero: $(compgen -G "${WORK}/pwn*")"

# ---------------------------------------------------------------- lo que se acepta, y solo en su entorno

echo "-- lo aceptado: argumentos exactos y el entorno de la clave"
for key in staging prod; do
  before=$(calls)
  rc=0
  out=$(viascript "${key}" status 2>&1) || rc=$?
  [[ ${rc} -eq 0 && $(calls) -eq $((before + 1)) && $(tail -n 3 "${SB}/calls.log" | grep -c "^CALL \[${key}\] \[status\]$") -eq 1 ]] \
    && ok "${key}: status llega a deploy.sh con el entorno de la clave" || bad "${key}: status: salida ${rc}: ${out}"
  rc=0
  viascript "${key}" rollback > /dev/null 2>&1 || rc=$?
  grep -q "^CALL \[${key}\] \[rollback\]$" "${SB}/calls.log" && [[ ${rc} -eq 0 ]] && ok "${key}: rollback llega a deploy.sh" || bad "${key}: rollback no llegó (salida ${rc})"
  rc=0
  viascript "${key}" deploy 1.2.3 "${DIGEST}" "${HASH}" > /dev/null 2>&1 || rc=$?
  grep -q "^CALL \[${key}\] \[deploy\] \[1.2.3\] \[${DIGEST}\] \[${HASH}\]$" "${SB}/calls.log" && [[ ${rc} -eq 0 ]] \
    && ok "${key}: deploy llega con los argumentos ya separados" || bad "${key}: deploy no llegó como se esperaba (salida ${rc})"
  rc=0
  viascript "${key}" deploy 1.2.3-SNAPSHOT "${DIGEST}" "${HASH}" > /dev/null 2>&1 || rc=$?
  grep -q "^CALL \[${key}\] \[deploy\] \[1.2.3-SNAPSHOT\] " "${SB}/calls.log" && [[ ${rc} -eq 0 ]] \
    && ok "${key}: la puerta deja pasar una -SNAPSHOT (deploy.sh decide)" || bad "${key}: -SNAPSHOT no llegó (salida ${rc})"
done
[[ $(grep -c '^CALL \[prod\]' "${SB}/calls.log") -eq 4 && $(grep -c '^CALL \[staging\]' "${SB}/calls.log") -eq 4 ]] \
  && ok "cada clave solo llegó a su entorno" || bad "una clave llegó a otro entorno"
grep -q '^UID 0$' "${SB}/calls.log" && ! grep '^UID' "${SB}/calls.log" | grep -qv '^UID 0$' && ok "deploy.sh corre como root" || bad "deploy.sh no corre como root"

echo "-- el entorno que ve deploy.sh"
if grep -E '^ENV ' "${SB}/calls.log" | grep -qE 'SSH_|LD_|OPSWATCH|SENT_'; then
  bad "deploy.sh ve variables del cliente o de sshd: $(grep -E '^ENV ' "${SB}/calls.log" | sort -u | tr '\n' ' ')"
else
  ok "deploy.sh arranca con el entorno vacío: sin SSH_*, LD_* ni OPSWATCH_*"
fi
before=$(calls)
OPSWATCH_PREFIX=/tmp/evil SENT_VAR=1 LD_LIBRARY_PATH=/tmp/evil rawssh staging -o SendEnv="OPSWATCH_PREFIX SENT_VAR LD_LIBRARY_PATH" -- status > /dev/null 2>&1
[[ $(calls) -eq $((before + 1)) ]] && ! tail -n 6 "${SB}/calls.log" | grep -qE 'ENV (OPSWATCH_PREFIX|SENT_VAR|LD_LIBRARY_PATH)' \
  && ok "SendEnv: las variables que manda el cliente no llegan a deploy.sh" || bad "SendEnv: una variable del cliente llegó a deploy.sh"

echo "-- las herramientas de OpsWatch, primero en el PATH"
# age y rclone viven en <prefijo>/tools, nunca en /usr/local/bin: la puerta limpia el entorno y tiene que ponerlas ella
last_path() { grep '^PATH ' "${SB}/calls.log" | tail -n 1; }
SSH_ORIGINAL_COMMAND=status "${SB}/bin/gate.sh" staging > /dev/null 2>&1
[[ $(last_path) == "PATH ${SB}/tools:/usr/local/sbin:"* ]] && ok "deploy.sh arranca con ${SB}/tools el primero en el PATH" || bad "el PATH de deploy.sh no empieza por tools: $(last_path)"
# En rojo: la misma puerta sin ese directorio, y la comprobación lo ve
sed 's|PATH="\${tools_dir}:|PATH="|' "${SB}/bin/gate.sh" > "${SB}/bin/gate-sin-tools.sh"
chmod 755 "${SB}/bin/gate-sin-tools.sh"
SSH_ORIGINAL_COMMAND=status "${SB}/bin/gate-sin-tools.sh" staging > /dev/null 2>&1
[[ $(last_path) != "PATH ${SB}/tools:"* ]] && ok "sin esa línea, el PATH ya no lleva tools: la comprobación de arriba discrimina" || bad "quitar tools de la puerta no cambia el PATH: la comprobación no discrimina"
rm -f "${SB}/bin/gate-sin-tools.sh"

echo "-- traducción de los códigos de salida de deploy.sh"
declare -A MEANING=([10]="no válida" [11]="no es el de este commit" [12]="copia previa" [13]="comprobación previa" [20]="volvió a la anterior" [21]="puede estar caído")
for code in 10 11 12 13 20 21; do
  echo "${code}" > "${SB}/next-exit"
  rc=0
  out=$(viascript staging status 2>&1) || rc=$?
  if [[ ${rc} -eq ${code} && ${out} == *"::error::"*"${MEANING[${code}]}"* ]]; then
    ok "código ${code}: sale con ${code} y un ::error:: que lo explica"
  else
    bad "código ${code}: salida ${rc}: ${out}"
  fi
done
echo 0 > "${SB}/next-exit"
echo 7 > "${SB}/next-exit"
rc=0
out=$(viascript staging status 2>&1) || rc=$?
[[ ${rc} -eq 7 && ${out} == *"::error::"*"inesperado"* ]] && ok "un código desconocido sale igual y se marca como inesperado" || bad "código 7: salida ${rc}: ${out}"
rm -f "${SB}/next-exit"
rc=0
out=$(VS_PORT=$((PORT + 100)) viascript staging status 2>&1) || rc=$?
[[ ${rc} -eq 255 && ${out} == *"::error::No se pudo conectar"* ]] && ok "sin conexión: 255 con su ::error::" || bad "sin conexión: salida ${rc}: ${out}"
echo "[127.0.0.1]:${PORT} $(cut -d' ' -f1,2 "${WORK}/key_control.pub")" > "${WORK}/known_hosts.bad"
before=$(calls)
rc=0
out=$(DEPLOY_KNOWN_HOSTS=$(< "${WORK}/known_hosts.bad") DEPLOY_HOST=127.0.0.1 DEPLOY_PORT=${PORT} DEPLOY_SSH_KEY=$(< "${WORK}/key_staging") \
  TMPDIR=${WORK}/tmp bash "${ROOT}/.github/scripts/deploy-ssh.sh" status 2>&1) || rc=$?
[[ ${rc} -eq 255 && $(calls) == "${before}" ]] && ok "con otra huella del servidor no se conecta (StrictHostKeyChecking)" || bad "huella distinta: salida ${rc}: ${out}"
# Un servidor del que no se conoce ninguna huella (known_hosts de otro servidor): no hay a quién creerle
echo "[127.0.0.2]:${PORT} $(cut -d' ' -f1,2 "${WORK}/key_host.pub")" > "${WORK}/known_hosts.other"
rc=0
out=$(DEPLOY_KNOWN_HOSTS=$(< "${WORK}/known_hosts.other") DEPLOY_HOST=127.0.0.1 DEPLOY_PORT=${PORT} DEPLOY_SSH_KEY=$(< "${WORK}/key_staging") \
  TMPDIR=${WORK}/tmp bash "${ROOT}/.github/scripts/deploy-ssh.sh" status 2>&1) || rc=$?
[[ ${rc} -eq 255 && $(calls) == "${before}" ]] && ok "con un servidor sin huella conocida no se conecta" || bad "huella desconocida: salida ${rc}: ${out}"
rc=0
out=$(DEPLOY_SSH_KEY="" DEPLOY_HOST=127.0.0.1 DEPLOY_KNOWN_HOSTS=x bash "${ROOT}/.github/scripts/deploy-ssh.sh" status 2>&1) || rc=$?
[[ ${rc} -ne 0 && ${out} == *"Falta DEPLOY_SSH_KEY"* ]] && ok "sin DEPLOY_SSH_KEY lo dice y falla" || bad "sin DEPLOY_SSH_KEY: salida ${rc}: ${out}"
[[ -z $(ls -A "${WORK}/tmp") ]] && ok "el cliente borra su clave temporal" || bad "el cliente dejó ficheros en el directorio temporal: $(ls -A "${WORK}/tmp")"

# ---------------------------------------------------------------- reenvíos

echo "-- reenvíos de puertos y de agente"
probe() { # el banner SSH por un puerto local: si llega, el reenvío funciona
  timeout 5 bash -c "exec 3<> /dev/tcp/127.0.0.1/$1; head -c 7 <&3" 2> /dev/null || true
}
fwd_port=$((PORT + 200))
for key in control staging prod; do
  (EXEC="exec" rawssh "${key}" -N -o ExitOnForwardFailure=no -L "${fwd_port}:127.0.0.1:${PORT}" -- > /dev/null 2>&1 < /dev/null) &
  tunnel=$!
  wait_for 5 bash -c "exec 3<> /dev/tcp/127.0.0.1/${fwd_port}" || true
  banner=$(probe "${fwd_port}")
  kill "${tunnel}" > /dev/null 2>&1
  wait "${tunnel}" 2> /dev/null
  if [[ ${key} == control ]]; then
    [[ ${banner} == SSH-2.0 ]] && ok "control: sin restrict, el reenvío local sí funciona (la prueba detectaría uno)" || bad "control: el reenvío local no funcionó, la prueba no sirve (${banner})"
  else
    [[ ${banner} != SSH-2.0 ]] && ok "${key}: reenvío local (-L) rechazado" || bad "${key}: el reenvío local funciona"
  fi
done
for key in control staging prod; do
  rc=0
  (EXEC="exec" rawssh "${key}" -N -o ExitOnForwardFailure=yes -R "$((PORT + 300)):127.0.0.1:${PORT}" -- > /dev/null 2>&1 < /dev/null) &
  tunnel=$!
  sleep 2
  if kill -0 "${tunnel}" 2> /dev/null; then
    kill "${tunnel}" > /dev/null 2>&1
    alive=1
  else
    alive=0
  fi
  wait "${tunnel}" 2> /dev/null || rc=$?
  if [[ ${key} == control ]]; then
    ((alive)) && ok "control: sin restrict, el reenvío remoto sí funciona" || bad "control: el reenvío remoto no funcionó, la prueba no sirve"
  else
    ((!alive)) && ok "${key}: reenvío remoto (-R) rechazado" || bad "${key}: el reenvío remoto funciona"
  fi
done
eval "$(ssh-agent -s)" > /dev/null
AGENT_PID=${SSH_AGENT_PID}
ssh-add "${WORK}/key_staging" > /dev/null 2>&1
# Con `env` de comando forzado (y las mismas opciones de la línea del repo) se ve lo que sshd le deja al comando
out=$(rawssh control -A -- 2>&1 < /dev/null)
[[ ${out} == *SSH_AUTH_SOCK=* ]] && ok "control: sin restrict, el reenvío de agente sí funciona" || bad "control: el reenvío de agente no funcionó, la prueba no sirve"
out=$(rawssh agentprobe -A -- 2>&1 < /dev/null)
[[ ${out} == *"PATH="* && ${out} != *SSH_AUTH_SOCK=* ]] && ok "con las opciones de la clave del repo, el reenvío de agente (-A) se rechaza" || bad "el reenvío de agente funciona con la clave del repo: ${out}"
for key in staging prod; do
  out=$(rawssh "${key}" -tt -- status 2>&1 < /dev/null)
  [[ ${out} == *"PTY allocation request failed"* ]] && ok "${key}: sin pty" || bad "${key}: concedió un pty: ${out}"
done
kill "${AGENT_PID}" > /dev/null 2>&1
AGENT_PID=""
# ssh vuelve antes de que deploy.sh termine cuando el servidor rechaza el pty: se espera a que no haya ejecuciones en curso
sleep 1

# ---------------------------------------------------------------- sudo

echo "-- sudo con el usuario de CI"
before=$(calls)
as_user() {
  runuser -u "${USER_NAME}" -- "$@"
}
for command in "/bin/true" "/bin/sh -c id" "${SB}/bin/gate.sh staging extra" "${SB}/bin/gate.sh dev" "${SB}/bin/gate.sh" \
  "${SB}/bin/deploy.sh staging status" "${SB}/bin/backup-lib.sh" "-u root /bin/true" "-s" "-i"; do
  rc=0
  # shellcheck disable=SC2086  # La línea se parte a propósito en palabras
  as_user sudo -n ${command} > /dev/null 2>&1 < /dev/null || rc=$?
  [[ ${rc} -ne 0 ]] && ok "sudo -n ${command##*/}: rechazado" || bad "sudo -n ${command}: el usuario de CI pudo ejecutarlo"
done
[[ $(calls) == "${before}" ]] && ok "ninguno llegó a deploy.sh" || bad "algún sudo ajeno llegó a deploy.sh ($(( $(calls) - before )) ejecuciones): $(tail -n 5 "${SB}/calls.log" | tr "\n" " ")"
listing=$(as_user sudo -n -l 2> /dev/null < /dev/null || true)
[[ $(grep -c "gate.sh" <<< "${listing}") -eq 2 && ${listing} != *"(ALL)"* && ${listing} != *"NOPASSWD: ALL"* ]] \
  && ok "sudo -l: solo las dos líneas de gate.sh" || bad "sudo -l muestra algo más: ${listing}"
rc=0
SSH_ORIGINAL_COMMAND=status OPSWATCH_PREFIX=/tmp/evil as_user sudo -n "${SB}/bin/gate.sh" staging > /dev/null 2>&1 < /dev/null || rc=$?
[[ ${rc} -eq 0 && $(calls) -eq $((before + 1)) ]] && ok "control: con SSH_ORIGINAL_COMMAND, sudo ejecuta gate.sh" || bad "control de sudo: salida ${rc}, ejecuciones $(($(calls) - before))"

# ---------------------------------------------------------------- de punta a punta con el deploy.sh de verdad

echo "-- status de punta a punta, con deploy.sh de verdad"
install -m 755 "${WORK}/real/deploy.sh" "${SB}/bin/deploy.sh"
repo_image=ghcr.io/ricardoord/opswatch
printf 'OPSWATCH_IMAGE=%s@%s\nOPSWATCH_VERSION=1.2.3\n' "${repo_image}" "${DIGEST}" > "${SB}/staging/image.env"
printf 'OPSWATCH_IMAGE=%s@%s\nOPSWATCH_VERSION=1.2.2\n' "${repo_image}" "sha256:$(printf 'c3%.0s' {1..32})" > "${SB}/staging/previous.env"
rc=0
out=$(viascript staging status 2>&1) || rc=$?
[[ ${rc} -eq 0 && ${out} =~ ^entorno=staging\ version=1\.2\.3\ digest=[^\ ]+\ salud=[^\ ]+\ anterior=1\.2\.2$ ]] \
  && ok "staging: una línea clave=valor con la versión y la anterior" || bad "status de staging: salida ${rc}: ${out}"
rc=0
out=$(viascript prod status 2>&1) || rc=$?
[[ ${rc} -eq 0 && ${out} =~ ^entorno=prod\ version=desconocida\ digest=[^\ ]+\ salud=[^\ ]+\ anterior=ninguna$ ]] \
  && ok "prod: sin estado, la versión es desconocida" || bad "status de prod: salida ${rc}: ${out}"
rc=0
out=$(viascript prod deploy 1.2.3-SNAPSHOT "${DIGEST}" "${HASH}" 2>&1) || rc=$?
[[ ${rc} -eq 10 && ! -e ${SB}/prod/image.env && ! -e ${SB}/prod/deploying.env ]] && ok "una -SNAPSHOT en prod: 10 de deploy.sh y nada cambia" || bad "SNAPSHOT en prod: salida ${rc}: ${out}"
rc=0
out=$(viascript prod rollback 2>&1) || rc=$?
[[ ${rc} -eq 13 && ${out} == *"::error::"* ]] && ok "rollback sin versión anterior: 13 y un ::error::" || bad "rollback de prod sin anterior: salida ${rc}: ${out}"
[[ ! -e ${SB}/prod/image.env && ! -e ${SB}/prod/previous.env ]] && ok "y no cambia el estado" || bad "el rollback fallido tocó el estado de prod"

finish
