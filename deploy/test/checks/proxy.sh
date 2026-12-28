#!/usr/bin/env bash
# El Caddy del servidor delante de los dos entornos: qué publica, qué cierra y qué IP ve la aplicación (OW-056, OW-063).
#   - los dos entornos responden su readiness a través de Caddy, sin puertos publicados en la aplicación ni en la base;
#   - HTTP redirige a HTTPS y HSTS sale una sola vez;
#   - /actuator/info, /actuator/prometheus y el resto de management no responden nada útil;
#   - staging pide la clave (cabecera, cookie o /__access);
#   - ni esa clave ni el token de la baja de un clic quedan en el registro de accesos;
#   - la aplicación solo se fía del gateway de su red (el servidor), que es la IP desde la que le llega Caddy;
#   - un X-Forwarded-For falso no cambia la IP que cuenta el límite de login, y la aplicación sí distingue IP reales;
#   - con las opciones globales del servidor `log_credentials` y `trusted_proxies`, ni la clave ni la cookie ni Authorization
#     salen en el registro, y un X-Forwarded-For falso no llega a la aplicación (otro Caddy aparte, con una «aplicación» que
#     devuelve las cabeceras que recibe); en rojo, sin el filtro, el registro lleva la clave;
#   - staging sin la clave en el servidor (el fichero falta o está vacío) no se abre a nadie: 403 en las tres entradas. Se prueba con
#     otro Caddy, aparte del del sistema (los demás checks usan la clave a la vez), y en rojo: sin la guarda de la plantilla, ese
#     mismo caso abre staging.
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0
# shellcheck disable=SC2015,SC2119,SC2329
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

STAGING_KEY=$(< "${ETC}/caddy/staging-key")
KEY_HEADER=(-H "X-Staging-Key: ${STAGING_KEY}")

# Argumentos extra de curl para llegar a un entorno: staging pide la clave
access() {
  [[ $1 == staging ]] && printf '%s\n' "${KEY_HEADER[@]}" || true
}

for environment in prod staging; do
  host=$(host_of "${environment}")
  mapfile -t auth < <(access "${environment}")

  check_begin "${environment}: lo que publica Caddy"
  body=$(curl_env "${environment}" "https://${host}/actuator/health/readiness" 2> /dev/null || true)
  [[ $(jq -r .status <<< "${body}" 2> /dev/null) == UP ]] && ok "readiness responde UP a través de Caddy" || bad "readiness no responde UP: ${body}"
  [[ $(status "${environment}" / "${auth[@]}") == 200 ]] && ok "la interfaz carga en /" || bad "/ no da 200"
  [[ $(curl_env "${environment}" "${auth[@]}" "https://${host}/" | grep -c '<app-root') -ge 1 ]] && ok "/ es la interfaz de Angular" || bad "/ no es la interfaz"
  [[ $(status "${environment}" /api/v1/me "${auth[@]}") == 401 ]] && ok "la API responde (401 sin token)" || bad "/api/v1/me no da 401"

  check_begin "${environment}: la aplicación y la base no publican puertos"
  for service in app postgres; do
    ports=$(docker inspect -f '{{json .NetworkSettings.Ports}}' "$(container_of "${environment}" "${service}")" | jq -r '[.[] | select(. != null)] | length')
    [[ ${ports} == 0 ]] && ok "${service}: ningún puerto publicado" || bad "${service} publica ${ports} puerto(s)"
  done

  check_begin "${environment}: HTTP, HSTS y management"
  code=$(curl_env "${environment}" -o /dev/null -w '%{http_code} %{redirect_url}' "http://${host}/")
  [[ ${code} == "308 https://${host}/" ]] && ok "http redirige a https" || bad "http no redirige: ${code}"
  hsts=$(curl_env "${environment}" -D - -o /dev/null "${auth[@]}" "https://${host}/" | tr -d '\r' | grep -i '^strict-transport-security:')
  [[ $(wc -l <<< "${hsts}") -eq 1 && ${hsts,,} == 'strict-transport-security: max-age=31536000; includesubdomains' ]] \
    && ok "HSTS una sola vez, con max-age de un año y includeSubDomains" || bad "HSTS incorrecto: ${hsts}"
  for path in /actuator /actuator/ /actuator/info /actuator/prometheus /actuator/health /actuator/health/liveness /actuator/env /actuator/metrics; do
    response=$(curl_env "${environment}" -w '\n%{http_code}' "${auth[@]}" "https://${host}${path}")
    code=${response##*$'\n'}
    [[ ${code} == 404 && ${response} != *'"status"'* && ${response} != *'# HELP'* && ${response} != *version* ]] \
      && ok "${path}: 404 sin contenido" || bad "${path}: responde ${code}: ${response:0:80}"
  done
done

check_begin "staging: la clave"
host=$(host_of staging)
body=$(curl_env staging "https://${host}/actuator/health/readiness")
[[ $(jq -r .status <<< "${body}" 2> /dev/null) == UP ]] && ok "readiness abierta sin clave" || bad "readiness pide clave: ${body}"
for path in / /api/v1/me /v3/api-docs /swagger-ui.html /assets/x; do
  [[ $(status staging "${path}") == 403 ]] && ok "${path} sin clave: 403" || bad "${path} sin clave no da 403: $(status staging "${path}")"
done
[[ $(status staging / -H "X-Staging-Key: ${STAGING_KEY}x") == 403 ]] && ok "cabecera con otra clave: 403" || bad "una clave equivocada pasó"
[[ $(status staging / -H 'X-Staging-Key;') == 403 ]] && ok "cabecera vacía: 403" || bad "una cabecera vacía pasó"
[[ $(status staging / -H 'Cookie: opswatch_staging=') == 403 ]] && ok "cookie vacía: 403" || bad "una cookie vacía pasó"
[[ $(status staging / -H 'Cookie: opswatch_staging=otra') == 403 ]] && ok "cookie con otra clave: 403" || bad "una cookie equivocada pasó"
[[ $(status staging / "${KEY_HEADER[@]}") == 200 ]] && ok "cabecera con la clave: 200" || bad "la cabecera con la clave no pasa"
[[ $(status staging / -H "Cookie: opswatch_staging=${STAGING_KEY}") == 200 ]] && ok "cookie con la clave: 200" || bad "la cookie con la clave no pasa"
[[ $(status staging "/__access") == 403 ]] && ok "/__access sin clave: 403" || bad "/__access sin clave no da 403"
[[ $(status staging "/__access?key=otra") == 403 ]] && ok "/__access con otra clave: 403" || bad "/__access con otra clave no da 403"
headers=$(curl_env staging -D - -o /dev/null "https://${host}/__access?key=${STAGING_KEY}" | tr -d '\r')
head -n 1 <<< "${headers}" | grep -q ' 303' && ok "/__access con la clave: 303" || bad "/__access con la clave no da 303"
cookie=$(grep -i '^set-cookie: opswatch_staging=' <<< "${headers}")
[[ ${cookie} == *HttpOnly* && ${cookie} == *Secure* && ${cookie} == *SameSite=Lax* ]] && ok "la cookie es HttpOnly, Secure y SameSite=Lax" || bad "cookie sin los atributos: ${cookie:0:60}"
jar=$(mktemp)
[[ $(curl_env staging -c "${jar}" -b "${jar}" -L -o /dev/null -w '%{http_code}' "https://${host}/__access?key=${STAGING_KEY}") == 200 ]] \
  && ok "con la cookie del navegador, / da 200" || bad "el recorrido de /__access no termina en 200"
[[ $(curl_env staging -b "${jar}" -o /dev/null -w '%{http_code}' "https://${host}/") == 200 ]] && ok "la cookie guardada abre staging" || bad "la cookie guardada no abre staging"
rm -f "${jar}"
robots() { curl_env staging -D - -o /dev/null "$@" | tr -d '\r' | grep -ci '^x-robots-tag: noindex'; }
[[ $(robots "https://${host}/" "${KEY_HEADER[@]}") == 1 ]] && ok "X-Robots-Tag: noindex en el 200" || bad "falta X-Robots-Tag en el 200"
[[ $(robots "https://${host}/") == 1 ]] && ok "X-Robots-Tag: noindex en el 403" || bad "falta X-Robots-Tag en el 403"

check_begin "Nada que sirva para entrar o actuar queda en el registro de Caddy"
# La baja de un clic (RFC 8058) lleva su token en la URL. Este no existe: solo importa que no se escriba
one_click_token="ouc_$(openssl rand -hex 16)"
curl_env prod -o /dev/null -d 'List-Unsubscribe=One-Click' \
  "https://$(host_of prod)/api/v1/notification-recipients/one-click-unsubscribe?token=${one_click_token}"
# shellcheck disable=SC2329  # Lo llama wait_for
one_click_logged() { caddy_log | grep -q one-click-unsubscribe; }
wait_for 10 one_click_logged && ok "el registro tiene la petición de baja (la prueba no está vacía)" || bad "el registro de Caddy no tiene la petición de baja"
caddy_output=$(caddy_log)
grep -q '"/__access' <<< "${caddy_output}" && ok "el registro tiene las peticiones a /__access (la prueba no está vacía)" || bad "el registro de Caddy no tiene /__access"
grep -qF -- "${STAGING_KEY}" <<< "${caddy_output}" && bad "la clave de staging aparece en el registro de Caddy" || ok "la clave de staging no aparece en el registro"
grep -qF -- "${one_click_token}" <<< "${caddy_output}" && bad "el token de la baja aparece en el registro de Caddy" || ok "el token de la baja no aparece en el registro"

check_begin "Caddy y la aplicación se ponen de acuerdo en las IP"
# El Caddy del servidor llega a la aplicación por su IP fija, y ella ve al servidor con la IP del gateway de su red: solo esa es
# de confianza para el X-Forwarded-For
for environment in prod staging; do
  app_ip=$(app_ip_of "${environment}")
  gateway=$(gateway_of "${environment}" edge)
  proxies=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$(container_of "${environment}" app)" | sed -n 's/^SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES=//p')
  [[ -n ${gateway} && ${proxies} == "${gateway}/32" ]] && ok "${environment}: el servidor es ${gateway} y la aplicación solo confía en ${proxies}" \
    || bad "${environment}: el gateway es '${gateway}' y la aplicación confía en '${proxies}'"
  [[ ${app_ip} == "${gateway%.1}.2" ]] && ok "${environment}: la aplicación tiene la IP fija ${app_ip}" || bad "${environment}: la aplicación tiene la IP '${app_ip}', no la .2 de su red"
  # Lo que dice el sitio instalado en /etc/caddy: va a esa IP, a la aplicación (8080) y a la gestión (8081)
  grep -q "reverse_proxy ${app_ip}:8080" /etc/caddy/opswatch.caddy && grep -q "reverse_proxy ${app_ip}:8081" /etc/caddy/opswatch.caddy \
    && ok "${environment}: opswatch.caddy llega a ${app_ip}, por el 8080 y el 8081" || bad "${environment}: opswatch.caddy no llega a ${app_ip}"
done

# El límite de login cuenta por IP. Un cliente que falsea X-Forwarded-For para cambiar de IP en cada petición no debe
# librarse del límite, y la aplicación sí debe distinguir a clientes con IP distintas (si no se fiara de Caddy, vería la
# IP de Caddy para todos)
login() {
  # login <entorno> <xff|-> : un intento de inicio de sesión con un email nuevo; imprime el código HTTP
  local environment=$1 xff=$2 extra=()
  [[ ${xff} == - ]] || extra=(-H "X-Forwarded-For: ${xff}")
  mapfile -t auth < <(access "${environment}")
  curl_env "${environment}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' "${extra[@]}" "${auth[@]}" \
    -d "{\"email\":\"$(openssl rand -hex 6)@example.test\",\"password\":\"$(openssl rand -hex 8)\"}" \
    "https://$(host_of "${environment}")/api/v1/auth/login"
}

# Un cliente con otra IP real: llega desde 127.0.0.2 (Linux acepta cualquier 127.x como origen), con un X-Forwarded-For falso que
# Caddy descarta. Desde fuera del servidor no hay otra: un contenedor de la red edge no llega al Caddy del host (el firewall de
# entrada lo cierra, a propósito)
login_from_other_ip() {
  local environment=$1 extra=()
  [[ ${environment} == staging ]] && extra=(-H "X-Staging-Key: ${STAGING_KEY}")
  curl_env "${environment}" --interface 127.0.0.2 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
    -H 'X-Forwarded-For: 203.0.113.99' "${extra[@]}" \
    -d "{\"email\":\"$(openssl rand -hex 6)@example.test\",\"password\":\"$(openssl rand -hex 8)\"}" \
    "https://$(host_of "${environment}")/api/v1/auth/login"
}

# 20 intentos a la vez, cada uno con un X-Forwarded-For distinto: todos caben en el mismo minuto aunque la máquina vaya
# lenta, y el límite (10 por minuto) tiene que saltar si cuenta la IP real
burst() {
  local environment=$1 dir attempt
  dir=$(mktemp -d)
  for attempt in $(seq 1 20); do
    login "${environment}" "198.51.100.${attempt}" > "${dir}/${attempt}" &
  done
  wait
  cat "${dir}"/*
  rm -rf "${dir}"
}

for environment in prod staging; do
  check_begin "${environment}: X-Forwarded-For falso y límite de login"
  limited=$(burst "${environment}" | grep -c 429)
  ((limited > 0)) && ok "con 20 intentos a la vez y 20 X-Forwarded-For distintos, ${limited} dieron 429: se cuenta la IP real" \
    || bad "ningún intento dio 429: el X-Forwarded-For del cliente cambia la IP que se cuenta"
  # Sin cabecera falsa, la misma IP sigue limitada (el límite repone una ficha cada pocos segundos: se prueban tres)
  still=0
  for attempt in 1 2 3; do
    [[ $(login "${environment}" -) == 429 ]] && still=$((still + 1))
  done
  ((still > 0)) && ok "sin la cabecera falsa, esa IP sigue limitada" || bad "la IP real no queda limitada"
  other=$(login_from_other_ip "${environment}")
  [[ -n ${other} && ${other} != 429 ]] && ok "un cliente con otra IP real no está limitado (${other}): la aplicación ve la IP del cliente" \
    || bad "otro cliente con otra IP real recibe '${other}': la aplicación no distingue IP (¿se fía de Caddy?)"
done


# ------------------------------------------------------------------ staging sin clave en el servidor

W=${STATE}/proxy-check
mkdir -p "${W}"
aux_pid=""
echo_pid=""
cleanup() {
  [[ -z ${aux_pid} ]] || kill "${aux_pid}" 2> /dev/null
  [[ -z ${echo_pid} ]] || kill "${echo_pid}" 2> /dev/null
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Un segundo Caddy, de root y sin API de administración, con la plantilla de deploy/caddy/opswatch.caddy (sin su guarda, si
# se pide) en dos direcciones HTTP de prueba y la clave en ${W}/key. El Caddy del sistema no se toca: los otros checks usan
# su clave a la vez. start_aux <con guarda|sin guarda|sin filtro>. AUX_GLOBALS añade líneas al bloque de opciones globales
# del Caddyfile y AUX_UPSTREAM cambia la dirección de las dos aplicaciones por otra (host:puerto)
start_aux() {
  local variant=$1 template=${ROOT}/deploy/caddy/opswatch.caddy
  [[ -z ${aux_pid} ]] || { kill "${aux_pid}" 2> /dev/null; wait "${aux_pid}" 2> /dev/null; aux_pid=""; }
  case ${variant} in
    "sin guarda")
      # Quitar el control: ninguna entrada exige que la clave no venga vacía
      sed '/vars_regexp/d' "${template}" > "${W}/template"
      ;;
    "sin filtro")
      # Quitar el filtro de credenciales del registro
      sed -e '/request>headers>Authorization delete/d' -e '/request>headers>Cookie delete/d' -e '/resp_headers>Set-Cookie delete/d' \
        -e '/request>headers>X-Staging-Key delete/d' "${template}" > "${W}/template"
      ;;
    *) cp "${template}" "${W}/template" ;;
  esac
  sed -e 's|@@OPSWATCH_PROD_DOMAIN@@|http://prod-aux.opswatch.test:18081|' -e 's|@@OPSWATCH_STAGING_DOMAIN@@|http://staging-aux.opswatch.test:18082|' \
    -e "s|@@OPSWATCH_STAGING_KEY_FILE@@|${W}/key|" "${W}/template" > "${W}/opswatch.caddy"
  [[ -z ${AUX_UPSTREAM:-} ]] || sed -i "s|172\.30\.6[12]\.2:808[01]|${AUX_UPSTREAM}|g" "${W}/opswatch.caddy"
  printf '{\n\tadmin off\n\tauto_https off\n%s}\nimport %s\n' "${AUX_GLOBALS:-}" "${W}/opswatch.caddy" > "${W}/Caddyfile"
  XDG_DATA_HOME="${W}/xdg" XDG_CONFIG_HOME="${W}/xdg" caddy run --config "${W}/Caddyfile" --adapter caddyfile > "${W}/caddy-aux.log" 2>&1 &
  aux_pid=$!
  wait_for 20 bash -c 'exec 3<> /dev/tcp/127.0.0.1/18082'
}

aux() {
  curl -sS --max-time 10 -o /dev/null -w '%{http_code}' --resolve staging-aux.opswatch.test:18082:127.0.0.1 "$@" \
    "http://staging-aux.opswatch.test:18082${AUX_PATH:-/}"
}

# Las tres entradas con un valor que no es una clave (lo normal) y con la forma vacía de cada una: una cabecera, una cookie y
# /__access. Deja los seis códigos en AUX_CODES, separados por espacios
try_entries() {
  local codes=()
  codes+=("$(AUX_PATH=/ aux -H 'X-Staging-Key: x')")
  codes+=("$(AUX_PATH=/ aux -H 'X-Staging-Key;')")
  codes+=("$(AUX_PATH=/ aux -H 'Cookie: opswatch_staging=x')")
  codes+=("$(AUX_PATH=/ aux -H 'Cookie: opswatch_staging=')")
  codes+=("$(AUX_PATH='/__access?key=x' aux)")
  codes+=("$(AUX_PATH='/__access?key=' aux)")
  AUX_CODES=${codes[*]}
}

check_begin "staging sin la clave del servidor: el fichero falta, o está vacío"
start_aux "con guarda"
[[ $(AUX_PATH=/actuator/health/readiness aux) == 200 ]] && ok "el Caddy de prueba responde (la readiness de staging pasa sin clave)" || bad "el Caddy de prueba no responde: $(< "${W}/caddy-aux.log")"
rm -f "${W}/key"
try_entries
[[ ${AUX_CODES} == "403 403 403 403 403 403" ]] && ok "sin fichero: 403 en la cabecera, en la cookie y en /__access (con y sin valor)" || bad "sin fichero, staging no da 403 en todo: ${AUX_CODES}"
: > "${W}/key"
try_entries
[[ ${AUX_CODES} == "403 403 403 403 403 403" ]] && ok "con el fichero vacío: 403 en la cabecera, en la cookie y en /__access (con y sin valor)" || bad "con el fichero vacío, staging no da 403 en todo: ${AUX_CODES}"
printf '%s' "${STAGING_KEY}" > "${W}/key"
[[ $(AUX_PATH=/ aux -H "X-Staging-Key: ${STAGING_KEY}") == 200 && $(AUX_PATH=/ aux -H "Cookie: opswatch_staging=${STAGING_KEY}") == 200 \
  && $(AUX_PATH="/__access?key=${STAGING_KEY}" aux) == 303 ]] \
  && ok "con una clave en el fichero, las tres entradas abren (200, 200 y 303): la prueba no pasa por no tener upstream" \
  || bad "con una clave, las entradas no abren"
try_entries
[[ ${AUX_CODES} == "403 403 403 403 403 403" ]] && ok "con una clave en el fichero, una equivocada o vacía sigue dando 403" || bad "una clave equivocada pasó: ${AUX_CODES}"

check_begin "en rojo: sin la guarda de la plantilla, un fichero vacío o ausente SÍ abre staging"
start_aux "sin guarda"
rm -f "${W}/key"
try_entries
[[ ${AUX_CODES} == *200* || ${AUX_CODES} == *303* ]] && ok "sin la guarda y sin fichero, alguna entrada abre (${AUX_CODES}): la prueba de arriba detecta el fallo" \
  || bad "sin la guarda y sin fichero, staging sigue cerrado (${AUX_CODES}): la prueba de arriba no probaría nada"
: > "${W}/key"
try_entries
[[ ${AUX_CODES} == *200* || ${AUX_CODES} == *303* ]] && ok "sin la guarda y con el fichero vacío, alguna entrada abre (${AUX_CODES})" \
  || bad "sin la guarda y con el fichero vacío, staging sigue cerrado (${AUX_CODES})"

# ------------------------------------------------------------------ las opciones globales del servidor

check_begin "opciones globales del servidor: log_credentials y trusted_proxies"
# El servidor es de más servicios, y sus opciones globales también valen para los sitios de OpsWatch: `log_credentials`
# pondría las cabeceras Cookie, Authorization y Set-Cookie (con la clave de staging) en el registro, y `trusted_proxies`, si
# el cliente no fuera de confianza, descartaría su X-Forwarded-For, pero uno que sí lo fuera lo dejaría pasar. Con una
# «aplicación» que devuelve las cabeceras que recibe y un Caddy aparte con las dos opciones
python3 "${TESTDIR}/echo-headers.py" 18090 > /dev/null 2>&1 &
echo_pid=$!
wait_for 10 bash -c 'exec 3<> /dev/tcp/127.0.0.1/18090' \
  && ok "la «aplicación» de prueba responde" \
  || bad "la aplicación de prueba no arrancó"
export AUX_UPSTREAM=127.0.0.1:18090
export AUX_GLOBALS=$'\tservers {\n\t\tlog_credentials\n\t\ttrusted_proxies static 10.0.0.0/8\n\t}\n'
# De baja entropía a propósito: uno con aspecto de credencial hace fallar secrets-scan
AUTH_PROBE="auth-$(printf '0%.0s' {1..24})"
aux_requests() {
  printf '%s' "${STAGING_KEY}" > "${W}/key"
  aux_body=$(curl -sS --max-time 10 --resolve staging-aux.opswatch.test:18082:127.0.0.1 -H "X-Staging-Key: ${STAGING_KEY}" \
    -H "Cookie: opswatch_staging=${STAGING_KEY}; otra=valor" -H "Authorization: Bearer ${AUTH_PROBE}" -H 'X-Forwarded-For: 203.0.113.99' \
    http://staging-aux.opswatch.test:18082/)
  AUX_PATH="/__access?key=${STAGING_KEY}" aux > /dev/null
}
logged() { (($(grep -c 'handled request' "${W}/caddy-aux.log") >= 2)); }

start_aux "con guarda"
aux_requests
wait_for 10 logged \
  && ok "el Caddy aparte registra las peticiones" \
  || bad "el registro del Caddy aparte no tiene las peticiones: $(tail -n 5 "${W}/caddy-aux.log")"
grep -qF -- "${STAGING_KEY}" "${W}/caddy-aux.log" && bad "la clave de staging aparece en el registro con log_credentials" || ok "la clave de staging no aparece en el registro, con log_credentials puesto"
grep -qF -- "${AUTH_PROBE}" "${W}/caddy-aux.log" && bad "el Authorization aparece en el registro con log_credentials" || ok "ni el Authorization"
xff=$(sed -n 's/^X-Forwarded-For: //Ip' <<< "${aux_body}")
[[ ${xff} == 127.0.0.1 ]] \
  && ok "con trusted_proxies puesto, a la aplicación le llega una sola IP, la del cliente, no la del X-Forwarded-For falso" \
  || bad "a la aplicación le llega X-Forwarded-For «${xff}»"
# En rojo: sin el filtro, log_credentials pone la clave y el Authorization en el registro
start_aux "sin filtro"
aux_requests
wait_for 10 logged
grep -qF -- "${STAGING_KEY}" "${W}/caddy-aux.log" && grep -qF -- "${AUTH_PROBE}" "${W}/caddy-aux.log" \
  && ok "en rojo: sin el filtro, la clave y el Authorization salen en el registro: la prueba de arriba discrimina" \
  || bad "sin el filtro tampoco salen en el registro: la prueba no probaría nada"
unset AUX_UPSTREAM AUX_GLOBALS

finish
