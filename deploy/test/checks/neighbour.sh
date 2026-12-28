#!/usr/bin/env bash
# deploy-check: alone
# OpsWatch no puede tumbar a sus vecinos (OW-063, la regla que manda en el plan del servidor compartido). Un vecino de verdad: un
# contenedor con `restart: unless-stopped` y un sitio suyo en el mismo Caddy del sistema, más otras versiones de `age` y `rclone`
# en /usr/local/bin. Tiene que seguir igual durante:
#   - el instalador y las herramientas: install.sh no poda /opt/opswatch/tools, install-tools.sh instala ahí y se niega a escribir
#     en /usr/local/bin (también si se le pasa a mano), y lo que hay en /usr/local/bin no cambia;
#   - un Caddy con un sitio nuevo no válido, o que choca con otro (con y sin https://), o cuyo Caddyfile ya no valida:
#     caddy-site.sh no cambia nada en /etc/caddy, no recarga, y el vecino responde (un comodín `*.dominio` no es un choque).
#     Una recarga que falla deja los ficheros como estaban y recarga otra vez; un disco lleno tampoco deja nada a medias.
#     `remove` deja /etc/caddy como antes de instalar. Sin una clave de staging válida no instala (falta, vacía, ilegible
#     para caddy);
#   - un firewall roto y Docker reiniciado: con la unidad como requisito de Docker (en rojo) Docker no arranca y caen todos; con la de
#     verdad (Wants) Docker arranca igual, el vecino vuelve, y OpsWatch no corre;
#   - un `stop` de OpsWatch (solo para a OpsWatch);
#   - ningún script de deploy/bin hace nunca lo que no debe: reiniciar o parar Docker o Caddy, escribir en /usr/local/bin, tocar la
#     configuración de sshd, borrar volúmenes o redes, ni `prune`.
# Cada control, también en rojo: una copia del script SIN ese control hace lo que no debe, y la comprobación lo ve. Va solo (reinicia
# Docker y deja la pila parada unos segundos) y termina, aunque se corte, con Docker arrancado, las reglas puestas y la pila arriba.
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0. Las funciones que llaman wait_for o el trap
# (SC2317 en shellcheck antiguos, SC2329 en los nuevos) no están sin usar. Los sed con \${...} entre comillas simples son a propósito
# shellcheck disable=SC2015,SC2317,SC2329,SC2016,SC2012
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

W=${STATE}/neighbour-check
BIN=${PREFIX}/bin
FIREWALL=${BIN}/egress-firewall.sh
UNIT=opswatch-egress-firewall.service
RUN_UNITS=/run/systemd/system
NEIGHBOUR=ow-neighbour
NEIGHBOUR_PORT=19090
ENVIRONMENTS=(prod staging)
FOREIGN=(-p tcp --dport 65011 -j ACCEPT)
mkdir -p "${W}/shim" "${W}/out"
bg_pids=()
created_fakes=()

cleanup() {
  local pid fake environment
  for pid in "${bg_pids[@]}"; do
    kill "${pid}" 2> /dev/null
  done
  iptables -w -D FORWARD "${FOREIGN[@]}" 2> /dev/null
  # La unidad y todo lo que la rompe: fuera. Después las reglas, y solo entonces Docker, si la prueba lo dejó parado
  rm -rf "${RUN_UNITS}/${UNIT}.d"
  rm -f "${RUN_UNITS}/${UNIT}" "${RUN_UNITS}/docker.service.requires/${UNIT}" "${RUN_UNITS}/docker.service.wants/${UNIT}"
  systemctl daemon-reload > /dev/null 2>&1
  systemctl reset-failed docker docker.socket "${UNIT}" > /dev/null 2>&1
  "${FIREWALL}" apply > /dev/null 2>&1
  systemctl is-active --quiet docker || systemctl start docker > /dev/null 2>&1
  docker rm -f "${NEIGHBOUR}" > /dev/null 2>&1
  for fake in "${created_fakes[@]}"; do
    rm -f "${fake}"
  done
  rm -f "${PREFIX}/tools/centinela" "${BIN}/centinela" "${BIN}"/*-sin-*.sh "${BIN}"/*-mutado.sh
  for environment in "${ENVIRONMENTS[@]}"; do
    rm -f "${ETC}/${environment}/stopped"
  done
  ensure_stack
  dc_mailpit up -d --wait --wait-timeout 60 > /dev/null 2>&1
  dc_registry up -d --wait --wait-timeout 60 > /dev/null 2>&1
  mountpoint -q "${W}/small" 2> /dev/null && umount "${W}/small"
  rm -rf "${W}"
  true
}
trap cleanup EXIT
trap 'exit 130' INT TERM

ensure_stack() {
  local environment
  for environment in "${ENVIRONMENTS[@]}"; do
    OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/${environment}.test.env" \
      bash "${BIN}/supervise.sh" ensure "${environment}" > /dev/null 2>&1
  done
}
sup() {
  local action=$1 environment=$2
  RC=0
  OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/${environment}.test.env" \
    bash "${BIN}/supervise.sh" "${action}" "${environment}" > "${W}/out/sup-${action}-${environment}.txt" 2>&1 || RC=$?
}
docker_up() { docker info > /dev/null 2>&1; }
none_running() {
  [[ -z $(docker ps -q --filter "label=com.docker.compose.project=opswatch-$1" --filter status=running) ]]
}
both_healthy() {
  local service
  for service in app postgres; do
    [[ $(docker inspect -f '{{.State.Health.Status}}' "$(container_of "$1" "${service}")" 2> /dev/null) == healthy ]] || return 1
  done
}

# ---------------------------------------------------------------- el vecino

# El vecino responde por los dos sitios: su contenedor y su sitio en el Caddy del sistema
neighbour_container_ok() {
  [[ $(docker inspect -f '{{.State.Running}}' "${NEIGHBOUR}" 2> /dev/null) == true ]] \
    && [[ $(curl -sS --max-time 5 "http://127.0.0.1:${NEIGHBOUR_PORT}/" 2> /dev/null) == "neighbour ok" ]]
}
neighbour_site_ok() {
  [[ $(curl -sS --max-time 5 --cacert "${CADDY_CA}" --resolve neighbour.opswatch.test:443:127.0.0.1 https://neighbour.opswatch.test/ 2> /dev/null) == "neighbour ok" ]]
}
neighbour_ok() { neighbour_container_ok && neighbour_site_ok; }
# Una foto de /usr/local/bin: nombre, tamaño, hora y modo. Lo que no cambia, no se ha tocado
usr_local_bin() {
  find /usr/local/bin -maxdepth 1 \( -type f -o -type l \) -printf '%p %s %T@ %m\n' 2> /dev/null | LC_ALL=C sort
}
# Una foto de un directorio de configuración: contenido, modo y dueño de cada fichero
tree_of() {
  (cd "$1" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sh -c 'for f in "$@"; do printf "%s %s %s\n" "$(sha256sum < "$f" | cut -d" " -f1)" "$(stat -c "%a %U:%G" "$f")" "$f"; done' sh)
}

check_begin "El vecino"
docker rm -f "${NEIGHBOUR}" > /dev/null 2>&1
# Con la imagen de la aplicación, que trae nc (busybox): un servidor de una línea
docker run -d --name "${NEIGHBOUR}" --restart unless-stopped -p "127.0.0.1:${NEIGHBOUR_PORT}:8000" --entrypoint sh "${OPSWATCH_IMAGE}" -c \
  'while true; do printf "HTTP/1.1 200 OK\r\nContent-Length: 12\r\nConnection: close\r\n\r\nneighbour ok" | nc -l -p 8000; done' > /dev/null 2>&1
wait_for 20 neighbour_container_ok && ok "el contenedor vecino responde (restart: unless-stopped)" || bad "el contenedor vecino no responde"
wait_for 20 neighbour_site_ok && ok "el sitio vecino responde por el Caddy del sistema" || bad "el sitio vecino no responde por Caddy"
# Otras versiones de age y rclone en /usr/local/bin: las de otro servicio
for tool in age rclone; do
  if [[ ! -e /usr/local/bin/${tool} ]]; then
    printf '#!/bin/sh\necho "%s del vecino"\n' "${tool}" > "/usr/local/bin/${tool}"
    chmod 0755 "/usr/local/bin/${tool}"
    created_fakes+=("/usr/local/bin/${tool}")
  fi
done
[[ -x /usr/local/bin/age && -x /usr/local/bin/rclone ]] && ok "hay un age y un rclone en /usr/local/bin que no son de OpsWatch" || bad "no hay age o rclone en /usr/local/bin"
usr_before=$(usr_local_bin)
neighbour_started=$(docker inspect -f '{{.State.StartedAt}}' "${NEIGHBOUR}")
caddy_pid=$(systemctl show -p MainPID --value caddy)
same_neighbour() {
  [[ $(docker inspect -f '{{.State.StartedAt}}' "${NEIGHBOUR}") == "${neighbour_started}" ]] && neighbour_ok
}

# ---------------------------------------------------------------- instalar

check_begin "Instalar: install.sh y install-tools.sh"
mkdir -p "${PREFIX}/tools"
: > "${PREFIX}/tools/centinela"
: > "${BIN}/centinela"
install_out=$(bash "${ROOT}/deploy/bin/install.sh" 2>&1) && ok "install.sh sale con 0 (otra vez, sobre lo instalado)" || bad "install.sh falló: ${install_out}"
[[ -e ${PREFIX}/tools/centinela ]] && ok "install.sh no poda tools/" || bad "install.sh borró algo de tools/"
[[ ! -e ${BIN}/centinela ]] && ok "y sí poda bin/ (lo que no está en deploy/): por eso las herramientas van aparte" || bad "install.sh no podó un fichero sobrante de bin/"
rm -f "${PREFIX}/tools/centinela"
same_neighbour && ok "el vecino sigue igual tras instalar" || bad "el vecino cambió tras instalar"

# Con una descarga buena (age y rclone de verdad): por defecto, en <prefijo>/tools
tools_out=$(OPSWATCH_PREFIX="${PREFIX}" bash "${BIN}/install-tools.sh" 2>&1) && ok "install-tools.sh sin argumentos instala" || bad "install-tools.sh falló: ${tools_out}"
[[ -x ${PREFIX}/tools/age && -x ${PREFIX}/tools/age-keygen && -x ${PREFIX}/tools/rclone ]] && ok "age, age-keygen y rclone están en <prefijo>/tools" || bad "faltan herramientas en tools/"
[[ $("${PREFIX}/tools/age" --version) == v1.4.0 && $(/usr/local/bin/age) == "age del vecino" ]] \
  && ok "OpsWatch usa su age 1.4.0 y el del vecino sigue siendo el suyo" || bad "los age se mezclaron: $("${PREFIX}/tools/age" --version) y $(/usr/local/bin/age)"
[[ $(usr_local_bin) == "${usr_before}" ]] && ok "/usr/local/bin no cambió" || bad "/usr/local/bin cambió: $(diff <(echo "${usr_before}") <(usr_local_bin))"
# Los scripts los ponen primero en su PATH: backup-lib.sh
path_seen=$(env -i PATH=/usr/bin:/bin OPSWATCH_PREFIX="${PREFIX}" bash -c 'source "$1/bin/backup-lib.sh"; command -v age' _ "${PREFIX}")
[[ ${path_seen} == "${PREFIX}/tools/age" ]] && ok "los scripts de copias encuentran primero el age de OpsWatch" || bad "los scripts no encuentran el age de tools/: ${path_seen}"

# Se niega a escribir en los directorios del sistema, también si se le pasan a mano o con un rodeo
for target in /usr/local/bin /usr/local/bin/ /usr/local/bin/. /usr/bin /usr/local/sbin; do
  if out=$(bash "${BIN}/install-tools.sh" "${target}" 2>&1); then
    bad "install-tools.sh aceptó ${target}"
  elif [[ ${out} == *"no se instala en"* ]]; then
    ok "install-tools.sh se niega a instalar en ${target}"
  else
    bad "install-tools.sh con ${target} falló por otra cosa: ${out}"
  fi
done
OPSWATCH_TOOLS_DIR=/usr/local/bin bash "${BIN}/install-tools.sh" > /dev/null 2>&1 && bad "OPSWATCH_TOOLS_DIR=/usr/local/bin se aceptó" || ok "y con OPSWATCH_TOOLS_DIR=/usr/local/bin"
[[ $(usr_local_bin) == "${usr_before}" ]] && ok "/usr/local/bin sigue igual" || bad "/usr/local/bin cambió"
# En rojo: sin la guarda, el mismo comando llega a descargar para /usr/local/bin. Con un servidor de basura (la suma fijada no
# coincide) no escribe nada, pero ya no dice que se niega: la guarda es lo que lo impedía
python3 "${TESTDIR}/ping-server.py" "${W}/ping.log" "${W}/ping.port" > /dev/null 2>&1 &
bg_pids+=($!)
wait_for 10 test -s "${W}/ping.port"
mirror_port=$(< "${W}/ping.port")
sed '/^case \${dest} in$/,/^esac$/d' "${BIN}/install-tools.sh" > "${BIN}/install-tools-sin-guarda.sh"
if cmp -s "${BIN}/install-tools.sh" "${BIN}/install-tools-sin-guarda.sh"; then
  bad "la copia sin guarda es igual al script: la prueba en rojo no probaría nada"
else
  out=$(OPSWATCH_TOOLS_MIRROR="http://127.0.0.1:${mirror_port}/mirror" bash "${BIN}/install-tools-sin-guarda.sh" /usr/local/bin 2>&1) || true
  [[ ${out} == *"no coincide"* && ${out} != *"no se instala en"* ]] && ok "sin la guarda, el script llega a descargar para /usr/local/bin: la comprobación de arriba discrimina" \
    || bad "sin la guarda no se ve la diferencia: ${out}"
fi
rm -f "${BIN}/install-tools-sin-guarda.sh"
[[ $(usr_local_bin) == "${usr_before}" ]] && ok "/usr/local/bin sigue igual (el servidor de basura no instaló nada)" || bad "/usr/local/bin cambió"

# ---------------------------------------------------------------- Caddy: sitios no válidos

check_begin "Caddy: caddy-site.sh sobre copias de /etc/caddy"
SITE=${BIN}/caddy-site.sh
# Un systemctl de pega: `reload caddy` no recarga nada (y cuenta las llamadas, y puede fallar la primera); lo demás va al de verdad
cat > "${W}/shim/systemctl" << EOF
#!/usr/bin/env bash
if [[ \$1 == reload && \$2 == caddy ]]; then
  echo reload >> "${W}/reloads.log"
  if [[ -f "${W}/fail-next-reload" ]]; then
    rm -f "${W}/fail-next-reload"
    exit 1
  fi
  exit 0
fi
exec $(command -v systemctl) "\$@"
EOF
chmod 0755 "${W}/shim/systemctl"
reloads() { if [[ -f ${W}/reloads.log ]]; then wc -l < "${W}/reloads.log"; else echo 0; fi; }

BASE_CADDYFILE='{
	local_certs
}

https://neighbour.opswatch.test {
	respond "neighbour ok" 200
}
'
# new_dir <nombre> [Caddyfile]: un directorio de Caddy de pruebas
new_dir() {
  local dir=${W}/$1
  rm -rf "${dir}"
  mkdir -p "${dir}"
  printf '%s' "${2-${BASE_CADDYFILE}}" > "${dir}/Caddyfile"
  chmod 0644 "${dir}/Caddyfile"
  echo "${dir}"
}
# site <nombre> <directorio> <acción> [variables…]: caddy-site.sh sobre un directorio. Salida en out/site-<nombre>.txt, código en RC
site() {
  local name=$1 dir=$2 action=$3
  shift 3
  RC=0
  env OPSWATCH_SYSTEMCTL="${W}/shim/systemctl" OPSWATCH_CADDY_DIR="${dir}" OPSWATCH_BACKUPS="${W}/bk-${name}" OPSWATCH_RUN="${W}" \
    OPSWATCH_PROD_DOMAIN="${PROD_HOST}" OPSWATCH_STAGING_DOMAIN="${STAGING_HOST}" "$@" \
    bash "${SITE_SCRIPT:-${SITE}}" "${action}" > "${W}/out/site-${name}.txt" 2>&1 || RC=$?
}
chmod 0755 "${W}"

dir=$(new_dir c1)
snap_c1=$(tree_of "${dir}")
site first "${dir}" install
[[ ${RC} -eq 0 && -f ${dir}/opswatch.caddy && $(grep -c '^import opswatch.caddy$' "${dir}/Caddyfile") -eq 1 ]] && ok "install: instala opswatch.caddy y la línea import, una vez" || bad "install salió con ${RC}: $(< "${W}/out/site-first.txt")"
[[ $(reloads) -eq 1 ]] && ok "recarga una vez (systemctl reload caddy)" || bad "recargas: $(reloads)"
grep -q "${PROD_HOST}" "${dir}/opswatch.caddy" && grep -q "${STAGING_HOST}" "${dir}/opswatch.caddy" && ! grep -Eq '@@[A-Z_]+@@' "${dir}/opswatch.caddy" \
  && ok "los dominios y la clave están sustituidos" || bad "opswatch.caddy sigue con marcadores"
[[ -d ${W}/bk-first/caddy ]] && ok "deja la copia de lo anterior en <copias>/caddy/" || bad "no guardó copia de lo anterior"
site again "${dir}" install
[[ ${RC} -eq 0 && $(< "${W}/out/site-again.txt") == *"Sin cambios"* && $(reloads) -eq 1 ]] && ok "otra vez: sin cambios y sin recargar" || bad "la segunda instalación: ${RC}, recargas $(reloads): $(< "${W}/out/site-again.txt")"
site gone "${dir}" remove
[[ ${RC} -eq 0 && $(tree_of "${dir}") == "${snap_c1}" ]] && ok "remove deja el directorio como antes de instalar (mismo contenido, modo y dueño)" || bad "remove no devolvió el directorio: $(diff <(echo "${snap_c1}") <(tree_of "${dir}"))"
[[ $(reloads) -eq 2 ]] && ok "y recarga" || bad "recargas tras remove: $(reloads)"
site gone-again "${dir}" remove
[[ ${RC} -eq 0 && $(< "${W}/out/site-gone-again.txt") == *"Sin cambios"* ]] && ok "un segundo remove no cambia nada" || bad "el segundo remove: ${RC}: $(< "${W}/out/site-gone-again.txt")"

# Un sitio no válido: la plantilla rota. No se escribe nada, no se recarga, y el vecino responde
mkdir -p "${W}/prefix-bad/caddy" "${W}/prefix-bad/bin"
{ cat "${PREFIX}/caddy/opswatch.caddy"; printf '\nsitio-roto.example {\n\treverse_proxy {{\n'; } > "${W}/prefix-bad/caddy/opswatch.caddy"
dir=$(new_dir c2)
snap=$(tree_of "${dir}")
reloads_before=$(reloads)
site bad "${dir}" install OPSWATCH_PREFIX="${W}/prefix-bad"
[[ ${RC} -eq 1 ]] && ok "un sitio no válido: install sale con 1" || bad "install con un sitio roto salió con ${RC}: $(< "${W}/out/site-bad.txt")"
[[ $(tree_of "${dir}") == "${snap}" ]] && ok "no cambió nada del directorio de Caddy" || bad "el directorio cambió"
[[ ! -d ${W}/bk-bad ]] && [[ $(reloads) -eq ${reloads_before} ]] && ok "ni copia ni recarga: no llegó a escribir" || bad "hubo copia o recarga con un sitio roto"
[[ $(< "${W}/out/site-bad.txt") == *"No se cambió nada"* ]] && ok "y lo dice" || bad "no dice que no cambió nada: $(< "${W}/out/site-bad.txt")"
neighbour_ok && ok "el vecino responde" || bad "el vecino no responde"
# En rojo: sin validar, el mismo sitio roto se escribe (y se recargaría)
sed 's/^validate_copy() {$/validate_copy() {\n  return 0/' "${SITE}" > "${BIN}/caddy-site-sin-validar.sh"
if cmp -s "${SITE}" "${BIN}/caddy-site-sin-validar.sh"; then
  bad "la copia sin validar es igual al script"
else
  dir_red=$(new_dir c2red)
  SITE_SCRIPT=${BIN}/caddy-site-sin-validar.sh site red "${dir_red}" install OPSWATCH_PREFIX="${W}/prefix-bad"
  [[ -f ${dir_red}/opswatch.caddy ]] && ok "sin validar, el sitio roto se escribe en /etc/caddy: la prueba de arriba discrimina" || bad "sin validar tampoco se escribió: la prueba no probaría nada"
fi
rm -f "${BIN}/caddy-site-sin-validar.sh"

# Un vecino que registra en un fichero que todavía no existe: `caddy validate` lo abre al aprovisionar. Si lo hiciera root, el
# fichero sería suyo y Caddy (usuario caddy) no podría escribirlo después: el vecino perdería su registro (o no cargaría)
LOGDIR=${W}/logs
install -d -m 0755 -o caddy -g caddy "${LOGDIR}"
LOG_CADDYFILE="${BASE_CADDYFILE}
https://logging.opswatch.test {
	respond \"con registro\" 200
	log {
		output file ${LOGDIR}/vecino.log
	}
}
"
for action_ in check install; do
  rm -f "${LOGDIR}/vecino.log"
  dir=$(new_dir "log-${action_}" "${LOG_CADDYFILE}")
  site "log-${action_}" "${dir}" "${action_}"
  owner=$(stat -c %U "${LOGDIR}/vecino.log" 2> /dev/null || echo ninguno)
  [[ ${RC} -eq 0 && ${owner} != root ]] && ok "${action_} con un vecino que registra en un fichero nuevo: sale con 0 y el fichero no es de root (${owner})" \
    || bad "${action_} con un registro nuevo: ${RC}, dueño del fichero ${owner}: $(< "${W}/out/site-log-${action_}.txt")"
done
# En rojo: validando como root, el fichero del vecino queda de root
sed 's/runuser -u "\${user}" -- env /env /' "${SITE}" > "${BIN}/caddy-site-sin-usuario.sh"
if cmp -s "${SITE}" "${BIN}/caddy-site-sin-usuario.sh"; then
  bad "la copia que valida como root es igual al script"
else
  rm -f "${LOGDIR}/vecino.log"
  dir_red=$(new_dir logred "${LOG_CADDYFILE}")
  SITE_SCRIPT=${BIN}/caddy-site-sin-usuario.sh site red-user "${dir_red}" check
  [[ $(stat -c %U "${LOGDIR}/vecino.log" 2> /dev/null) == root ]] && ok "validando como root, el fichero de registro del vecino queda de root: la prueba de arriba discrimina" \
    || bad "validando como root el fichero no quedó de root: la prueba no probaría nada ($(< "${W}/out/site-red-user.txt"))"
fi
rm -f "${BIN}/caddy-site-sin-usuario.sh" "${LOGDIR}/vecino.log"

# Un Caddyfile que es un enlace simbólico: put_file lo sustituiría por un fichero, y se niega antes de cambiar nada
dir=$(new_dir c8)
mv "${dir}/Caddyfile" "${dir}/Caddyfile.real"
ln -s Caddyfile.real "${dir}/Caddyfile"
snap=$(tree_of "${dir}")
reloads_before=$(reloads)
for action_ in check install; do
  site "link-${action_}" "${dir}" "${action_}"
  [[ ${RC} -eq 1 && -L ${dir}/Caddyfile && $(tree_of "${dir}") == "${snap}" && $(< "${W}/out/site-link-${action_}.txt") == *"enlace simbólico"* ]] \
    && ok "un Caddyfile enlace simbólico: ${action_} sale con 1, lo dice y no cambia nada (el enlace sigue siendo un enlace)" \
    || bad "${action_} con un Caddyfile enlace: ${RC}: $(< "${W}/out/site-link-${action_}.txt")"
done
[[ ! -d ${W}/bk-link-install && $(reloads) -eq ${reloads_before} ]] && ok "ni copia ni recarga" || bad "hubo copia o recarga con un Caddyfile enlace"
# En rojo: sin la guarda, install sustituye el enlace por un fichero
sed '/^\[\[ ! -L \${caddyfile} \]\] || fail/d' "${SITE}" > "${BIN}/caddy-site-sin-enlace.sh"
if cmp -s "${SITE}" "${BIN}/caddy-site-sin-enlace.sh"; then
  bad "la copia sin la guarda del enlace es igual al script"
else
  dir_red=$(new_dir c8red)
  mv "${dir_red}/Caddyfile" "${dir_red}/Caddyfile.real"
  ln -s Caddyfile.real "${dir_red}/Caddyfile"
  SITE_SCRIPT=${BIN}/caddy-site-sin-enlace.sh site red-link "${dir_red}" install
  [[ ! -L ${dir_red}/Caddyfile && -f ${dir_red}/Caddyfile ]] && ok "sin la guarda, install sustituye el enlace por un fichero: la prueba de arriba discrimina" \
    || bad "sin la guarda el enlace sigue siendo un enlace: la prueba no probaría nada ($(< "${W}/out/site-red-link.txt"))"
fi
rm -f "${BIN}/caddy-site-sin-enlace.sh"

# Un sitio que choca con otro del servidor: el dominio de OpsWatch ya lo sirve otro sitio. Caddy valida las dos formas
# (compara las claves como texto), y por eso las mira `caddy adapt`: con `https://`, sin esquema (el de staging, para cubrir
# los dos dominios)
for case_ in "https|https://${PROD_HOST}|${PROD_HOST}" "plano|${STAGING_HOST}|${STAGING_HOST}"; do
  IFS='|' read -r name address domain <<< "${case_}"
  dir=$(new_dir "clash-${name}" "${BASE_CADDYFILE}
${address} {
	respond \"de otro\" 200
}
")
  snap=$(tree_of "${dir}")
  site "clash-${name}" "${dir}" install
  [[ ${RC} -eq 1 && $(tree_of "${dir}") == "${snap}" ]] \
    && ok "un sitio ${address} que choca con otro del servidor: install sale con 1 y no cambia nada" \
    || bad "con un sitio ${address} que choca: ${RC}: $(< "${W}/out/site-clash-${name}.txt")"
  [[ $(< "${W}/out/site-clash-${name}.txt") == *"el dominio ${domain} ya lo sirve otro sitio"* ]] \
    && ok "y dice qué dominio es" \
    || bad "no dice qué dominio choca: $(< "${W}/out/site-clash-${name}.txt")"
  site "clash-${name}-check" "${dir}" check
  [[ ${RC} -eq 1 ]] && ok "check también lo rechaza" || bad "check con un sitio ${address} que choca salió con ${RC}"
done
# Un comodín y un sitio sin host (solo el puerto) no son un choque
dir=$(new_dir clash-wild "${BASE_CADDYFILE}
*.${PROD_HOST#*.} {
	respond \"comodin\" 200
}
:8089 {
	respond \"sin host\" 200
}
")
site clash-wild "${dir}" install
[[ ${RC} -eq 0 && -f ${dir}/opswatch.caddy ]] \
  && ok "un comodín (*.dominio) y un sitio sin host no son un choque: se instala" \
  || bad "con un comodín y un sitio sin host: ${RC}: $(< "${W}/out/site-clash-wild.txt")"
# En rojo: sin la comprobación, el sitio que choca se instala
sed '/^  check_domain_clash "\${baseline}"$/d' "${SITE}" > "${BIN}/caddy-site-sin-choque.sh"
if cmp -s "${SITE}" "${BIN}/caddy-site-sin-choque.sh"; then
  bad "la copia sin la comprobación de choques es igual al script"
else
  dir_red=$(new_dir clash-red "${BASE_CADDYFILE}
https://${PROD_HOST} {
	respond \"de otro\" 200
}
")
  SITE_SCRIPT=${BIN}/caddy-site-sin-choque.sh site red-clash "${dir_red}" install
  [[ -f ${dir_red}/opswatch.caddy ]] \
    && ok "sin la comprobación, el sitio que choca se instala (Caddy lo valida): la prueba de arriba discrimina" \
    || bad "sin la comprobación tampoco se instaló: la prueba no probaría nada ($(< "${W}/out/site-red-clash.txt"))"
fi
rm -f "${BIN}/caddy-site-sin-choque.sh"

# Un Caddyfile que ya no valida por sí solo: el fallo no es de OpsWatch, y se dice
dir=$(new_dir c4 "${BASE_CADDYFILE}
sitio-ajeno.example {
	directiva_que_no_existe
}
")
snap=$(tree_of "${dir}")
site foreign "${dir}" install
[[ ${RC} -eq 1 && $(tree_of "${dir}") == "${snap}" && $(< "${W}/out/site-foreign.txt") == *"ni siquiera sin OpsWatch"* ]] \
  && ok "un Caddyfile que ya no valida sin OpsWatch: sale con 1, no toca nada y lo dice" || bad "con un Caddyfile ya roto: ${RC}: $(< "${W}/out/site-foreign.txt")"

# La recarga que falla: vuelve a lo anterior y recarga otra vez
dir=$(new_dir c5)
snap=$(tree_of "${dir}")
: > "${W}/fail-next-reload"
reloads_before=$(reloads)
site reloadfail "${dir}" install
[[ ${RC} -eq 2 ]] && ok "una recarga que falla: install sale con 2" || bad "con la recarga fallida salió con ${RC}: $(< "${W}/out/site-reloadfail.txt")"
[[ $(tree_of "${dir}") == "${snap}" ]] && ok "los ficheros quedan como estaban (sin opswatch.caddy ni import)" || bad "los ficheros no se restauraron: $(diff <(echo "${snap}") <(tree_of "${dir}"))"
[[ $(($(reloads) - reloads_before)) -eq 2 ]] && ok "y recarga otra vez, ya con lo anterior (dos recargas)" || bad "recargas: $(($(reloads) - reloads_before))"
# En rojo: sin volver a lo anterior, los ficheros se quedan con el sitio que no cargó
sed 's/^  restore_backup || true$/  :/' "${SITE}" > "${BIN}/caddy-site-sin-volver.sh"
if cmp -s "${SITE}" "${BIN}/caddy-site-sin-volver.sh"; then
  bad "la copia sin rollback es igual al script"
else
  dir_red=$(new_dir c5red)
  : > "${W}/fail-next-reload"
  SITE_SCRIPT=${BIN}/caddy-site-sin-volver.sh site red2 "${dir_red}" install
  [[ -f ${dir_red}/opswatch.caddy ]] && ok "sin volver a lo anterior, el sitio que no cargó se queda en /etc/caddy: la prueba de arriba discrimina" || bad "sin rollback tampoco quedó: la prueba no probaría nada"
fi
rm -f "${BIN}/caddy-site-sin-volver.sh" "${W}/fail-next-reload"

# Un Caddyfile 0640 de root:caddy: Caddy lo lee por el grupo. La copia de la validación conserva el dueño, el grupo y el modo
dir=$(new_dir c9)
chown root:caddy "${dir}/Caddyfile"
chmod 0640 "${dir}/Caddyfile"
site perm "${dir}" check
[[ ${RC} -eq 0 ]] \
  && ok "un Caddyfile 0640 de root:caddy valida (la copia conserva el grupo)" \
  || bad "con un Caddyfile 0640 de root:caddy: ${RC}: $(< "${W}/out/site-perm.txt")"
# En rojo: con `install -m`, la copia queda de root:root, que Caddy no puede leer
sed 's|^  cat "\${main}" > "\(.*\)"$|  install -m "$(stat -c %a "${caddyfile}")" "${main}" "\1"|' "${SITE}" > "${BIN}/caddy-site-sin-dueno.sh"
if cmp -s "${SITE}" "${BIN}/caddy-site-sin-dueno.sh"; then
  bad "la copia que no conserva el dueño es igual al script"
else
  SITE_SCRIPT=${BIN}/caddy-site-sin-dueno.sh site red-perm "${dir}" check
  [[ ${RC} -ne 0 ]] \
    && ok "sin conservar el dueño, el mismo Caddyfile 0640 no valida: la prueba de arriba discrimina" \
    || bad "sin conservar el dueño también valida: la prueba no probaría nada"
fi
rm -f "${BIN}/caddy-site-sin-dueno.sh"

# Un disco lleno: un sistema de ficheros de dos páginas, con el Caddyfile en una y sin sitio para opswatch.caddy (5 KB). Sin
# la guarda de put_file, `cat` falla, el `mv` pone el fichero truncado y el script dice que todo fue bien
mkdir -p "${W}/small"
if mount -t tmpfs -o size=8k,mode=0755 tmpfs "${W}/small"; then
  printf '%s' "${BASE_CADDYFILE}" > "${W}/small/Caddyfile"
  chmod 0644 "${W}/small/Caddyfile"
  snap=$(tree_of "${W}/small")
  site full "${W}/small" install
  [[ ${RC} -eq 1 && $(tree_of "${W}/small") == "${snap}" ]] \
    && ok "con el disco lleno, install sale con 1 y deja el directorio como estaba (ni fichero truncado ni temporales)" \
    || bad "con el disco lleno: ${RC}: $(< "${W}/out/site-full.txt") $(ls -la "${W}/small")"
  [[ $(< "${W}/out/site-full.txt") == *"no se pudo escribir"* ]] \
    && ok "y dice que no pudo escribir" \
    || bad "no dice por qué: $(< "${W}/out/site-full.txt")"
  sed 's/^  if ! { cat "\${from}" > "\${tmp}" .*$/  if ! { cat "${from}" > "${tmp}" || true; }; then/' "${SITE}" > "${BIN}/caddy-site-sin-cmp.sh"
  if cmp -s "${SITE}" "${BIN}/caddy-site-sin-cmp.sh"; then
    bad "la copia sin la guarda de escritura es igual al script"
  else
    SITE_SCRIPT=${BIN}/caddy-site-sin-cmp.sh site red-full "${W}/small" install
    [[ ${RC} -eq 0 && -f ${W}/small/opswatch.caddy && $(stat -c %s "${W}/small/opswatch.caddy") -le 4096 ]] \
      && ok "sin la guarda, se instala un opswatch.caddy truncado ($(stat -c %s "${W}/small/opswatch.caddy") bytes) y sale con 0: la prueba de arriba discrimina" \
      || bad "sin la guarda no quedó un fichero truncado: ${RC}: $(< "${W}/out/site-red-full.txt")"
  fi
  rm -f "${BIN}/caddy-site-sin-cmp.sh"
  umount "${W}/small"
else
  bad "no se pudo montar un tmpfs pequeño para la prueba del disco lleno"
fi

# Sin una clave de staging válida no instala
dir=$(new_dir c6)
snap=$(tree_of "${dir}")
make_key_dir() {
  local name=$1 mode=$2 group=$3 content=$4
  mkdir -p "${W}/etc-${name}/caddy"
  chmod 0711 "${W}/etc-${name}"
  chown "root:caddy" "${W}/etc-${name}/caddy"
  chmod 0710 "${W}/etc-${name}/caddy"
  if [[ ${content} != "(ninguno)" ]]; then
    printf '%s' "${content}" > "${W}/etc-${name}/caddy/staging-key"
    chown "root:${group}" "${W}/etc-${name}/caddy/staging-key"
    chmod "${mode}" "${W}/etc-${name}/caddy/staging-key"
  fi
}
good_key=$(openssl rand -hex 32)
make_key_dir buena 0440 caddy "${good_key}"
site key-good "${dir}" check OPSWATCH_ETC="${W}/etc-buena"
[[ ${RC} -eq 0 ]] && ok "con una clave buena (0440 de root y del grupo caddy), check pasa" || bad "check con una clave buena: ${RC}: $(< "${W}/out/site-key-good.txt")"
for case_ in "falta|0440|caddy|(ninguno)" "vacia|0440|caddy|" "ilegible|0400|root|${good_key}" "corta|0440|caddy|abc" "con-espacio|0440|caddy|abcdefghijklmnop qrstuvwxyz"; do
  IFS='|' read -r name mode group content <<< "${case_}"
  make_key_dir "${name}" "${mode}" "${group}" "${content}"
  site "key-${name}" "${dir}" install OPSWATCH_ETC="${W}/etc-${name}"
  [[ ${RC} -eq 1 && $(tree_of "${dir}") == "${snap}" ]] && ok "clave ${name}: install sale con 1 y no escribe nada" || bad "clave ${name}: salió con ${RC}: $(< "${W}/out/site-key-${name}.txt")"
done
# En rojo: sin la comprobación de la clave, una vacía se instala (y staging quedaría con la guarda como única defensa)
sed '/\[\[ \${key} =~/,/está vacía o no es una clave válida/d' "${SITE}" > "${BIN}/caddy-site-sin-clave.sh"
if cmp -s "${SITE}" "${BIN}/caddy-site-sin-clave.sh"; then
  bad "la copia sin comprobar la clave es igual al script"
else
  dir_red=$(new_dir c6red)
  SITE_SCRIPT=${BIN}/caddy-site-sin-clave.sh site red3 "${dir_red}" install OPSWATCH_ETC="${W}/etc-vacia"
  [[ -f ${dir_red}/opswatch.caddy ]] && ok "sin la comprobación, una clave vacía se instala: la prueba de arriba discrimina" || bad "sin la comprobación tampoco se instaló ($(< "${W}/out/site-red3.txt"))"
fi
rm -f "${BIN}/caddy-site-sin-clave.sh"
neighbour_ok && ok "el vecino sigue respondiendo" || bad "el vecino dejó de responder"

# El de verdad: /etc/caddy ya tiene los sitios (run.sh up). Instalar otra vez no cambia nada ni recarga
real_before=$(tree_of /etc/caddy)
if real_out=$(OPSWATCH_PROD_DOMAIN="${PROD_HOST}" OPSWATCH_STAGING_DOMAIN="${STAGING_HOST}" bash "${SITE}" install 2>&1) && [[ ${real_out} == *"Sin cambios"* ]]; then
  ok "en el /etc/caddy de verdad, instalar de nuevo es un «sin cambios»"
else
  bad "install sobre /etc/caddy: ${real_out}"
fi
[[ $(tree_of /etc/caddy) == "${real_before}" ]] && [[ $(systemctl show -p MainPID --value caddy) == "${caddy_pid}" ]] && ok "/etc/caddy igual y Caddy sigue siendo el mismo proceso" || bad "/etc/caddy o el proceso de Caddy cambiaron"
neighbour_ok && ok "el vecino responde" || bad "el vecino no responde"

# ---------------------------------------------------------------- firewall roto y Docker reiniciado

check_begin "Un firewall roto y Docker reiniciado: la unidad como requisito de Docker (en rojo) y la de verdad"
if [[ ! -d /run/systemd/system ]]; then
  bad "este equipo no corre systemd: no se puede probar la unidad"
  finish
fi
UNIT_FILE=${PREFIX}/systemd/${UNIT}
# En rojo: la unidad como requisito de Docker (RequiredBy) y atada a él (PartOf), con la ruta de la instalación de pruebas
cat > "${UNIT_FILE}" << EOF
[Unit]
Description=Firewall de salida de OpsWatch (como requisito de Docker, en rojo)
Before=docker.service
After=network-pre.target
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=${FIREWALL} apply

[Install]
RequiredBy=docker.service
EOF
systemctl daemon-reload
systemctl enable --runtime --now "${UNIT_FILE}" > /dev/null 2>&1 && ok "la unidad se activa con enable --now de un fichero de <prefijo>/systemd, como en el runbook" || bad "enable --now falló"
[[ -L ${RUN_UNITS}/docker.service.requires/${UNIT} ]] && ok "queda el enlace en docker.service.requires/" || bad "no hay enlace en docker.service.requires/"
[[ " $(systemctl show -p Requires --value docker.service) " == *" ${UNIT} "* ]] && ok "docker.service REQUIERE la unidad" || bad "docker.service no requiere la unidad"
# La rompe: como requisito, Docker (y con él, el vecino) no arranca. Es el problema que la unidad de verdad evita
mkdir -p "${RUN_UNITS}/${UNIT}.d"
printf '[Service]\nExecStart=\nExecStart=/bin/false\n' > "${RUN_UNITS}/${UNIT}.d/fail.conf"
systemctl daemon-reload
"${FIREWALL}" remove > /dev/null
systemctl restart docker > /dev/null 2>&1 && bad "con la unidad rota como requisito, Docker arrancó" || ok "con la unidad rota como requisito, Docker NO arranca: caen todos los servicios (el problema que se evita)"
neighbour_container_ok && bad "el vecino sigue respondiendo con Docker parado" || ok "el vecino cae con Docker (por eso la unidad no es requisito de Docker)"
# La unidad de verdad (deploy/systemd), activada como la activa el runbook: sale la anterior y entra ella. Se copia como lo hace
# install.sh (que necesita Docker en marcha, y ahora no lo está)
systemctl disable --runtime "${UNIT}" > /dev/null 2>&1
rm -f "${RUN_UNITS}/docker.service.requires/${UNIT}" "${RUN_UNITS}/${UNIT}"
install -m 0644 -o 0 -g 0 "${ROOT}/deploy/systemd/${UNIT}" "${UNIT_FILE}"
# Solo las directivas: los comentarios de la unidad nombran las que no lleva
grep -qx 'WantedBy=docker.service' "${UNIT_FILE}" && ! grep -qE '^(RequiredBy|Requires|PartOf)=' "${UNIT_FILE}" \
  && ok "la unidad de deploy/systemd es de las de Wants (WantedBy, sin RequiredBy, Requires ni PartOf)" \
  || bad "la unidad de deploy/systemd no es de Wants: $(grep -E '^(WantedBy|RequiredBy|Requires|PartOf)=' "${UNIT_FILE}" | tr '\n' ' ')"
systemctl daemon-reload
systemctl enable --runtime "${UNIT_FILE}" > /dev/null 2>&1 && ok "se activa con enable de un fichero de <prefijo>/systemd, como en el runbook" || bad "enable falló"
[[ -L ${RUN_UNITS}/docker.service.wants/${UNIT} && ! -e ${RUN_UNITS}/docker.service.requires/${UNIT} ]] && ok "el enlace queda en docker.service.wants/, no en requires/" || bad "enlaces: $(ls -la "${RUN_UNITS}"/docker.service.* 2>&1 | head -5)"
systemctl daemon-reload
[[ " $(systemctl show -p Requires --value docker.service) " != *" ${UNIT} "* ]] && ok "docker.service no requiere la unidad" || bad "docker.service requiere la unidad"
# La unidad sigue rota (el parche) y Docker arranca igual
systemctl reset-failed docker docker.socket "${UNIT}" > /dev/null 2>&1
systemctl start docker > /dev/null 2>&1 && ok "con la unidad rota, Docker arranca" || bad "con la unidad rota, Docker sigue sin arrancar"
wait_for 120 docker_up && ok "Docker responde" || bad "Docker no responde"
wait_for 60 neighbour_container_ok && ok "el vecino vuelve (unless-stopped) y responde" || bad "el vecino no volvió con Docker"
neighbour_site_ok && ok "el sitio vecino del Caddy responde" || bad "el sitio vecino no responde"
if none_running prod && none_running staging; then
  ok "OpsWatch no corre: sin reglas no sale ninguno (restart: \"no\")"
else
  bad "corre algún contenedor de OpsWatch sin las reglas"
fi
"${FIREWALL}" check > /dev/null 2>&1 && bad "las reglas están puestas con la unidad rota" || ok "las reglas no están (la unidad no las puso)"
[[ $(usr_local_bin) == "${usr_before}" ]] && ok "/usr/local/bin igual" || bad "/usr/local/bin cambió"

# La unidad colgada, no rota: con su límite (45 s en la de verdad, 5 s aquí) Docker arranca igual y el vecino vuelve
[[ $(systemctl show -p TimeoutStartUSec --value "${UNIT}") == 45s ]] \
  && ok "la unidad de verdad tiene TimeoutStartSec=45" \
  || bad "TimeoutStartUSec es $(systemctl show -p TimeoutStartUSec --value "${UNIT}")"
printf '[Service]\nExecStart=\nExecStart=/bin/sleep infinity\nTimeoutStartSec=5\n' > "${RUN_UNITS}/${UNIT}.d/fail.conf"
systemctl daemon-reload
hang_start=${SECONDS}
timeout 90 systemctl restart docker > /dev/null 2>&1 \
  && ok "con la unidad colgada, systemctl restart docker termina ($((SECONDS - hang_start)) s)" \
  || bad "con la unidad colgada, systemctl restart docker no terminó o falló"
wait_for 120 docker_up && ok "Docker responde con la unidad colgada" || bad "Docker no responde con la unidad colgada"
wait_for 60 neighbour_container_ok \
  && ok "el vecino vuelve (unless-stopped) y responde" \
  || bad "el vecino no volvió con la unidad colgada"
systemctl is-failed --quiet "${UNIT}" \
  && ok "la unidad quedó en fallo por el tiempo (se ve en systemctl --failed)" \
  || bad "la unidad no figura en fallo"
printf '[Service]\nExecStart=\nExecStart=/bin/false\n' > "${RUN_UNITS}/${UNIT}.d/fail.conf"
systemctl daemon-reload

# Y el firewall que el vigilante no puede aplicar: OpsWatch para, el vecino sigue
iptables -w -I FORWARD 1 "${FOREIGN[@]}"
sup ensure staging
[[ ${RC} -eq 1 && $(< "${W}/out/sup-ensure-staging.txt") == *"no se pudo aplicar"* ]] && ok "con el firewall roto, el vigilante sale con 1 y no levanta staging" || bad "ensure con el firewall roto: ${RC}: $(< "${W}/out/sup-ensure-staging.txt")"
none_running staging && ok "staging sigue parado" || bad "staging corre con el firewall roto"
neighbour_ok && ok "el vecino responde" || bad "el vecino no responde"
iptables -w -D FORWARD "${FOREIGN[@]}"
rm -rf "${RUN_UNITS}/${UNIT}.d"
systemctl daemon-reload
systemctl reset-failed "${UNIT}" > /dev/null 2>&1
ensure_stack
dc_mailpit up -d --wait --wait-timeout 60 > /dev/null 2>&1
dc_registry up -d --wait --wait-timeout 60 > /dev/null 2>&1
wait_for 240 both_healthy prod && wait_for 240 both_healthy staging && ok "arreglado el firewall, el vigilante levanta los dos entornos" || bad "los entornos no volvieron"
neighbour_container_ok && neighbour_site_ok && ok "el vecino, igual" || bad "el vecino dejó de responder"
# El vecino se reinició con Docker: lo que valía antes (la hora de arranque) ya no
neighbour_started=$(docker inspect -f '{{.State.StartedAt}}' "${NEIGHBOUR}")

# ---------------------------------------------------------------- stop

check_begin "Parar OpsWatch no toca al vecino"
sup stop staging
sup stop prod
if none_running staging && none_running prod; then ok "los dos entornos parados"; else bad "alguno sigue en marcha"; fi
same_neighbour && ok "el vecino no se tocó (mismo contenedor, mismo arranque, su sitio responde)" || bad "el vecino cambió con el stop"
[[ $(systemctl show -p MainPID --value caddy) == "${caddy_pid}" ]] && ok "Caddy sigue siendo el mismo proceso" || bad "Caddy cambió de proceso"
sup start staging
sup start prod
wait_for 240 both_healthy prod && wait_for 240 both_healthy staging && ok "start los devuelve" || bad "start no los devolvió"
same_neighbour && ok "el vecino, igual" || bad "el vecino cambió con el start"

# ---------------------------------------------------------------- lo que ningún script hace

check_begin "Ningún script de deploy/bin hace lo que no debe"
# Las líneas de código (sin comentarios) de los scripts de OpsWatch, con el nombre del fichero delante
code_of() {
  local file
  for file in "$@"; do
    sed -e 's/^[[:space:]]*#.*$//' "${file}" | sed -e "s|^|${file#"${ROOT}"/}: |"
  done
}
# Un patrón por cosa prohibida
FORBIDDEN=(
  'systemctl[[:space:]]+(restart|stop|kill|try-restart|reload-or-restart|disable|mask)[[:space:]].*(docker|caddy)'
  '(service|rc-service)[[:space:]]+(docker|caddy)'
  'docker[[:space:]]+(system|volume|network|container|image|builder)[[:space:]]+prune'
  'docker[[:space:]]+(volume|network)[[:space:]]+(rm|remove)'
  'docker[[:space:]]+(run|create)[[:space:]].*--privileged'
  'sshd_config|systemctl[[:space:]].*(sshd?|ssh\.socket)'
  '(>|>>|tee|install|cp|mv|ln)[[:space:]].*(/usr/local/bin|/usr/local/sbin)'
  'kill(all)?[[:space:]].*(dockerd|caddy)'
)
scan() {
  local pattern found=0
  for pattern in "${FORBIDDEN[@]}"; do
    if code_of "$@" | grep -E -- "${pattern}" > "${W}/out/scan.txt"; then
      found=1
      echo "      ${pattern}: $(head -n 2 "${W}/out/scan.txt" | tr '\n' ' ')"
    fi
  done
  return "${found}"
}
scripts=("${ROOT}"/deploy/bin/*.sh)
scan "${scripts[@]}" && ok "ni reiniciar o parar Docker o Caddy, ni escribir en /usr/local/bin, ni tocar sshd, ni borrar volúmenes o redes, ni prune (${#scripts[@]} scripts)" || bad "algún script hace algo de lo prohibido"
# Y lo que borra imágenes: solo deploy.sh, una a una, con la ruta del repositorio de la aplicación y sin -f
rm_lines=$(code_of "${scripts[@]}" | grep -E 'docker[[:space:]]+(image[[:space:]]+rm|rmi)|dk[[:space:]]+image[[:space:]]+rm' || true)
[[ $(wc -l <<< "${rm_lines}") -eq 1 && ${rm_lines} == *"deploy.sh"*'image rm "${image_repo}@'* ]] && ok "la única orden que borra imágenes está en deploy.sh y es de la imagen de la aplicación, por digest, sin -f" || bad "órdenes que borran imágenes: ${rm_lines}"
if code_of "${ROOT}/deploy/bin/deploy.sh" | grep -Eq 'image[[:space:]]+rm[[:space:]]+(-f|--force)'; then bad "deploy.sh borra imágenes con -f"; else ok "sin -f"; fi
# En rojo: un script con una orden de cada clase lo ve el escáner
printf '%s\n' '#!/usr/bin/env bash' 'systemctl restart caddy' 'service docker restart' 'docker system prune -af' 'docker volume rm x' \
  'docker run --privileged img' 'systemctl restart sshd' 'cp x /usr/local/bin/age' 'killall caddy' > "${W}/malo.sh"
flagged=0
for pattern in "${FORBIDDEN[@]}"; do
  code_of "${W}/malo.sh" | grep -Eq -- "${pattern}" && flagged=$((flagged + 1))
done
((flagged == ${#FORBIDDEN[@]})) && ok "en rojo: un script con una orden de cada clase dispara los ${flagged} patrones (el escáner discrimina)" || bad "el escáner solo ve ${flagged} de ${#FORBIDDEN[@]} patrones en un script malo"

# ---------------------------------------------------------------- retirada completa

check_begin "Retirada completa: caddy-site.sh remove sobre el /etc/caddy de verdad"
# El Caddyfile de antes de instalar OpsWatch: la copia que guardó la primera instalación (run.sh up)
first_backup=$(find "${OPSWATCH_BACKUPS}/caddy" -mindepth 1 -maxdepth 1 -type d 2> /dev/null | LC_ALL=C sort | head -n 1)
original=${first_backup}/Caddyfile
[[ -n ${first_backup} && -f ${original} && ! -e ${first_backup}/opswatch.caddy ]] && ok "la primera instalación guardó el Caddyfile de antes, sin opswatch.caddy" || bad "no hay copia de la primera instalación en ${OPSWATCH_BACKUPS}/caddy"
real_before=$(tree_of /etc/caddy)
caddy_pid=$(systemctl show -p MainPID --value caddy)
# El sitio del vecino, sondeado sin parar mientras se quita y se vuelve a poner: ni una sola respuesta fallida
rm -f "${W}/poll.log" "${W}/poll-stop"
(
  while [[ ! -e ${W}/poll-stop ]]; do
    if neighbour_site_ok; then echo ok >> "${W}/poll.log"; else echo fallo >> "${W}/poll.log"; fi
    sleep 0.2
  done
) &
poller=$!
bg_pids+=("${poller}")
polled_since() { (($(wc -l < "${W}/poll.log" 2> /dev/null || echo 0) >= $1)); }
wait_for 20 polled_since 5 && ok "el vecino responde mientras se prepara la retirada" || bad "el sondeo del vecino no arrancó"
remove_out=$(bash "${SITE}" remove 2>&1) && ok "remove sale con 0 sobre /etc/caddy" || bad "remove falló: ${remove_out}"
[[ ${remove_out} == *"Caddy recargado"* ]] && ok "y recarga Caddy (nunca lo reinicia)" || bad "remove no recargó: ${remove_out}"
polled_after_remove=$(wc -l < "${W}/poll.log")
wait_for 30 polled_since $((polled_after_remove + 10)) && ok "el vecino sigue respondiendo después de la retirada" || bad "el sondeo no avanzó tras la retirada"
[[ ! -e /etc/caddy/opswatch.caddy ]] && ! grep -q 'opswatch.caddy' /etc/caddy/Caddyfile && ok "ya no queda opswatch.caddy ni su línea import" || bad "quedó algo de OpsWatch en /etc/caddy"
cmp -s "${original}" /etc/caddy/Caddyfile && [[ $(stat -c '%a %U:%G' /etc/caddy/Caddyfile) == "$(stat -c '%a %U:%G' "${original}")" ]] \
  && ok "el Caddyfile es el de antes de instalar OpsWatch (mismo contenido, modo y dueño)" || bad "el Caddyfile no es el de antes: $(diff "${original}" /etc/caddy/Caddyfile)"
[[ $(tree_of /etc/caddy | awk '{print $NF}') == "$(grep -v ' ./opswatch.caddy$' <<< "${real_before}" | awk '{print $NF}')" ]] && ok "y /etc/caddy tiene los mismos ficheros que antes, menos opswatch.caddy" || bad "/etc/caddy tiene otros ficheros: $(tree_of /etc/caddy)"
[[ $(systemctl show -p MainPID --value caddy) == "${caddy_pid}" ]] && ok "Caddy sigue siendo el mismo proceso" || bad "Caddy cambió de proceso con la retirada"
retired_status=$(status prod / 2> /dev/null || true)
[[ ${retired_status} == 000 ]] && ok "producción ya no responde por Caddy" || bad "producción responde (${retired_status}) tras la retirada"
# Se vuelve a instalar para dejar la pila como estaba
install_out=$(OPSWATCH_PROD_DOMAIN="${PROD_HOST}" OPSWATCH_STAGING_DOMAIN="${STAGING_HOST}" bash "${SITE}" install 2>&1) && ok "install sale con 0 otra vez" || bad "la reinstalación falló: ${install_out}"
prod_answers() { [[ $(status prod / 2> /dev/null || true) != 000 ]]; }
wait_for 60 prod_answers && ok "producción vuelve a responder por Caddy" || bad "producción no volvió a responder"
polled_after_install=$(wc -l < "${W}/poll.log")
wait_for 30 polled_since $((polled_after_install + 5)) && ok "el vecino sigue respondiendo tras reinstalar" || bad "el sondeo no avanzó tras reinstalar"
: > "${W}/poll-stop"
wait "${poller}" 2> /dev/null
grep -q fallo "${W}/poll.log" && bad "el vecino falló ($(grep -c fallo "${W}/poll.log") de $(wc -l < "${W}/poll.log")) durante la retirada y la reinstalación" || ok "el vecino respondió las $(wc -l < "${W}/poll.log") veces durante la retirada y la reinstalación"
[[ $(tree_of /etc/caddy) == "${real_before}" ]] && ok "/etc/caddy queda como estaba antes de la retirada (mismo contenido, modo y dueño)" || bad "/etc/caddy cambió: $(diff <(echo "${real_before}") <(tree_of /etc/caddy))"
[[ $(systemctl show -p MainPID --value caddy) == "${caddy_pid}" ]] && ok "Caddy, el mismo proceso" || bad "Caddy cambió de proceso con la reinstalación"

# ---------------------------------------------------------------- al final

check_begin "Al final, el vecino sigue igual"
[[ $(usr_local_bin) == "${usr_before}" ]] && ok "/usr/local/bin no cambió en toda la prueba" || bad "/usr/local/bin cambió: $(diff <(echo "${usr_before}") <(usr_local_bin))"
neighbour_ok && ok "el contenedor y el sitio del vecino responden" || bad "el vecino no responde al final"
[[ $(systemctl show -p MainPID --value caddy) == "${caddy_pid}" ]] && ok "Caddy es el mismo proceso que al empezar: nunca se reinició" || bad "Caddy se reinició"
[[ -f /etc/caddy/opswatch.caddy ]] && grep -q '^import opswatch.caddy$' /etc/caddy/Caddyfile && ok "los sitios de OpsWatch siguen en /etc/caddy" || bad "los sitios de OpsWatch ya no están en /etc/caddy"

finish
