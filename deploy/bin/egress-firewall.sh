#!/usr/bin/env bash
# Firewall de salida del servidor (capa 6 de SSRF, OW-057): lo que un contenedor de OpsWatch no puede alcanzar aunque un
# fallo de la aplicación se lo pidiera. La documentación está en docs/security/ssrf-protection.md.
#
#   egress-firewall.sh apply    deja las reglas puestas (idempotente)
#   egress-firewall.sh check    sale con error, y dice qué falta, si las reglas no están, no mandan o no cubren una red
#   egress-firewall.sh remove   las quita
#   egress-firewall.sh ranges   los rangos bloqueados, uno por línea
#
# Las reglas casan por interfaz de entrada, no por IP de origen: los bridges de Docker tienen nombre fijo
# (ow-<entorno>-edge y ow-<entorno>-data, deploy/compose.yml), así que valen aunque la red todavía no exista.
#
#   FORWARD    Docker lo manda por DOCKER-USER antes que por sus propias reglas. Ahí va OPSWATCH-FORWARD: lo ya
#              establecido y lo que no sale del bridge pasan, y lo que va a un rango no público se descarta.
#   INPUT      Lo que un contenedor envía al propio host (SSH, por ejemplo) no se reenvía: pasa por INPUT, y por el
#              gateway de `data` también se llega al host. Ahí va OPSWATCH-INPUT: solo las respuestas.
#
# Solo toca sus dos cadenas y el salto a ellas, que pone en la primera posición de DOCKER-USER y de INPUT. Si
# DOCKER-USER todavía no existe (el servidor arranca y Docker aún no), la crea: Docker la respeta. Las cadenas se cargan
# de golpe con iptables-restore, así que no hay un instante con las reglas a medias. Sin ip6tables: las redes de
# deploy/compose.yml no tienen IPv6.
#
# La unidad systemd (deploy/systemd/opswatch-egress-firewall.service) lo ejecuta antes de que arranque Docker y cada vez
# que se reinicia. Docker no depende de ella: si falla, Docker arranca igual (y con él los demás servicios del servidor) y OpsWatch no
# se levanta, porque el vigilante (supervise.sh) comprueba las reglas antes. `check` es lo que el despliegue comprueba antes de levantar una versión:
# además de las reglas, que `FORWARD` pase primero por `DOCKER-USER` y que cada red de Docker de OpsWatch que exista use
# el bridge que las reglas esperan.
#
# Variables, para las pruebas: OPSWATCH_FIREWALL_LOCK (/run/opswatch-egress-firewall.lock) y OPSWATCH_DOCKER (docker).
set -euo pipefail

readonly FORWARD_CHAIN=OPSWATCH-FORWARD
readonly INPUT_CHAIN=OPSWATCH-INPUT
readonly DOCKER_CHAIN=DOCKER-USER
readonly DOCKER=${OPSWATCH_DOCKER:-docker}
# Los bridges de los dos entornos (nombres de hasta 15 caracteres: ow-staging-edge los usa todos)
readonly BRIDGES=(ow-prod-edge ow-prod-data ow-staging-edge ow-staging-data)

# Los rangos IPv4 que la aplicación tampoco acepta: la lista de IpRangeClassifier (BLOCKED_IPV4), en el mismo orden.
# deploy/test/checks/egress.sh comprueba que las dos no se separan
readonly BLOCKED=(
  0.0.0.0/8       # "esta red": 0.0.0.0 llega a localhost en muchos sistemas
  10.0.0.0/8      # privada
  100.64.0.0/10   # CGNAT, con la metadata de Alibaba Cloud
  127.0.0.0/8     # loopback
  169.254.0.0/16  # enlace local, con la metadata de AWS, GCP, Azure, Oracle y otros
  172.16.0.0/12   # privada, con las demás redes de Docker
  192.0.0.0/24    # asignaciones de protocolo IETF
  192.0.2.0/24    # documentación
  192.88.99.0/24  # relay anycast de 6to4, obsoleto
  192.168.0.0/16  # privada
  198.18.0.0/15   # pruebas de rendimiento
  198.51.100.0/24 # documentación
  203.0.113.0/24  # documentación
  224.0.0.0/4     # multicast
  240.0.0.0/4     # reservada, con la dirección de difusión
)

usage() {
  echo "Uso: $0 <apply|check|remove|ranges>" >&2
  exit 2
}

[[ $# -eq 1 ]] || usage
action=$1
case ${action} in
  apply | check | remove) ;;
  ranges)
    printf '%s\n' "${BLOCKED[@]}"
    exit 0
    ;;
  *) usage ;;
esac

missing=()
[[ $(id -u) -eq 0 ]] || missing+=("ejecutarlo como root")
for tool in iptables iptables-restore flock awk systemctl; do
  command -v "${tool}" > /dev/null || missing+=("el comando ${tool}")
done
if ((${#missing[@]} > 0)); then
  echo "Error: falta" >&2
  printf '  - %s\n' "${missing[@]}" >&2
  exit 1
fi

# Dos ejecuciones a la vez (la unidad y una persona) se turnan
exec 9> "${OPSWATCH_FIREWALL_LOCK:-/run/opswatch-egress-firewall.lock}"
flock -w 20 9 || {
  echo "Error: otra ejecución de egress-firewall.sh no termina" >&2
  exit 1
}

# ---------------------------------------------------------------- reglas

# Las reglas de OPSWATCH-FORWARD, una por línea y sin el `-A cadena`: apply las carga y check las busca con -C
forward_rules() {
  local bridge range
  for bridge in "${BRIDGES[@]}"; do
    echo "-i ${bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN"
    # Con br_netfilter, lo que va de un contenedor a otro del mismo bridge (Caddy a la aplicación, la aplicación a
    # PostgreSQL) también pasa por FORWARD
    echo "-i ${bridge} -o ${bridge} -j RETURN"
    for range in "${BLOCKED[@]}"; do
      echo "-i ${bridge} -d ${range} -j DROP"
    done
  done
}

input_rules() {
  local bridge
  for bridge in "${BRIDGES[@]}"; do
    echo "-i ${bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN"
    echo "-i ${bridge} -j DROP"
  done
}

# <-S o -C> <cadena> [regla]: ejecuta iptables con esos argumentos (esperando hasta 10 s por el candado de xtables: `-w` a secas esperaría sin límite) y
# deja su salida en IPT_OUT. Devuelve 0 (hay), 1 (iptables dice que la cadena o la regla no está) o 9 (no se pudo leer: el
# candado, un recurso ocupado, Docker cambiando las reglas en ese instante…). Un 9 se repite hasta tres veces con una pausa
# corta. Un «no se pudo leer» nunca se toma por «no está»: en el servidor, un falso negativo haría que el vigilante parara
# OpsWatch, y sin una lectura fiable `check` tampoco da el firewall por bueno. El texto del error no basta para saber que una
# cadena no está: el iptables de Ubuntu 22.04 (1.8.7, nf_tables) dice de ella «is incompatible», lo mismo que de una que no
# entiende. Lo decide la lista entera: si se lee y la cadena no sale, no existe
IPT_OUT=""
ipt_read() {
  local chain=$2 attempt rc all
  for attempt in 1 2 3; do
    rc=0
    IPT_OUT=$(iptables -w 10 "$@" 2>&1) || rc=$?
    ((rc != 0)) || return 0
    if ((rc == 1)) && grep -Eq 'No chain/target/match by that name|Bad rule' <<< "${IPT_OUT}"; then
      return 1
    fi
    if all=$(iptables -w 10 -S 2> /dev/null) && ! grep -qE -- "^-[NP] ${chain}( |\$)" <<< "${all}"; then
      return 1
    fi
    ((attempt == 3)) || sleep 0.3
  done
  return 9
}

chain_exists() {
  ipt_read -S "$1"
}

# Las posiciones (1, 2, …) de las reglas de <padre> que saltan a <cadena> sin condiciones, en orden, en JUMP_POSITIONS.
# Devuelve lo que ipt_read: 0, 1 (no existe <padre>) o 9 (no se pudo leer)
JUMP_POSITIONS=()
jump_positions() {
  local rc=0
  JUMP_POSITIONS=()
  ipt_read -S "$1" || rc=$?
  ((rc == 0)) || return "${rc}"
  mapfile -t JUMP_POSITIONS < <(awk -v parent="$1" -v target="$2" '
    $1 == "-A" && $2 == parent { n++; if (NF == 4 && $3 == "-j" && $4 == target) print n }' <<< "${IPT_OUT}")
}

# ---------------------------------------------------------------- apply

# El salto de <padre> a <cadena> queda en la primera posición y una sola vez. Si ya es así no toca nada; si no, pone el
# nuevo antes de quitar los viejos, así que nunca hay un instante sin él
ensure_first_jump() {
  local parent=$1 chain=$2 positions=() extras=() position i
  jump_positions "${parent}" "${chain}" || {
    echo "Error: no se pudieron leer las reglas de ${parent} con iptables" >&2
    exit 1
  }
  positions=("${JUMP_POSITIONS[@]}")
  if ((${#positions[@]} > 0)) && [[ ${positions[0]} -eq 1 ]]; then
    extras=("${positions[@]:1}")
  else
    iptables -w 10 -I "${parent}" 1 -j "${chain}"
    for position in "${positions[@]}"; do
      extras+=("$((position + 1))")
    done
  fi
  # De la última a la primera, para que cada borrado no cambie la posición de los siguientes
  for ((i = ${#extras[@]} - 1; i >= 0; i--)); do
    iptables -w 10 -D "${parent}" "${extras[i]}"
  done
}

apply() {
  chain_exists "${DOCKER_CHAIN}" || iptables -w 10 -N "${DOCKER_CHAIN}"
  {
    echo "*filter"
    # Declarar una cadena que ya existe la vacía dentro de la misma transacción
    echo ":${FORWARD_CHAIN} - [0:0]"
    echo ":${INPUT_CHAIN} - [0:0]"
    forward_rules | sed "s/^/-A ${FORWARD_CHAIN} /"
    input_rules | sed "s/^/-A ${INPUT_CHAIN} /"
    echo "COMMIT"
  } | iptables-restore --wait 10 --noflush
  ensure_first_jump "${DOCKER_CHAIN}" "${FORWARD_CHAIN}"
  ensure_first_jump INPUT "${INPUT_CHAIN}"
  echo "Firewall de salida aplicado: ${#BLOCKED[@]} rangos bloqueados en ${#BRIDGES[@]} bridges"
}

# ---------------------------------------------------------------- remove

remove() {
  local parent chain positions pair i state
  for pair in "${DOCKER_CHAIN} ${FORWARD_CHAIN}" "INPUT ${INPUT_CHAIN}"; do
    read -r parent chain <<< "${pair}"
    # Sin la cadena de Docker (1) no hay saltos, pero la nuestra puede seguir ahí
    state=0
    jump_positions "${parent}" "${chain}" || state=$?
    if ((state > 1)); then
      echo "Error: no se pudieron leer las reglas de ${parent} con iptables: el firewall puede seguir puesto" >&2
      exit 1
    fi
    positions=("${JUMP_POSITIONS[@]}")
    for ((i = ${#positions[@]} - 1; i >= 0; i--)); do
      iptables -w 10 -D "${parent}" "${positions[i]}"
    done
    state=0
    chain_exists "${chain}" || state=$?
    if ((state == 0)); then
      iptables -w 10 -F "${chain}"
      iptables -w 10 -X "${chain}"
    elif ((state > 1)); then
      echo "Error: no se pudo leer la cadena ${chain} con iptables: el firewall puede seguir puesto" >&2
      exit 1
    fi
  done
  echo "Firewall de salida quitado"
}

# ---------------------------------------------------------------- check

problems=()
UNRELIABLE="sin una lectura fiable no se da por bueno"

# Las reglas esperadas de <cadena> (las que imprime <generador>) están todas y no hay otras. Una lectura que no se pudo hacer
# es un problema aparte («no se pudo leer»), no «falta»
check_chain() {
  local chain=$1 generator=$2 expected=0 present=0 absent=0 unreadable=0 first_absent="" rule spec state=0
  ipt_read -S "${chain}" || state=$?
  if ((state == 1)); then
    problems+=("falta la cadena ${chain}")
    return
  elif ((state != 0)); then
    problems+=("no se pudo leer la cadena ${chain} (iptables no respondió): ${UNRELIABLE}")
    return
  fi
  present=$(grep -c '^-A ' <<< "${IPT_OUT}" || true)
  while IFS= read -r rule; do
    expected=$((expected + 1))
    read -ra spec <<< "${rule}"
    state=0
    ipt_read -C "${chain}" "${spec[@]}" || state=$?
    if ((state == 1)); then
      absent=$((absent + 1))
      [[ -n ${first_absent} ]] || first_absent=${rule}
    elif ((state != 0)); then
      unreadable=$((unreadable + 1))
    fi
  done < <("${generator}")
  if ((unreadable > 0)); then
    problems+=("no se pudieron leer ${unreadable} de ${expected} reglas de ${chain} (iptables no respondió): ${UNRELIABLE}")
  elif ((absent > 0)); then
    problems+=("a ${chain} le faltan ${absent} de ${expected} reglas (la primera: ${first_absent})")
  elif ((present != expected)); then
    problems+=("${chain} tiene ${present} reglas y debería tener ${expected}: sobra alguna")
  fi
}

# El salto de <padre> a <cadena> existe, una sola vez y el primero
check_jump() {
  local parent=$1 chain=$2 state=0
  jump_positions "${parent}" "${chain}" || state=$?
  if ((state == 1)); then
    problems+=("falta la cadena ${parent}")
  elif ((state != 0)); then
    problems+=("no se pudo leer la cadena ${parent} (iptables no respondió): ${UNRELIABLE}")
  elif ((${#JUMP_POSITIONS[@]} == 0)); then
    problems+=("${parent} no salta a ${chain}")
  elif ((JUMP_POSITIONS[0] != 1)); then
    problems+=("el salto de ${parent} a ${chain} está en la posición ${JUMP_POSITIONS[0]}, no en la primera: otra regla decide antes")
  elif ((${#JUMP_POSITIONS[@]} > 1)); then
    problems+=("${parent} salta ${#JUMP_POSITIONS[@]} veces a ${chain}")
  fi
}

# Las redes de Docker de OpsWatch que existen usan el bridge que las reglas esperan. Una red sin su
# `com.docker.network.bridge.name` recibe un bridge automático (br-…) y queda fuera de las reglas sin que nada lo diga.
# Las que todavía no existen no son un fallo: las reglas valen por interfaz y esperan
check_networks() {
  local networks bridge network got
  if ! command -v "${DOCKER}" > /dev/null; then
    problems+=("no encuentro ${DOCKER}: no se puede comprobar el bridge de las redes de Docker")
    return
  fi
  # Parado a propósito: la consulta de abajo lo arrancaría por docker.socket, para todos los servicios del servidor
  # (disk-check.sh pasa por aquí cada hora)
  if ! systemctl is-active --quiet docker.service; then
    problems+=("Docker está parado: no se puede comprobar el bridge de las redes de Docker")
    return
  fi
  if ! networks=$(timeout 20 "${DOCKER}" network ls --format '{{.Name}}' 2> /dev/null); then
    problems+=("Docker no responde: no se puede comprobar el bridge de las redes de Docker")
    return
  fi
  for bridge in "${BRIDGES[@]}"; do
    network=opswatch-${bridge#ow-}
    grep -qxF -- "${network}" <<< "${networks}" || continue
    got=$(timeout 20 "${DOCKER}" network inspect -f '{{index .Options "com.docker.network.bridge.name"}}' "${network}" 2> /dev/null || true)
    if [[ ${got} != "${bridge}" ]]; then
      problems+=("la red ${network} usa el bridge '${got:-automático}' y no ${bridge}: sus contenedores quedan fuera de las reglas. Recréala desde deploy/compose.yml: para el entorno, \`docker compose down\` y \`up -d\`")
    fi
  done
}

check() {
  local state=0
  check_chain "${FORWARD_CHAIN}" forward_rules
  check_chain "${INPUT_CHAIN}" input_rules
  check_jump "${DOCKER_CHAIN}" "${FORWARD_CHAIN}"
  check_jump INPUT "${INPUT_CHAIN}"
  # Sin este salto, DOCKER-USER no ve nada: es lo que pasa con el backend nftables de Docker, que no usa iptables. Y tiene
  # que ser la primera regla de FORWARD: un ACCEPT anterior (ufw, firewalld, un script) deja pasar el tráfico sin llegar
  # a nuestras reglas
  jump_positions FORWARD "${DOCKER_CHAIN}" || state=$?
  if ((state != 0)); then
    problems+=("no se pudo leer la cadena FORWARD (iptables no respondió): ${UNRELIABLE}")
  elif ((${#JUMP_POSITIONS[@]} == 0)); then
    problems+=("FORWARD no pasa por ${DOCKER_CHAIN}: Docker no usa el backend de iptables o no ha arrancado, y las reglas de salida no se aplican")
  elif ((JUMP_POSITIONS[0] != 1)); then
    problems+=("el salto de FORWARD a ${DOCKER_CHAIN} está en la posición ${JUMP_POSITIONS[0]}: otra regla decide antes y se salta el firewall. Reiniciar Docker lo vuelve a poner el primero; si vuelve a pasar, hay que quitar la regla que se adelanta (iptables -S FORWARD)")
  fi
  check_networks
  if ((${#problems[@]} > 0)); then
    echo "Firewall de salida incorrecto:" >&2
    printf '  - %s\n' "${problems[@]}" >&2
    exit 1
  fi
  echo "Firewall de salida correcto"
}

"${action}"
