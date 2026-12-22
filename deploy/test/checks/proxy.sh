#!/usr/bin/env bash
# Caddy delante de los dos entornos: qué publica, qué cierra y qué IP ve la aplicación (OW-056).
#   - los dos entornos responden su readiness a través de Caddy, sin puertos publicados en la aplicación ni en la base;
#   - HTTP redirige a HTTPS y HSTS sale una sola vez;
#   - /actuator/info, /actuator/prometheus y el resto de management no responden nada útil;
#   - staging pide la clave (cabecera, cookie o /__access);
#   - ni esa clave ni el token de la baja de un clic quedan en el registro de accesos;
#   - un X-Forwarded-For falso no cambia la IP que cuenta el límite de login, y la aplicación sí distingue IP reales.
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0
# shellcheck disable=SC2015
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
one_click_logged() { docker logs "$(container_of caddy caddy)" 2>&1 | grep -q one-click-unsubscribe; }
wait_for 10 one_click_logged && ok "el registro tiene la petición de baja (la prueba no está vacía)" || bad "el registro de Caddy no tiene la petición de baja"
caddy_log=$(docker logs "$(container_of caddy caddy)" 2>&1)
grep -q '"/__access' <<< "${caddy_log}" && ok "el registro tiene las peticiones a /__access (la prueba no está vacía)" || bad "el registro de Caddy no tiene /__access"
grep -qF -- "${STAGING_KEY}" <<< "${caddy_log}" && bad "la clave de staging aparece en el registro de Caddy" || ok "la clave de staging no aparece en el registro"
grep -qF -- "${one_click_token}" <<< "${caddy_log}" && bad "el token de la baja aparece en el registro de Caddy" || ok "el token de la baja no aparece en el registro"
curl_env prod -D - -o /dev/null "https://$(host_of prod)/" | grep -qi '^alt-svc:' && bad "Caddy anuncia HTTP/3, que no se publica" || ok "Caddy no anuncia HTTP/3"

check_begin "Caddy y la aplicación se ponen de acuerdo en la IP del proxy"
for environment in prod staging; do
  caddy_ip=$(docker inspect -f "{{(index .NetworkSettings.Networks \"opswatch-${environment}-edge\").IPAddress}}" "$(container_of caddy caddy)")
  proxies=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$(container_of "${environment}" app)" | sed -n 's/^SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES=//p')
  [[ -n ${caddy_ip} && ${proxies} == "${caddy_ip}/32" ]] && ok "${environment}: Caddy es ${caddy_ip} y la aplicación solo confía en ${proxies}" \
    || bad "${environment}: Caddy es '${caddy_ip}' y la aplicación confía en '${proxies}'"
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

# Un cliente con otra IP real: un contenedor en la red edge del entorno, que llega a Caddy por su IP fija
login_from_other_ip() {
  local environment=$1 caddy_ip
  caddy_ip=$(docker inspect -f "{{(index .NetworkSettings.Networks \"opswatch-${environment}-edge\").IPAddress}}" "$(container_of caddy caddy)")
  local extra=()
  [[ ${environment} == staging ]] && extra=(--header "X-Staging-Key: ${STAGING_KEY}")
  docker run --rm --network "opswatch-${environment}-edge" --add-host "$(host_of "${environment}"):${caddy_ip}" \
    --entrypoint wget "${OPSWATCH_IMAGE}" -S -q -O /dev/null --no-check-certificate "${extra[@]}" \
    --header 'Content-Type: application/json' --header 'X-Forwarded-For: 203.0.113.99' \
    --post-data "{\"email\":\"$(openssl rand -hex 6)@example.test\",\"password\":\"$(openssl rand -hex 8)\"}" \
    "https://$(host_of "${environment}")/api/v1/auth/login" 2>&1 | grep -m1 -oE 'HTTP/[0-9.]+ [0-9]+' | awk '{print $2}'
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

finish
