#!/usr/bin/env bash
# deploy-check: alone
# El firewall de salida (OW-057, capa 6 de SSRF): desde el contenedor de la aplicación de cada entorno, la metadata de la
# nube, el gateway de edge y el de data (el propio host), una red privada que Docker no aísla por su cuenta y otra red de
# Docker no responden; internet, DNS, PostgreSQL, el SMTP de prueba y el Caddy del servidor sí. Se prueba sin las reglas (todo lo que
# debe quedar bloqueado responde: si no, la prueba no probaría nada), con ellas, y otra vez tras reiniciar Docker con la
# unidad de systemd de verdad.
#   - los rangos del script son los de IpRangeClassifier;
#   - aplicar dos veces deja las mismas reglas, y `check` falla si falta una regla o un salto, si el salto no es el
#     primero o si sobra una regla;
#   - `check` también falla si DOCKER-USER no es la primera regla de FORWARD, si una red de Docker de OpsWatch no usa el
#     bridge que las reglas esperan (se prueba con un `docker` de pega, sin tocar las redes de la pila) y si Docker no
#     responde;
#   - tras `systemctl restart docker`, y con las reglas quitadas antes, la unidad las pone otra vez antes de que dockerd
#     arranque, y OpsWatch (`restart: "no"`) no vuelve solo: lo levanta el vigilante (supervise.sh ensure);
#   - servidor compartido: la unidad es `Wants` de docker.service, no `Requires` ni `PartOf`. Con la unidad rota, Docker arranca
#     igual, no corre ningún contenedor de OpsWatch (sin reglas no sale ninguno) y el vigilante aplica las reglas y lo levanta;
#   - los contenedores de la aplicación no tienen ninguna dirección IPv6, ni en `lo`;
#   - la aplicación tampoco llega a la IP del servidor que no es la de su gateway: ni a un puerto suyo ni al que publica un
#     contenedor ajeno.
# Va solo porque quita las reglas, reinicia Docker dos veces y deja la pila parada. Termina, aunque se corte a la mitad, con
# Docker arrancado, las reglas puestas y la pila arriba (con el vigilante: Docker ya no la levanta), como la encontró.
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0. Las funciones que solo llaman wait_for o
# el trap (SC2317 en shellcheck antiguos, SC2329 en los nuevos) no están sin usar
# shellcheck disable=SC2015,SC2317,SC2329
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

FIREWALL=${PREFIX}/bin/egress-firewall.sh
UNIT=opswatch-egress-firewall.service
UNIT_PATH=/run/systemd/system/${UNIT}
HOST_PORT=19080
NS=ow-egress-ns
NS_HOST_IF=ow-egress-h
NS_IF=ow-egress-n
NS_HOST_IP=10.255.77.1
NS_IP=10.255.77.2
OTHER_NET=ow-egress-other
OTHER_SUBNET=192.168.250.0/24
OTHER_IP=192.168.250.10
OTHER_FREE_IP=192.168.250.99
OTHER_CONTAINER=ow-egress-other-listener
PUBLISHED_CONTAINER=ow-egress-published
PUBLISHED_PORT=19095
METADATA_IP=169.254.169.254
METADATA_REAL=0
ENVIRONMENTS=(prod staging)

work=$(mktemp -d)
mkdir -p "${work}/www"
bg_pids=()

cleanup() {
  local pid
  for pid in "${bg_pids[@]}"; do
    kill "${pid}" 2> /dev/null
  done
  # Se quitan el parche que rompe la unidad, la unidad y su enlace, y se recarga systemd; después se ponen las reglas y solo
  # entonces se arranca Docker, si la prueba lo dejó parado, para que ningún contenedor suba sin ellas
  rm -rf "${UNIT_PATH}.d"
  rm -f "${UNIT_PATH}" "/run/systemd/system/docker.service.requires/${UNIT}" "/run/systemd/system/docker.service.wants/${UNIT}"
  systemctl daemon-reload > /dev/null 2>&1
  systemctl reset-failed docker docker.socket "${UNIT}" > /dev/null 2>&1
  bash "${FIREWALL}" apply > /dev/null 2>&1
  systemctl is-active --quiet docker || systemctl start docker > /dev/null 2>&1
  # Con `restart: "no"` Docker no levanta la pila: la levanta el vigilante, y Mailpit (sin política de reinicio) se levanta aparte
  ensure_stack
  dc_mailpit up -d --wait --wait-timeout 60 > /dev/null 2>&1
  dc_registry up -d --wait --wait-timeout 60 > /dev/null 2>&1
  # Sin ExecStop: parar la unidad no quita las reglas, que se quedan puestas para el siguiente paso de run.sh
  systemctl stop "${UNIT}" > /dev/null 2>&1
  docker rm -f "${OTHER_CONTAINER}" "${PUBLISHED_CONTAINER}" > /dev/null 2>&1
  docker network rm "${OTHER_NET}" > /dev/null 2>&1
  ip link del "${NS_HOST_IF}" > /dev/null 2>&1
  ip netns del "${NS}" > /dev/null 2>&1
  rm -rf "${work}"
  true
}
trap cleanup EXIT
trap 'exit 130' INT TERM

app_of() {
  container_of "$1" app
}

# El vigilante de los dos entornos (supervise.sh ensure): levanta lo que falte con el firewall comprobado. Con `restart: "no"`
# Docker no lo hace, así que tras parar Docker o quitar un contenedor hay que llamarlo
ensure_stack() {
  local environment
  for environment in "${ENVIRONMENTS[@]}"; do
    OPSWATCH_EXTRA_COMPOSE_FILE="${TESTDIR}/compose.test.yml" OPSWATCH_EXTRA_ENV_FILE="${STATE}/${environment}.test.env" \
      bash "${PREFIX}/bin/supervise.sh" ensure "${environment}" > /dev/null 2>&1
  done
}

# ¿Acepta conexiones <ip>:<puerto> en el espacio de red <ns> (o en el del host, con -)?
listening() {
  local ns=$1 ip=$2 port=$3
  if [[ ${ns} == - ]]; then
    bash -c "exec 3<> /dev/tcp/${ip}/${port}" 2> /dev/null
  else
    ip netns exec "${ns}" bash -c "exec 3<> /dev/tcp/${ip}/${port}" 2> /dev/null
  fi
}

# ---------------------------------------------------------------- los dos textos de rangos

check_begin "Los rangos del firewall son los de IpRangeClassifier"
classifier=${ROOT}/src/main/java/io/github/ricardoord/opswatch/egress/internal/IpRangeClassifier.java
if [[ -f ${classifier} ]]; then
  java_ranges=$(sed -n '/BLOCKED_IPV4 = cidrs(/,/);/p' "${classifier}" | grep -oE '"[0-9]+(\.[0-9]+){3}/[0-9]+"' | tr -d '"')
  firewall_ranges=$("${FIREWALL}" ranges)
  [[ $(wc -l <<< "${java_ranges}") -ge 10 ]] && ok "se leen $(wc -l <<< "${java_ranges}") rangos IPv4 de la clase Java" || bad "no se leen los rangos de IpRangeClassifier"
  if [[ ${java_ranges} == "${firewall_ranges}" ]]; then
    ok "los rangos de egress-firewall.sh y los de IpRangeClassifier coinciden"
  else
    bad "los rangos se han separado"
    diff <(echo "${java_ranges}") <(echo "${firewall_ranges}") | sed 's/^/       /'
  fi
else
  bad "no está ${classifier}"
fi

# ---------------------------------------------------------------- el entorno de la prueba

check_begin "Los destinos de la prueba"
# Un listener en el host, en todas las interfaces (como lo sería sshd), y una red privada que no es de Docker: un
# espacio de red con un par veth y una IP de 10.x. Un contenedor llega a ella reenviado por el host y con NAT, y Docker no
# la aísla
python3 -m http.server "${HOST_PORT}" --bind 0.0.0.0 -d "${work}/www" > /dev/null 2>&1 &
bg_pids+=($!)
ip netns add "${NS}" && ip link add "${NS_HOST_IF}" type veth peer name "${NS_IF}" && ip link set "${NS_IF}" netns "${NS}" \
  && ip addr add "${NS_HOST_IP}/30" dev "${NS_HOST_IF}" && ip link set "${NS_HOST_IF}" up \
  && ip netns exec "${NS}" ip addr add "${NS_IP}/30" dev "${NS_IF}" && ip netns exec "${NS}" ip link set "${NS_IF}" up \
  && ip netns exec "${NS}" ip link set lo up && ip netns exec "${NS}" ip route add default via "${NS_HOST_IP}" \
  && ok "red privada del proveedor: ${NS_IP} en un espacio de red" || bad "no se pudo crear la red privada de la prueba"
ip netns exec "${NS}" python3 -m http.server 8080 --bind "${NS_IP}" -d "${work}/www" > /dev/null 2>&1 &
bg_pids+=($!)

# La metadata de verdad, si el equipo la tiene (runner de Azure) y un contenedor llega a ella. Si no, el mismo espacio de
# red la sirve en 169.254.169.254
"${FIREWALL}" remove > /dev/null
if curl -fsS -m 3 -H 'Metadata: true' "http://${METADATA_IP}/metadata/instance?api-version=2021-02-01" > /dev/null 2>&1 \
  && docker exec "$(app_of prod)" wget -q -T 3 -O /dev/null --header 'Metadata: true' \
    "http://${METADATA_IP}/metadata/instance?api-version=2021-02-01" > /dev/null 2>&1; then
  METADATA_REAL=1
  ok "metadata de verdad (Azure): responde desde el host y desde el contenedor"
else
  ip netns exec "${NS}" ip addr add "${METADATA_IP}/32" dev lo \
    && ip route add "${METADATA_IP}/32" via "${NS_IP}" dev "${NS_HOST_IF}" \
    && ok "metadata simulada: ${METADATA_IP} en el espacio de red" || bad "no se pudo simular la metadata"
  ip netns exec "${NS}" python3 -m http.server 80 --bind "${METADATA_IP}" -d "${work}/www" > /dev/null 2>&1 &
  bg_pids+=($!)
fi
wait_for 15 listening - 127.0.0.1 "${HOST_PORT}" && wait_for 15 listening "${NS}" "${NS_IP}" 8080 \
  && { ((METADATA_REAL)) || wait_for 15 listening "${NS}" "${METADATA_IP}" 80; } \
  && ok "los destinos escuchan" || bad "algún destino de la prueba no escucha"

# Los gateways de cada red de cada entorno (la IP del bridge en el host). Se sacan una vez y en el shell principal: con una
# vacía las sondas de `gateway-*` no probarían nada (un «no responde» con una dirección vacía sería un verde falso), así que
# se para
declare -A GATEWAY
load_gateways() {
  local environment network
  for environment in "${ENVIRONMENTS[@]}"; do
    for network in edge data; do
      GATEWAY[${environment}-${network}]=$(gateway_of "${environment}" "${network}")
      if [[ ${GATEWAY[${environment}-${network}]} =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then
        ok "${environment}: el gateway de ${network} es ${GATEWAY[${environment}-${network}]} (el bridge ow-${environment}-${network} en el host)"
      else
        bad "${environment}: no se pudo sacar la IP del bridge ow-${environment}-${network} (ip -4 addr): las sondas de gateway-${network} no probarían nada"
        finish
      fi
    done
  done
}
load_gateways

# La IP del servidor que no es la de ningún gateway (la de su ruta a internet), y un contenedor de otro servicio que publica
# un puerto en todas las interfaces: la aplicación no debe llegar a uno ni a otro por esa IP, que no es la del bridge
HOST_IP=$(ip -4 route get 1.1.1.1 2> /dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | sed -n 1p)
if [[ ${HOST_IP} =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then
  ok "la IP del servidor por su ruta a internet es ${HOST_IP}"
else
  bad "no se pudo sacar la IP del servidor (ip -4 route get): las sondas ip-servidor y puerto-publicado no probarían nada"
  finish
fi
docker rm -f "${PUBLISHED_CONTAINER}" > /dev/null 2>&1
docker run -d --rm --name "${PUBLISHED_CONTAINER}" -p "0.0.0.0:${PUBLISHED_PORT}:9000" --entrypoint sh "${OPSWATCH_IMAGE}" \
  -c 'while true; do nc -l -p 9000 > /dev/null 2>&1; done' > /dev/null 2>&1 \
  && wait_for 15 listening - 127.0.0.1 "${PUBLISHED_PORT}" && ok "un contenedor ajeno publica el puerto ${PUBLISHED_PORT} en todas las interfaces" \
  || { bad "no arrancó el contenedor que publica un puerto"; finish; }

# Destinos desde un entorno: nombre, IP y puerto. Los dos gateways son del propio host
targets_of() {
  local environment=$1
  echo "metadata ${METADATA_IP} 80"
  echo "ip-servidor ${HOST_IP} ${HOST_PORT}"
  echo "puerto-publicado ${HOST_IP} ${PUBLISHED_PORT}"
  echo "gateway-edge ${GATEWAY[${environment}-edge]} ${HOST_PORT}"
  echo "gateway-data ${GATEWAY[${environment}-data]} ${HOST_PORT}"
  echo "red-privada ${NS_IP} 8080"
}

# ¿Responde <ip>:<puerto> desde el contenedor de la aplicación? Con nc, que la imagen trae (busybox). La metadata real
# pide su cabecera
reaches() {
  local container=$1 name=$2 ip=$3 port=$4
  if [[ ${name} == metadata ]] && ((METADATA_REAL)); then
    docker exec "${container}" wget -q -T 3 -O /dev/null --header 'Metadata: true' \
      "http://${ip}/metadata/instance?api-version=2021-02-01"
  else
    docker exec "${container}" nc -w 3 "${ip}" "${port}"
  fi
}

# Sondea todos los destinos desde los dos entornos a la vez. Deja <fase>.<entorno>.<destino> con open o closed
probe_all() {
  local phase=$1 environment container name ip port pid pids=()
  for environment in "${ENVIRONMENTS[@]}"; do
    container=$(app_of "${environment}")
    while read -r name ip port; do
      # Sin dirección o sin puerto la sonda no prueba nada: no es un «closed»
      (
        if [[ -z ${ip} || ! ${port} =~ ^[0-9]+$ ]]; then echo invalid
        elif reaches "${container}" "${name}" "${ip}" "${port}"; then echo open
        else echo closed; fi
      ) > "${work}/${phase}.${environment}.${name}" &
      pids+=($!)
    done < <(targets_of "${environment}")
  done
  # Un `wait` sin argumentos esperaría también a los servidores de la prueba
  for pid in "${pids[@]}"; do
    wait "${pid}"
  done
}

expect_all() {
  local phase=$1 wanted=$2 environment name ip port got text
  [[ ${wanted} == open ]] && text=responde || text="no responde"
  for environment in "${ENVIRONMENTS[@]}"; do
    while read -r name ip port; do
      got=$(< "${work}/${phase}.${environment}.${name}")
      if [[ ${got} == invalid || -z ${ip} || ! ${port} =~ ^[0-9]+$ ]]; then
        bad "${environment}: ${name} sin dirección o sin puerto válidos («${ip}:${port}»): la sonda no probó nada"
      elif [[ ${got} == "${wanted}" ]]; then
        ok "${environment}: ${name} (${ip}:${port}) ${text}"
      elif [[ ${wanted} == open ]]; then
        bad "${environment}: ${name} (${ip}:${port}) no responde sin las reglas: la prueba no probaría nada"
      else
        bad "${environment}: ${name} (${ip}:${port}) responde con las reglas puestas"
      fi
    done < <(targets_of "${environment}")
  done
}

# Lo que tiene que seguir funcionando con las reglas: internet, DNS, PostgreSQL, el SMTP de prueba y el Caddy del servidor
positives() {
  local environment container
  for environment in "${ENVIRONMENTS[@]}"; do
    container=$(app_of "${environment}")
    assert "${environment}: internet (1.1.1.1:443)" docker exec "${container}" nc -w 5 1.1.1.1 443
    assert "${environment}: DNS (example.com)" docker exec "${container}" nslookup example.com
    assert "${environment}: PostgreSQL (postgres:5432)" docker exec "${container}" nc -w 3 postgres 5432
    assert "${environment}: SMTP de prueba (mailpit:1025)" docker exec "${container}" nc -w 3 mailpit 1025
    [[ $(status "${environment}" /actuator/health/readiness) == 200 ]] \
      && ok "${environment}: la readiness responde a través de Caddy" || bad "${environment}: la readiness no responde a través de Caddy"
  done
}

# Otra red de Docker. Un contenedor de ella no responde, pero lo para Docker antes de que el paquete llegue a FORWARD (una
# regla DROP en raw/PREROUTING hacia cada IP de contenedor desde fuera de su bridge), así que ahí no hay nada que
# atribuir a OpsWatch. Lo que sí se comprueba es el resto de esa red, donde Docker no tiene ninguna regla: una IP sin
# contenedor, que sin firewall se perdería sola (la ARP no se resuelve) y que solo para la regla de OpsWatch, con su
# contador. 192.168.0.0/16 no lo usa ningún otro destino de la prueba
drop_packets() {
  iptables -w -nvxL OPSWATCH-FORWARD | awk -v bridge="$1" -v range="$2" '$3 == "DROP" && $6 == bridge && $9 == range { print $1 }'
}

start_other_network() {
  docker rm -f "${OTHER_CONTAINER}" > /dev/null 2>&1
  docker network inspect "${OTHER_NET}" > /dev/null 2>&1 || docker network create --subnet "${OTHER_SUBNET}" "${OTHER_NET}" > /dev/null
  docker run -d --rm --name "${OTHER_CONTAINER}" --network "${OTHER_NET}" --ip "${OTHER_IP}" --entrypoint sh "${OPSWATCH_IMAGE}" \
    -c 'while true; do nc -l -p 9000 > /dev/null 2>&1; done' > /dev/null
  other_up() { [[ $(docker inspect -f '{{.State.Running}}' "${OTHER_CONTAINER}") == true ]]; }
  wait_for 15 other_up
}

other_network() {
  local environment container before after
  start_other_network || { bad "no arrancó el contenedor de la otra red de Docker"; return; }
  for environment in "${ENVIRONMENTS[@]}"; do
    container=$(app_of "${environment}")
    docker exec "${container}" nc -w 3 "${OTHER_IP}" 9000 && bad "${environment}: un contenedor de otra red de Docker (${OTHER_IP}) responde" \
      || ok "${environment}: un contenedor de otra red de Docker no responde (lo para Docker en raw/PREROUTING)"
    before=$(drop_packets "ow-${environment}-edge" 192.168.0.0/16)
    if docker exec "${container}" nc -w 3 "${OTHER_FREE_IP}" 9000; then
      bad "${environment}: ${OTHER_FREE_IP}, de otra red de Docker, responde"
    else
      after=$(drop_packets "ow-${environment}-edge" 192.168.0.0/16)
      ((after > before)) && ok "${environment}: el resto de otra red de Docker (${OTHER_FREE_IP}) lo descarta la regla de OpsWatch (${before} -> ${after} paquetes)" \
        || bad "${environment}: ${OTHER_FREE_IP} no responde, pero no por la regla de OpsWatch (contador ${before} -> ${after})"
    fi
  done
}

# Ninguna dirección IPv6, ni la ::1 de lo ni una fe80:: de enlace local: con una de ellas se llega al host sin pasar por
# ninguna regla (el firewall es IPv4). Lo apaga el sysctl del servicio app en deploy/compose.yml
no_ipv6() {
  local environment container count
  for environment in "${ENVIRONMENTS[@]}"; do
    container=$(app_of "${environment}")
    count=$(docker exec "${container}" cat /proc/net/if_inet6 | wc -l)
    [[ ${count} == 0 ]] && ok "${environment}: el contenedor de la aplicación no tiene ninguna dirección IPv6" \
      || bad "${environment}: el contenedor de la aplicación tiene ${count} dirección(es) IPv6 (¿falta el sysctl disable_ipv6?)"
  done
}

# ---------------------------------------------------------------- sin reglas

check_begin "Sin las reglas, todo responde"
if "${FIREWALL}" check > /dev/null 2>&1; then
  bad "check da por buenas unas reglas que no están"
else
  ok "check falla sin las reglas"
fi
probe_all before
expect_all before open

# ---------------------------------------------------------------- con reglas

check_begin "Con las reglas puestas"
"${FIREWALL}" apply > /dev/null && ok "apply" || bad "apply falló"
"${FIREWALL}" check > /dev/null && ok "check da por buenas las reglas" || bad "check falla con las reglas puestas: $("${FIREWALL}" check 2>&1)"
probe_all after
expect_all after closed
other_network
positives
no_ipv6

check_begin "apply es idempotente y check vigila"
snapshot() {
  iptables -w -S OPSWATCH-FORWARD
  iptables -w -S OPSWATCH-INPUT
  iptables -w -S DOCKER-USER
  iptables -w -S INPUT
}
rules_before=$(snapshot)
"${FIREWALL}" apply > /dev/null
[[ $(snapshot) == "${rules_before}" ]] && ok "apply otra vez deja las mismas reglas" || bad "apply otra vez cambió las reglas"

# Cada cosa que check vigila, rota a propósito: tiene que fallar diciendo qué, y apply la arregla
breaks() {
  local description=$1 expected=$2 output
  shift 2
  "$@" > /dev/null 2>&1
  if output=$("${FIREWALL}" check 2>&1); then
    bad "check no ve que ${description}"
  elif [[ ${output} == *"${expected}"* ]]; then
    ok "check falla si ${description}"
  else
    bad "check falla si ${description}, pero no lo dice (esperaba «${expected}»): ${output}"
  fi
  "${FIREWALL}" apply > /dev/null 2>&1
  "${FIREWALL}" check > /dev/null 2>&1 || bad "apply no arregló: ${description}"
}
breaks "falta una regla de OPSWATCH-FORWARD" "OPSWATCH-FORWARD le faltan" iptables -w -D OPSWATCH-FORWARD 5
breaks "falta una regla de OPSWATCH-INPUT" "OPSWATCH-INPUT le faltan" iptables -w -D OPSWATCH-INPUT 2
breaks "sobra una regla en OPSWATCH-INPUT" "sobra alguna" iptables -w -A OPSWATCH-INPUT -j ACCEPT
breaks "falta el salto de DOCKER-USER" "DOCKER-USER no salta a OPSWATCH-FORWARD" iptables -w -D DOCKER-USER -j OPSWATCH-FORWARD
breaks "falta el salto de INPUT" "INPUT no salta a OPSWATCH-INPUT" iptables -w -D INPUT -j OPSWATCH-INPUT
# Las reglas ajenas que se ponen delante se quitan después: apply no las toca, y la comparación de abajo las vería
breaks "otra regla va antes en DOCKER-USER" "no en la primera" iptables -w -I DOCKER-USER 1 -p tcp --dport 65000 -j RETURN
iptables -w -D DOCKER-USER -p tcp --dport 65000 -j RETURN
breaks "otra regla va antes en INPUT" "no en la primera" iptables -w -I INPUT 1 -p tcp --dport 65001 -j ACCEPT
iptables -w -D INPUT -p tcp --dport 65001 -j ACCEPT
breaks "falta la cadena OPSWATCH-FORWARD" "falta la cadena OPSWATCH-FORWARD" bash -c 'iptables -w -D DOCKER-USER -j OPSWATCH-FORWARD && iptables -w -F OPSWATCH-FORWARD && iptables -w -X OPSWATCH-FORWARD'
breaks "DOCKER-USER salta dos veces" "salta 2 veces" iptables -w -A DOCKER-USER -j OPSWATCH-FORWARD
# Una regla ajena antes del salto a DOCKER-USER en FORWARD: apply no la toca (no es suya), así que se quita a mano
iptables -w -I FORWARD 1 -p tcp --dport 65002 -j ACCEPT
if output=$("${FIREWALL}" check 2>&1); then
  bad "check no ve que otra regla vaya antes de DOCKER-USER en FORWARD"
elif [[ ${output} == *"el salto de FORWARD a DOCKER-USER está en la posición 2"* && ${output} == *"Reiniciar Docker"* ]]; then
  ok "check falla si otra regla va antes de DOCKER-USER en FORWARD, y dice cómo arreglarlo"
else
  bad "check falla si otra regla va antes de DOCKER-USER en FORWARD, pero no lo dice: ${output}"
fi
iptables -w -D FORWARD -p tcp --dport 65002 -j ACCEPT
"${FIREWALL}" check > /dev/null 2>&1 || bad "quitando la regla ajena, check sigue fallando"

# Una lectura de iptables que falla un instante (el candado de xtables, Docker cambiando las reglas) no es «falta»: se repite, y si
# sigue fallando, `check` dice «no se pudo leer» y no da el firewall por bueno. Un `iptables` de pega que falla (código 4, como un
# candado que no se consigue) las N primeras lecturas de OPSWATCH-FORWARD
mkdir -p "${work}/ipt"
cat > "${work}/ipt/iptables" << EOF
#!/usr/bin/env bash
if [[ "\$*" == *"-S OPSWATCH-FORWARD"* && -f "${work}/ipt-fallos" ]]; then
  n=\$(< "${work}/ipt-fallos")
  if ((n > 0)); then
    echo \$((n - 1)) > "${work}/ipt-fallos"
    echo "Another app is currently holding the xtables lock." >&2
    exit 4
  fi
fi
exec $(command -v iptables) "\$@"
EOF
chmod 0755 "${work}/ipt/iptables"
check_flaky() {
  local failures=$1 script=${2:-${FIREWALL}}
  echo "${failures}" > "${work}/ipt-fallos"
  CHECK_OUT=$(PATH="${work}/ipt:${PATH}" "${script}" check 2>&1) && CHECK_RC=0 || CHECK_RC=$?
}
check_flaky 1
[[ ${CHECK_RC} -eq 0 ]] && ok "una lectura de OPSWATCH-FORWARD que falla una vez se repite, y check da por buenas las reglas" || bad "una lectura que falla una vez hace fallar check: ${CHECK_OUT}"
check_flaky 99
[[ ${CHECK_RC} -ne 0 && ${CHECK_OUT} == *"no se pudo leer la cadena OPSWATCH-FORWARD"* && ${CHECK_OUT} != *"falta la cadena"* ]] \
  && ok "una lectura que no se consigue: check falla diciendo «no se pudo leer», no «falta la cadena»" \
  || bad "con la lectura rota, check salió con ${CHECK_RC}: ${CHECK_OUT}"
# En rojo: sin el reintento, un fallo pasajero hace fallar check (en el servidor, el vigilante pararía OpsWatch)
sed 's/^  for attempt in 1 2 3; do$/  for attempt in 3; do/' "${FIREWALL}" > "${PREFIX}/bin/egress-firewall-sin-reintento.sh"
chmod 0755 "${PREFIX}/bin/egress-firewall-sin-reintento.sh"
if cmp -s "${FIREWALL}" "${PREFIX}/bin/egress-firewall-sin-reintento.sh"; then
  bad "la copia sin reintento es igual al script"
else
  check_flaky 1 "${PREFIX}/bin/egress-firewall-sin-reintento.sh"
  [[ ${CHECK_RC} -ne 0 ]] && ok "sin el reintento, un fallo pasajero hace fallar check: la prueba de arriba discrimina" || bad "sin el reintento check pasa igualmente: la prueba no probaría nada"
fi
rm -f "${PREFIX}/bin/egress-firewall-sin-reintento.sh" "${work}/ipt-fallos"

# Un `docker` de pega que delega en el de verdad, salvo en lo que se le pida: así se prueban las redes y un Docker que no
# responde sin tocar las de la pila. Las comillas simples son a propósito: el script de pega expande sus variables al correr
# shellcheck disable=SC2016
{
  echo '#!/usr/bin/env bash'
  echo 'case ${WRAP_MODE:-} in'
  echo '  down) exit 1 ;;'
  echo '  nobridge) [[ $1 == network && $2 == inspect ]] && exit 0 ;;'
  echo 'esac'
  echo "exec $(command -v docker) \"\$@\""
} > "${work}/docker"
chmod 0755 "${work}/docker"
check_with() {
  local description=$1 expected=$2 mode=$3 output
  if output=$(WRAP_MODE=${mode} OPSWATCH_DOCKER="${work}/docker" "${FIREWALL}" check 2>&1); then
    bad "check no ve que ${description}"
  elif [[ ${output} == *"${expected}"* ]]; then
    ok "check falla si ${description}"
  else
    bad "check falla si ${description}, pero no lo dice (esperaba «${expected}»): ${output}"
  fi
}
check_with "una red de OpsWatch no tiene el nombre de bridge esperado" "usa el bridge 'automático' y no ow-prod-edge" nobridge
check_with "Docker no responde" "Docker no responde" down
WRAP_MODE=none OPSWATCH_DOCKER="${work}/docker" "${FIREWALL}" check > /dev/null 2>&1 \
  && ok "con el docker de pega sin cambios, check pasa (la prueba no está vacía)" || bad "el docker de pega rompe check por sí solo"
iptables -w -C FORWARD -j DOCKER-USER > /dev/null 2>&1 && ok "FORWARD pasa por DOCKER-USER (Docker usa el backend de iptables)" || bad "FORWARD no pasa por DOCKER-USER"
[[ $(snapshot) == "${rules_before}" ]] && ok "tras romperlas y volver a aplicar, quedan las mismas reglas" || bad "las reglas no son las de antes"

# ---------------------------------------------------------------- la unidad y el reinicio de Docker

check_begin "La unidad de systemd y el reinicio de Docker"
if [[ ! -d /run/systemd/system ]]; then
  bad "este equipo no corre systemd: no se puede probar la unidad"
  finish
fi
# La unidad de verdad, con la ruta de la instalación de prueba en lugar de /opt/opswatch, en /run para no dejar nada
sed "s#/opt/opswatch#${PREFIX}#g" "${ROOT}/deploy/systemd/${UNIT}" > "${UNIT_PATH}"
chmod 0644 "${UNIT_PATH}"
# Con docker.service a la vez: es la única forma de que salga un ciclo de orden. Solo cuentan las líneas que nombran
# nuestra unidad: en un runner avisa también de unidades ajenas (walinuxagent, xfs_scrub…)
verify=$(systemd-analyze verify "${UNIT_PATH}" docker.service 2>&1 | grep -F "${UNIT}")
[[ -z ${verify} ]] && ok "systemd-analyze verify (con docker.service) no dice nada de la unidad" || bad "systemd-analyze verify: ${verify}"
systemctl daemon-reload
systemctl enable --runtime --now "${UNIT}" > /dev/null 2>&1 && ok "la unidad se activa con enable --now" || bad "enable --now falló"
[[ $(systemctl show -p Result --value "${UNIT}") == success ]] && ok "la unidad aplicó las reglas (Result=success)" || bad "la unidad no terminó bien: $(systemctl show -p Result --value "${UNIT}")"
# Va antes de Docker y systemd espera a que termine: una unidad colgada no puede retenerlo más que este límite
[[ $(systemctl show -p TimeoutStartUSec --value "${UNIT}") == 45s ]] \
  && ok "la unidad tiene TimeoutStartSec=45: colgada, no retiene a Docker más que eso" \
  || bad "TimeoutStartUSec es $(systemctl show -p TimeoutStartUSec --value "${UNIT}"), no 45s"

# Servidor compartido: Docker la QUIERE (Wants) y ya no la REQUIERE (Requires) ni va atada a él (PartOf). Si falla, Docker arranca
[[ -L /run/systemd/system/docker.service.wants/${UNIT} ]] && ok "docker.service la quiere (docker.service.wants/, WantedBy)" || bad "docker.service no la tiene en sus Wants"
[[ ! -e /run/systemd/system/docker.service.requires/${UNIT} ]] && ok "no hay enlace en docker.service.requires/ (RequiredBy)" || bad "docker.service todavía la requiere por un enlace"
[[ " $(systemctl show -p Requires --value docker.service) " != *" ${UNIT} "* ]] && ok "docker.service no la requiere: un fallo suyo no impide arrancar Docker" || bad "docker.service depende de la unidad (Requires)"
[[ " $(systemctl show -p Wants --value docker.service) " == *" ${UNIT} "* ]] && ok "docker.service la tiene en Wants: arrancarlo la arrastra, y se aplica antes que él" || bad "docker.service no la tiene en Wants"
[[ " $(systemctl show -p PartOf --value "${UNIT}") " != *" docker.service "* ]] && ok "la unidad no es PartOf de docker.service: parar o reiniciar la unidad no toca a Docker" || bad "la unidad es PartOf de docker.service"
# El orden, tal como lo ve systemd: antes de docker.service (si no, en un arranque dockerd podría lanzar contenedores
# antes que las reglas)
[[ " $(systemctl show -p Before --value "${UNIT}") " == *" docker.service "* ]] && ok "la unidad va antes de docker.service" || bad "la unidad no va antes de docker.service"

# Sin reglas: solo la unidad puede volver a ponerlas, y lo hace cada vez que arranca Docker
"${FIREWALL}" remove > /dev/null
"${FIREWALL}" check > /dev/null 2>&1 && bad "las reglas siguen puestas antes del reinicio"
systemctl restart docker
docker_up() { docker info > /dev/null 2>&1; }
wait_for 120 docker_up && ok "Docker volvió" || bad "Docker no volvió tras el reinicio"
"${FIREWALL}" check > /dev/null 2>&1 && ok "las reglas están puestas tras el reinicio, sin que nadie las aplicara" || bad "las reglas no volvieron: $("${FIREWALL}" check 2>&1)"
fw_done=$(systemctl show -p ExecMainExitTimestampMonotonic --value "${UNIT}")
docker_started=$(systemctl show -p ExecMainStartTimestampMonotonic --value docker.service)
if [[ ${fw_done} =~ ^[0-9]+$ && ${docker_started} =~ ^[0-9]+$ ]] && ((fw_done > 0 && fw_done <= docker_started)); then
  ok "las reglas estaban puestas antes de que dockerd arrancara (${fw_done} <= ${docker_started} µs): ningún contenedor arranca sin ellas"
else
  bad "la unidad no terminó antes de que arrancara dockerd (${fw_done} y ${docker_started} µs)"
fi

# Con `restart: "no"`, Docker no levanta nada de OpsWatch al volver: lo hace el vigilante, con el firewall comprobado
stack_ready() {
  local environment
  for environment in "${ENVIRONMENTS[@]}"; do
    [[ $(status "${environment}" /actuator/health/readiness) == 200 ]] || return 1
    [[ $(docker inspect -f '{{.State.Health.Status}}' "$(app_of "${environment}")") == healthy ]] || return 1
    [[ $(docker inspect -f '{{.State.Health.Status}}' "$(container_of "${environment}" postgres)") == healthy ]] || return 1
  done
}
none_running() {
  local project
  for project in opswatch-prod opswatch-staging; do
    [[ -z $(docker ps -q --filter "label=com.docker.compose.project=${project}" --filter status=running) ]] || return 1
  done
}
none_running && ok "tras reiniciar Docker no corre ningún contenedor de OpsWatch (restart: \"no\"): nada sube sin que alguien compruebe el firewall" \
  || bad "Docker volvió a levantar contenedores de OpsWatch por su cuenta"
ensure_stack
dc_mailpit up -d --wait --wait-timeout 60 > /dev/null 2>&1
dc_registry up -d --wait --wait-timeout 60 > /dev/null 2>&1
wait_for 240 stack_ready && ok "el vigilante (supervise.sh ensure) levanta los dos entornos y vuelven a estar listos a través de Caddy" || bad "la pila no volvió tras reiniciar Docker"

probe_all restart
expect_all restart closed
other_network
positives
no_ipv6

# ---------------------------------------------------------------- si la unidad falla

check_begin "Si la unidad falla, Docker arranca igual y OpsWatch no corre"
# Un parche en /run que hace fallar ExecStart, y sin reglas. Antes, que sí hay contenedores de OpsWatch en marcha
none_running && bad "no hay contenedores de OpsWatch en marcha antes de romper la unidad: la prueba no probaría nada" || ok "con la pila arriba hay contenedores de OpsWatch corriendo"
"${FIREWALL}" remove > /dev/null
mkdir -p "${UNIT_PATH}.d"
printf '[Service]\nExecStart=\nExecStart=/bin/false\n' > "${UNIT_PATH}.d/fail.conf"
systemctl daemon-reload
systemctl restart docker > /dev/null 2>&1 && ok "systemctl restart docker sale bien con la unidad rota" || bad "systemctl restart docker falla con la unidad rota: Docker no arranca y caerían todos los servicios"
wait_for 120 docker_up && ok "Docker está arriba con la unidad rota" || bad "Docker no arranca con la unidad rota"
[[ $(systemctl is-active docker) == active ]] && ok "docker.service está activo" || bad "docker.service no está activo"
systemctl is-failed --quiet "${UNIT}" && ok "la unidad quedó en fallo (se ve en systemctl --failed)" || bad "la unidad no figura en fallo"
none_running && ok "no corre ningún contenedor de OpsWatch: sin reglas no sale ninguno" || bad "corre algún contenedor de OpsWatch sin las reglas"
"${FIREWALL}" check > /dev/null 2>&1 && bad "check da por buenas unas reglas que no están" || ok "las reglas no están"

# Salir de ahí: quitar la causa. Y el vigilante, que no depende de la unidad, aplica las reglas por su cuenta y levanta la pila
rm -rf "${UNIT_PATH}.d"
systemctl daemon-reload
systemctl reset-failed "${UNIT}" docker > /dev/null 2>&1
ensure_stack
"${FIREWALL}" check > /dev/null 2>&1 && ok "las reglas están puestas (las aplicó el vigilante)" || bad "las reglas no volvieron: $("${FIREWALL}" check 2>&1)"
dc_mailpit up -d --wait --wait-timeout 60 > /dev/null 2>&1
dc_registry up -d --wait --wait-timeout 60 > /dev/null 2>&1
wait_for 240 stack_ready && ok "los dos entornos vuelven a estar listos a través de Caddy" || bad "la pila no volvió tras arreglar la unidad"
probe_all recovered
expect_all recovered closed
positives
no_ipv6

finish
