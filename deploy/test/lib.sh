#!/usr/bin/env bash
# Funciones comunes de run.sh y de los checks de deploy/test/checks/*.sh. Se carga con `source`, nunca se ejecuta.
#
# Un check es un script que carga esta librería, hace sus comprobaciones con `ok` y `bad` y termina con `finish`:
#
#   #!/usr/bin/env bash
#   source "$(dirname "$0")/../lib.sh"
#   check_begin "lo que vigila"
#   [[ $(status prod /) == 200 ]] && ok "prod responde" || bad "prod no responde"
#   finish
#
# Cada check sigue tras una comprobación fallida y termina con 1 si alguna falló. Los checks corren a la vez, así que
# no comparten estado: lo que cambie algo global (reiniciar Docker, parar un servicio) lleva en sus primeras líneas
# `# deploy-check: alone` y run.sh lo ejecuta solo y al final.

# shellcheck disable=SC2034  # Variables que usan los checks que cargan esta librería
STATE=${DEPLOY_TEST_STATE:-/tmp/opswatch-deploy-test}
if [[ -f ${STATE}/env.sh ]]; then
  # shellcheck disable=SC1091  # Lo escribe run.sh up
  source "${STATE}/env.sh"
fi
# Lo que env.sh deja a los checks (el contrato de esta librería): rutas de la instalación de prueba, la imagen, los
# dominios, la CA de Caddy, la API de Mailpit y el registro de imágenes de las pruebas
: "${ROOT:=}" "${TESTDIR:=}" "${PREFIX:=}" "${ETC:=}" "${SANDBOX:=}" "${OPSWATCH_IMAGE:=}"
: "${PROD_HOST:=}" "${STAGING_HOST:=}" "${CADDY_CA:=}" "${MAILPIT_API:=}" "${TEST_REGISTRY:=}"

checks_failed=0

check_begin() {
  echo "== $1"
}

ok() {
  echo "  ok   $*"
}

bad() {
  echo "  FAIL $*"
  checks_failed=$((checks_failed + 1))
}

# ok o bad según el estado del comando siguiente: assert "descripción" comando args…
assert() {
  local description=$1
  shift
  if "$@" > /dev/null 2>&1; then
    ok "${description}"
  else
    bad "${description}"
  fi
}

finish() {
  if ((checks_failed > 0)); then
    echo "  ${checks_failed} comprobación(es) fallida(s)"
    exit 1
  fi
  exit 0
}

# Nombre público de un entorno en las pruebas
host_of() {
  case $1 in
    prod) echo "${PROD_HOST}" ;;
    staging) echo "${STAGING_HOST}" ;;
    *) return 1 ;;
  esac
}

# curl contra un entorno a través de Caddy: el dominio de pruebas apunta a este equipo y el certificado se verifica con
# la CA interna de Caddy. curl_env <prod|staging> <argumentos de curl…>; la URL lleva el dominio de siempre
curl_env() {
  local host
  host=$(host_of "$1")
  shift
  curl -sS --max-time 20 --cacert "${CADDY_CA}" \
    --resolve "${host}:443:127.0.0.1" --resolve "${host}:80:127.0.0.1" "$@"
}

# Código de estado de GET <ruta>; los argumentos que sobren van a curl
status() {
  local environment=$1 path=$2
  shift 2
  curl_env "${environment}" -o /dev/null -w '%{http_code}' "$@" "https://$(host_of "${environment}")${path}"
}

# Compose de un entorno con los mismos ficheros que el servidor (y los valores de prueba al final)
dc() {
  local environment=$1
  shift
  docker compose \
    -f "${PREFIX}/${environment}/compose.yml" -f "${TESTDIR}/compose.test.yml" \
    --env-file "${PREFIX}/${environment}/opswatch.env" \
    --env-file "${PREFIX}/${environment}/image.env" \
    --env-file "${STATE}/${environment}.test.env" "$@"
}

dc_mailpit() {
  docker compose -f "${TESTDIR}/mailpit/compose.yml" --env-file "${STATE}/mailpit.test.env" "$@"
}

# El registro de imágenes de las pruebas (127.0.0.1:15000, TEST_REGISTRY). Comparte proyecto con Mailpit: nunca con
# --remove-orphans
dc_registry() {
  docker compose -f "${TESTDIR}/registry/compose.yml" "$@"
}

# Id del contenedor de un servicio: container_of <prod|staging> <servicio>
container_of() {
  dc "$1" ps -q "$2"
}

# Lo que dice el Caddy del sistema (journald): caddy_log [argumentos de journalctl, p. ej. --since]
caddy_log() {
  journalctl -u caddy --no-pager -o cat "$@" 2>&1
}

# La IP de la aplicación de un entorno en su red edge, y su gateway (el servidor, que es como la ve la aplicación)
app_ip_of() {
  docker inspect -f "{{(index .NetworkSettings.Networks \"opswatch-$1-edge\").IPAddress}}" "$(container_of "$1" app)"
}

# Se lee de la interfaz del bridge en el host (los bridges tienen nombre fijo, deploy/compose.yml): con Docker 28, `docker
# network inspect` no trae el `Gateway` de una red `internal` (la de datos). Vacía si la interfaz no existe
gateway_of() {
  ip -4 -o addr show dev "ow-$1-$2" 2> /dev/null | awk '{ sub("/.*", "", $4); print $4; exit }'
}

# Repite un comando hasta que sale bien o se acaba el tiempo: wait_for <segundos> <comando…>. Espera por condición,
# con una pausa corta entre intentos, nunca un tiempo fijo
wait_for() {
  local limit=$1 deadline
  shift
  deadline=$((SECONDS + limit))
  until "$@" > /dev/null 2>&1; do
    if ((SECONDS >= deadline)); then
      return 1
    fi
    sleep 0.5
  done
}
