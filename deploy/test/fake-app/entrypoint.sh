#!/bin/sh
# Arranque de la aplicación falsa (deploy/test/fake-app/Dockerfile)
if [ "${FAKE_MODE}" = crash ]; then
  echo "FAKE-APP-LOG: fallo de arranque simulado de la versión ${FAKE_VERSION}"
  exit 1
fi
[ "${FAKE_MODE}" = unready ] && export FAKE_READY_CODE=503
echo "FAKE-APP-LOG: arrancando la versión ${FAKE_VERSION}"
sleep "${FAKE_DELAY:-0}"
exec caddy run --config /etc/fake-app/Caddyfile --adapter caddyfile
