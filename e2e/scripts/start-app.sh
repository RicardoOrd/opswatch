#!/usr/bin/env bash
# Arranca la aplicacion para las pruebas E2E (docs/testing/testing-strategy.md): el jar con el perfil local, en un
# puerto propio y con lo que el navegador necesita:
#   - los origenes desde los que se prueba, en opswatch.security.cors.allowed-origins: refresh y logout solo aceptan el
#     del emisor del JWT y esa lista (TrustedOrigins). Son el http directo (el emisor), el https del proxy de WebKit
#     y el de ng serve (http://localhost:4200);
#   - opswatch.web.base-url, para que los emails de cuenta lleven enlace;
#   - los limites de frecuencia sin freno: todos los tests salen de 127.0.0.1 (como compose.zap.yml). Incluye los de las
#     paginas publicas de destinatarios (confirmar y darse de baja, por IP), los presupuestos de peticiones de
#     confirmacion (por organizacion y por usuario) y el de las pruebas de un canal (OW-054);
#   - 127.0.0.0/8 en opswatch.egress.allowed-private-cidrs: el motor vigila el destino de prueba de los monitores
#     (scripts/target-server.mjs, en 127.0.0.1), y la politica SSRF rechaza el loopback salvo que se abra. Es lo que
#     hizo la verificacion de la v0.5.0. Solo para pruebas: DeploymentGuardrails lo prohibe en `production`.
# Solo para una base desechable. Se ejecuta desde cualquier directorio; necesita .env y secrets/ en la raiz del repo
# (scripts/dev-keys.sh), PostgreSQL y Mailpit de docker-compose.yml, y target/opswatch.jar (./mvnw -DskipTests package).
#
#   E2E_APP_PORT     puerto de la aplicacion (8080)
#   E2E_MGMT_PORT    puerto de gestion (8081)
#   E2E_HTTPS_PORT   puerto del proxy HTTPS de prueba (8443)
#   E2E_NG_ORIGIN    origen de ng serve (http://localhost:4200)
#   E2E_EGRESS_CIDRS bloques privados que el motor puede vigilar (127.0.0.0/8)
#   JAVA             ejecutable de java (java)
set -euo pipefail

cd "$(dirname "$0")/../.."

port="${E2E_APP_PORT:-8080}"
management="${E2E_MGMT_PORT:-8081}"
https_port="${E2E_HTTPS_PORT:-8443}"
ng_origin="${E2E_NG_ORIGIN:-http://localhost:4200}"
egress_cidrs="${E2E_EGRESS_CIDRS:-127.0.0.0/8}"

export OPSWATCH_SECURITY_JWT_ISSUER="http://localhost:${port}"
export OPSWATCH_SECURITY_CORS_ALLOWEDORIGINS_0="${ng_origin}"
export OPSWATCH_SECURITY_CORS_ALLOWEDORIGINS_1="https://localhost:${https_port}"
export OPSWATCH_WEB_BASEURL="http://localhost:${port}"
export OPSWATCH_API_BASEURL="http://localhost:${port}"
export OPSWATCH_EGRESS_ALLOWEDPRIVATECIDRS="${egress_cidrs}"

# Con los de serie, un recorrido de pruebas recibe 429 enseguida
for limit in LOGINPERIP LOGINPEREMAIL REFRESHPERIP VERIFYEMAILPERIP PASSWORDRESETCONFIRMPERIP APIPERUSER; do
  export "OPSWATCH_SECURITY_RATELIMIT_${limit}=100000/1m"
done
for limit in REGISTERPERIP RESENDVERIFICATIONPERIP RESENDVERIFICATIONPEREMAIL PASSWORDRESETPERIP PASSWORDRESETPEREMAIL; do
  export "OPSWATCH_SECURITY_RATELIMIT_${limit}=100000/1h"
done

# Confirmar, darse de baja y volver a suscribirse: las paginas publicas de destinatarios (10 por minuto por IP)
for limit in CONFIRMPERIP UNSUBSCRIBEPERIP ONECLICKPERIP; do
  export "OPSWATCH_NOTIFICATION_RECIPIENTS_${limit}=100000/1m"
done
# Peticiones de confirmacion: crear un canal de email, cambiar sus destinatarios y reenviar (20 por hora)
for limit in RATELIMITPERORGANIZATION RATELIMITPERUSER; do
  export "OPSWATCH_NOTIFICATION_RECIPIENTS_${limit}=100000/1h"
done
# `Send test` de un canal (5 por minuto por canal)
export OPSWATCH_NOTIFICATION_TEST_RATELIMIT="100000/1m"

exec "${JAVA:-java}" -jar target/opswatch.jar \
  --spring.profiles.active=local \
  --server.port="${port}" \
  --management.server.port="${management}"
