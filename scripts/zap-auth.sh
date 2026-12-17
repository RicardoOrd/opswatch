#!/usr/bin/env bash
# Crea el usuario del escaneo de ZAP (OW-042) y escribe su access token en stdout; todo lo demás va a stderr.
#
# Registra un email único, lee el email de verificación en la API de Mailpit, lo verifica e inicia sesión. Espera la
# aplicación con compose.zap.yml (perfil staging, rate limits altos) y Mailpit de Compose (--profile mail):
#
#   TOKEN=$(bash scripts/zap-auth.sh)
#
# Variables opcionales: API_URL (http://localhost:8080) y MAILPIT_URL (http://localhost:8025).
# Necesita curl, jq y openssl.
set -euo pipefail

api_url="${API_URL:-http://localhost:8080}"
mailpit_url="${MAILPIT_URL:-http://localhost:8025}"
wait_seconds=60

log() { echo "zap-auth: $*" >&2; }

for tool in curl jq openssl; do
  if ! command -v "$tool" > /dev/null; then
    log "hace falta $tool"
    exit 1
  fi
done

suffix=$(openssl rand -hex 8)
email="zap-${suffix}@example.com"
# Doce caracteres como mínimo y fuera de common-passwords.txt: un sufijo aleatorio basta para las dos cosas
password="Zap-scan-${suffix}"

# POST de un JSON: imprime el cuerpo; con un estado de error, lo escribe en stderr y falla.
# El cuerpo de login lleva la contraseña y la respuesta, el token: ninguno se deja en el log.
post_json() {
  local path=$1 body=$2 response status
  response=$(curl -sS -w '\n%{http_code}' -X POST -H 'Content-Type: application/json' -d "$body" "${api_url}${path}")
  status=${response##*$'\n'}
  response=${response%$'\n'*}
  if [[ ! $status =~ ^2 ]]; then
    log "POST ${path} respondió ${status}"
    if [[ $path != /api/v1/auth/login ]]; then
      echo "$response" >&2
    fi
    return 1
  fi
  printf '%s' "$response"
}

log "registrando ${email}"
post_json /api/v1/auth/register "$(jq -cn --arg e "$email" --arg p "$password" \
  '{email: $e, displayName: "ZAP scan", password: $p}')" > /dev/null

log "esperando el email de verificación (hasta ${wait_seconds} s)"
token=""
deadline=$((SECONDS + wait_seconds))
while [[ -z $token && $SECONDS -lt $deadline ]]; do
  # La búsqueda de Mailpit: GET /api/v1/search?query=to:<dirección>&limit=N. Devuelve {messages: [{ID, Subject, ...}]}
  id=$(curl -fsS -G "${mailpit_url}/api/v1/search" \
    --data-urlencode "query=to:${email} subject:\"Verify your OpsWatch email address\"" \
    --data-urlencode 'limit=1' | jq -r '.messages[0].ID // empty' || true)
  if [[ -n $id ]]; then
    # GET /api/v1/message/{ID}: el cuerpo en texto plano, ya decodificado, está en .Text
    token=$(curl -fsS "${mailpit_url}/api/v1/message/${id}" | jq -r '.Text // ""' \
      | grep -oE 'ovt_[A-Za-z0-9_-]+' | head -n 1 || true)
  fi
  if [[ -z $token ]]; then
    sleep 2
  fi
done
if [[ -z $token ]]; then
  log "no llegó el email de verificación a ${email} en ${wait_seconds} s (¿Mailpit levantado con --profile mail?)"
  exit 1
fi

log "verificando el email"
post_json /api/v1/auth/verify-email "$(jq -cn --arg t "$token" '{token: $t}')" > /dev/null

log "iniciando sesión"
login=$(post_json /api/v1/auth/login "$(jq -cn --arg e "$email" --arg p "$password" '{email: $e, password: $p}')")
access_token=$(jq -r '.accessToken // empty' <<< "$login")
if [[ -z $access_token ]]; then
  log "la respuesta de login no trae accessToken"
  exit 1
fi
printf '%s\n' "$access_token"
