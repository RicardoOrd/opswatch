#!/usr/bin/env bash
# deploy-check: alone
# El smoke de e2e/smoke (OW-059) contra producción y staging a través de Caddy, los dos a la vez: crea en cada entorno,
# por la API y Mailpit, una cuenta verificada con una organización y un proyecto, y lanza `npm run smoke` con ella. Debe
# pasar con lo que hay y fallar cuando algo de lo que vigila no se cumple: contraseña mala, staging sin su clave, y un
# servidor que no manda HSTS y deja abierto /actuator/info.
#
# Corre solo: proxy.sh agota el límite de inicios de sesión de esta IP a propósito, y el smoke inicia sesión desde ella.
# Necesita Node (el de e2e/.node-version) y `npm ci` hecho en e2e/. Los nombres *.opswatch.test no existen en el DNS: el
# smoke los manda a 127.0.0.1 (SMOKE_RESOLVE_IP) en su navegador y en sus peticiones, sin tocar /etc/hosts. El certificado
# es el de la CA interna de Caddy: SMOKE_IGNORE_TLS=1, solo para estas pruebas.
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0
# shellcheck disable=SC2015,SC2329
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

W=${STATE}/smoke-check
E2E=${ROOT}/e2e
mkdir -p "${W}"
STAGING_KEY=$(< "${ETC}/caddy/staging-key")
server_pid=""
plain_pid=""
cleanup() {
  [[ -z ${server_pid} ]] || kill "${server_pid}" 2> /dev/null
  [[ -z ${plain_pid} ]] || kill "${plain_pid}" 2> /dev/null
}
trap cleanup EXIT

check_begin "requisitos del smoke"
if ! command -v node > /dev/null || ! command -v npm > /dev/null; then
  bad "no hay node ni npm accesibles para root"
  finish
fi
[[ -d ${E2E}/node_modules/@playwright/test ]] && ok "e2e/ tiene sus dependencias" || { bad "falta \`npm ci\` en e2e/"; finish; }

# api <entorno> <método> <ruta> [argumentos de curl…]: la API de un entorno a través de Caddy. Staging pide su clave
api() {
  local environment=$1 method=$2 path=$3
  shift 3
  local extra=()
  [[ ${environment} == staging ]] && extra=(-H "X-Staging-Key: ${STAGING_KEY}")
  curl_env "${environment}" -X "${method}" -H 'Content-Type: application/json' "${extra[@]}" "$@" \
    "https://$(host_of "${environment}")${path}"
}

# El token del enlace del email de verificación de <correo>: va en el fragmento (`…#token=…`)
verification_token() {
  local address=$1 id
  id=$(curl -fsS -G --data-urlencode "query=to:${address}" "${MAILPIT_API}/search" \
    | jq -r '[.messages[] | select(.Subject == "Verify your OpsWatch email address")][0].ID // empty')
  [[ -n ${id} ]] || return 1
  curl -fsS "${MAILPIT_API}/message/${id}" | jq -r .Text | grep -oE '#token=[^[:space:]"<>&)]+' | head -n 1 | cut -c8-
}

# provision <entorno>: cuenta verificada con organización y proyecto. Deja SMOKE_EMAIL y SMOKE_PASSWORD en
# ${W}/<entorno>.account (0600). Sale con 1 y dice en qué paso se quedó
provision() {
  local environment=$1 email password code token access_token org_id
  email="smoke-${environment}-$(openssl rand -hex 4)@example.test"
  # Con letras, dígitos y guiones, sin ser una contraseña de las más comunes
  password="smk-$(openssl rand -hex 16)"
  code=$(api "${environment}" POST /api/v1/auth/register -o /dev/null -w '%{http_code}' \
    -d "{\"email\":\"${email}\",\"displayName\":\"Smoke check\",\"password\":\"${password}\"}")
  [[ ${code} == 202 ]] || { echo "registro: ${code}"; return 1; }
  wait_for 40 verification_token "${email}" || { echo "el email de verificación no llegó"; return 1; }
  token=$(verification_token "${email}")
  code=$(api "${environment}" POST /api/v1/auth/verify-email -o /dev/null -w '%{http_code}' -d "{\"token\":\"${token}\"}")
  [[ ${code} == 204 ]] || { echo "verify-email: ${code}"; return 1; }
  access_token=$(api "${environment}" POST /api/v1/auth/login -d "{\"email\":\"${email}\",\"password\":\"${password}\"}" | jq -r '.accessToken // empty')
  [[ -n ${access_token} ]] || { echo "login por la API sin token"; return 1; }
  org_id=$(api "${environment}" POST /api/v1/organizations -H "Authorization: Bearer ${access_token}" -d '{"name":"Smoke check"}' | jq -r '.id // empty')
  [[ -n ${org_id} ]] || { echo "la organización no se creó"; return 1; }
  code=$(api "${environment}" POST "/api/v1/organizations/${org_id}/projects" -H "Authorization: Bearer ${access_token}" \
    -o /dev/null -w '%{http_code}' -d '{"name":"Smoke project"}')
  [[ ${code} == 201 ]] || { echo "el proyecto no se creó: ${code}"; return 1; }
  (
    umask 077
    printf 'SMOKE_EMAIL=%s\nSMOKE_PASSWORD=%s\n' "${email}" "${password}" > "${W}/${environment}.account"
  )
}

# run_smoke <entorno> <salida> [-- argumentos de npm run smoke]: el smoke contra un entorno, con su cuenta. Las variables
# SMOKE_* que haya fuera se ignoran; las de este entorno van por `env`. SMOKE_PASSWORD_OVERRIDE y KEY_OVERRIDE permiten
# romper una cosa a propósito
run_smoke() {
  local environment=$1 out=$2
  shift 2
  local smoke_email smoke_password staging_key=""
  smoke_email=$(sed -n 's/^SMOKE_EMAIL=//p' "${W}/${environment}.account")
  smoke_password=${SMOKE_PASSWORD_OVERRIDE:-$(sed -n 's/^SMOKE_PASSWORD=//p' "${W}/${environment}.account")}
  [[ ${environment} == staging ]] && staging_key=${KEY_OVERRIDE-${STAGING_KEY}}
  (
    cd "${E2E}" || exit 1
    env SMOKE_URL="${SMOKE_URL_OVERRIDE:-https://$(host_of "${environment}")}" SMOKE_EMAIL="${smoke_email}" \
      SMOKE_PASSWORD="${smoke_password}" STAGING_KEY="${staging_key}" \
      SMOKE_IGNORE_TLS=1 SMOKE_RESOLVE_IP=127.0.0.1 CI=1 npm run smoke --silent -- "$@"
  ) > "${out}" 2>&1
}

check_begin "cuentas de prueba en los dos entornos"
pids=()
for environment in prod staging; do
  (provision "${environment}" > "${W}/provision-${environment}.log" 2>&1) &
  pids+=($!)
done
provisioned=1
for index in 0 1; do
  environment=$([[ ${index} == 0 ]] && echo prod || echo staging)
  if wait "${pids[${index}]}"; then
    ok "${environment}: cuenta verificada con organización y proyecto"
  else
    bad "${environment}: $(cat "${W}/provision-${environment}.log")"
    provisioned=0
  fi
done
((provisioned)) || finish

check_begin "el smoke pasa en producción y en staging, a la vez"
pids=()
for environment in prod staging; do
  run_smoke "${environment}" "${W}/smoke-${environment}.log" &
  pids+=($!)
done
for index in 0 1; do
  environment=$([[ ${index} == 0 ]] && echo prod || echo staging)
  if wait "${pids[${index}]}"; then
    ok "${environment}: $(grep -oE '[0-9]+ passed' "${W}/smoke-${environment}.log" | tail -n 1) en el smoke"
  else
    bad "${environment}: el smoke falló"
    sed 's/^/      /' "${W}/smoke-${environment}.log"
  fi
done
# Staging corre una prueba más que producción (la de la clave): la prueba que se salta sería una vacía
grep -q 'answers 403 without the key' "${W}/smoke-staging.log" && ! grep -qE 'skipped|^\s+-\s' "${W}/smoke-staging.log" \
  && ok "staging ejecuta también las pruebas de su clave" || bad "staging no ejecutó las pruebas de su clave: $(grep -E 'skipped|passed|failed' "${W}/smoke-staging.log" | head -3)"
check_begin "el smoke no escribe contraseñas, claves ni deja informes"
leak=0
for environment in prod staging; do
  password=$(sed -n 's/^SMOKE_PASSWORD=//p' "${W}/${environment}.account")
  grep -qF -- "${password}" "${W}/smoke-${environment}.log" && leak=1
done
grep -qF -- "${STAGING_KEY}" "${W}/smoke-prod.log" "${W}/smoke-staging.log" && leak=1
((leak == 0)) && ok "ni la contraseña ni la clave de staging salen en la salida" || bad "la salida del smoke lleva una contraseña o la clave de staging"
[[ ! -e ${E2E}/test-results && ! -e ${E2E}/playwright-report ]] && ok "no quedan test-results ni playwright-report en e2e/" || bad "el smoke dejó test-results o playwright-report"

check_begin "el smoke falla cuando debe"
SMOKE_PASSWORD_OVERRIDE="mala-$(openssl rand -hex 8)" run_smoke prod "${W}/neg-password.log" --grep 'signs in'
rc=$?
((rc != 0)) && grep -q 'signs in through the interface' "${W}/neg-password.log" \
  && ok "con la contraseña mala falla el inicio de sesión (salió con ${rc})" || bad "con la contraseña mala el smoke no falló como debía (salió con ${rc})"

KEY_OVERRIDE="" run_smoke staging "${W}/neg-key.log" --grep 'loads the interface'
rc=$?
((rc != 0)) && ok "sin la clave de staging falla la carga de la interfaz (salió con ${rc})" || bad "sin la clave de staging el smoke pasó"
KEY_OVERRIDE="otra-$(openssl rand -hex 8)" run_smoke staging "${W}/neg-wrongkey.log" --grep 'loads the interface'
rc=$?
((rc != 0)) && ok "con otra clave falla igual (salió con ${rc})" || bad "con otra clave el smoke pasó"

# Un servidor https que responde 200 a todo, sin HSTS y con /actuator/info abierto: las pruebas de cabeceras y de
# management tienen que fallar, y solo esas. Apunta, de cada petición, si trae la clave de staging (nunca su valor)
BAD_PORT=$((20000 + RANDOM % 10000))
PLAIN_PORT=$((BAD_PORT + 1))
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=bad.opswatch.test -keyout "${W}/bad.key" -out "${W}/bad.crt" 2> /dev/null
cat > "${W}/bad-server.py" <<'PY'
import http.server
import ssl
import sys

# bad-server.py <puerto> <registro> tls <certificado> <clave>  |  bad-server.py <puerto> <registro> plain
port, log, mode = int(sys.argv[1]), sys.argv[2], sys.argv[3]


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        with open(log, 'a') as out:
            out.write('%s %s x-staging-key=%s\n' % (mode, self.path, 'present' if self.headers.get('X-Staging-Key') else 'absent'))
        if mode == 'plain':
            self.send_response(301)
            self.send_header('Location', 'https://bad.opswatch.test:%d/' % (port - 1))
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        body = b'{"status":"UP","build":{"version":"9.9.9"}}' if 'actuator' in self.path else b'<html><body><h1>hola</h1></body></html>'
        self.send_response(200)
        self.send_header('Content-Type', 'application/json' if 'actuator' in self.path else 'text/html')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler)
if mode == 'tls':
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(sys.argv[4], sys.argv[5])
    server.socket = context.wrap_socket(server.socket, server_side=True)
server.serve_forever()
PY
: > "${W}/bad-requests.log"
python3 "${W}/bad-server.py" "${BAD_PORT}" "${W}/bad-requests.log" tls "${W}/bad.crt" "${W}/bad.key" &
server_pid=$!
python3 "${W}/bad-server.py" "${PLAIN_PORT}" "${W}/bad-requests.log" plain &
plain_pid=$!
wait_for 10 curl -sk "https://127.0.0.1:${BAD_PORT}/" || bad "el servidor defectuoso no arrancó"
wait_for 10 curl -s -o /dev/null "http://127.0.0.1:${PLAIN_PORT}/" || bad "el servidor http de prueba no arrancó"
: > "${W}/bad-requests.log"
# Cuenta de producción, pero apuntando al servidor defectuoso (por nombre, que SMOKE_RESOLVE_IP manda a 127.0.0.1)
SMOKE_URL_OVERRIDE="https://bad.opswatch.test:${BAD_PORT}" run_smoke prod "${W}/neg-headers.log" --grep 'sends HSTS|keeps management closed'
rc=$?
((rc != 0)) && grep -q 'sends HSTS' "${W}/neg-headers.log" && grep -q 'keeps management closed' "${W}/neg-headers.log" \
  && ok "sin HSTS y con /actuator/info abierto fallan las dos pruebas (salió con ${rc})" \
  || bad "el servidor sin HSTS y con management abierto no hizo fallar las dos pruebas (salió con ${rc}): $(tail -n 15 "${W}/neg-headers.log")"
grep -q '2 failed' "${W}/neg-headers.log" \
  && ok "falla exactamente esas dos pruebas" || bad "no fallaron exactamente dos pruebas: $(grep -E 'passed|failed' "${W}/neg-headers.log")"

check_begin "la clave de staging no sale por http"
# Con la clave de staging, el smoke pide la raíz por https (con la clave: es el control positivo) y la redirección por http
# (sin ella: el puerto 80 lo escucha cualquiera)
: > "${W}/bad-requests.log"
SMOKE_URL_OVERRIDE="https://bad.opswatch.test:${BAD_PORT}" run_smoke staging "${W}/leak-https.log" --grep 'sends HSTS'
grep -q '^tls / x-staging-key=present$' "${W}/bad-requests.log" && ok "por https la clave sí viaja (la prueba no está vacía)" || bad "por https no viajó la clave: $(< "${W}/bad-requests.log")"
: > "${W}/bad-requests.log"
SMOKE_URL_OVERRIDE="https://bad.opswatch.test:${PLAIN_PORT}" run_smoke staging "${W}/leak-http.log" --grep 'redirects http'
grep -q '^plain / x-staging-key=absent$' "${W}/bad-requests.log" && ok "la petición por http llegó, sin la clave" || bad "la petición por http no llegó o llevaba la clave: $(< "${W}/bad-requests.log")"
grep -q 'x-staging-key=present' "${W}/bad-requests.log" && bad "la clave de staging salió por http" || ok "ninguna petición por http llevó la clave"
grep -q '1 passed' "${W}/leak-http.log" && ok "y la prueba de la redirección pasa" || bad "la prueba de la redirección no pasó: $(tail -n 8 "${W}/leak-http.log")"

finish
