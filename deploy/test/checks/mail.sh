#!/usr/bin/env bash
# El SMTP con STARTTLS obligatorio y autenticación (como el de Resend) recibe los emails de cada entorno: un registro
# manda el email de verificación y llega a un servidor que solo acepta un cliente que negocie TLS e inicie sesión.
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0
# shellcheck disable=SC2015
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

STAGING_KEY=$(< "${ETC}/caddy/staging-key")

for environment in prod staging; do
  check_begin "${environment}: email de verificación por SMTP con STARTTLS y autenticación"
  host=$(host_of "${environment}")
  email="deploy-check-${environment}-$(openssl rand -hex 4)@example.test"
  extra=()
  [[ ${environment} == staging ]] && extra=(-H "X-Staging-Key: ${STAGING_KEY}")
  code=$(curl_env "${environment}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' "${extra[@]}" \
    -d "{\"email\":\"${email}\",\"displayName\":\"Deploy check\",\"password\":\"$(openssl rand -hex 12)\"}" \
    "https://${host}/api/v1/auth/register")
  [[ ${code} == 2?? ]] && ok "registro aceptado (${code})" || bad "el registro dio ${code}"

  # shellcheck disable=SC2329  # Lo llama wait_for
  received() {
    curl -fsS "${MAILPIT_API}/messages" | jq -e --arg to "${email}" '[.messages[] | select(any(.To[]; .Address == $to))] | length > 0'
  }
  if wait_for 40 received; then
    subject=$(curl -fsS "${MAILPIT_API}/messages" | jq -r --arg to "${email}" '[.messages[] | select(any(.To[]; .Address == $to))][0].Subject')
    ok "Mailpit recibió el email: ${subject}"
  else
    bad "Mailpit no recibió ningún email para ${email}"
  fi
done

finish
