#!/usr/bin/env bash
# Cliente SSH del despliegue (OW-059): lo usan release.yml y deploy/test/checks/gate.sh.
#
#   deploy-ssh.sh deploy <versión> <sha256:digest> <hash de deploy/>
#   deploy-ssh.sh rollback
#   deploy-ssh.sh status
#
# Manda esos argumentos, tal cual y unidos con espacios, como el comando de la sesión: la puerta es gate.sh, en el servidor, que
# acepta solo esas tres peticiones (deploy/bin/gate.sh). Este script no las valida, para que las pruebas puedan mandar
# peticiones malas por el mismo camino.
#
# Variables (obligatorias): DEPLOY_HOST, DEPLOY_SSH_KEY (la clave privada del environment, el texto entero) y
# DEPLOY_KNOWN_HOSTS (la línea o líneas de known_hosts del servidor). Opcionales: DEPLOY_PORT (22) y DEPLOY_USER
# (opswatch-deploy). La clave pasa por un fichero temporal 0600 que se borra siempre. La huella del servidor se verifica
# (StrictHostKeyChecking=yes) y no se lee ninguna configuración ni agente de quien lo ejecuta.
#
# Sale con el código de salida del servidor (deploy.sh, docs/devops/ci-cd.md) y lo explica en un ::error:: de Actions; 255 es
# que no se pudo ni conectar. La salida de ssh (los mensajes de deploy.sh) va a la salida estándar.
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Uso: $0 <deploy <versión> <digest> <hash> | rollback | status>" >&2
  exit 2
fi

missing=()
for name in DEPLOY_HOST DEPLOY_SSH_KEY DEPLOY_KNOWN_HOSTS; do
  [[ -n ${!name:-} ]] || missing+=("${name}")
done
if ((${#missing[@]} > 0)); then
  echo "::error::Falta ${missing[*]} (secretos y variables del environment)"
  exit 2
fi
port=${DEPLOY_PORT:-22}
user=${DEPLOY_USER:-opswatch-deploy}
[[ ${port} =~ ^[0-9]{1,5}$ ]] || {
  echo "::error::DEPLOY_PORT no es un puerto"
  exit 2
}
[[ ${user} =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || {
  echo "::error::DEPLOY_USER no es un nombre de usuario"
  exit 2
}
[[ ${DEPLOY_HOST} =~ ^[A-Za-z0-9._:-]+$ ]] || {
  echo "::error::DEPLOY_HOST no es un nombre ni una dirección"
  exit 2
}

umask 077
tmp=$(mktemp -d)
# shellcheck disable=SC2317,SC2329  # Lo llama el trap de EXIT
cleanup() {
  rm -rf -- "${tmp}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

printf '%s\n' "${DEPLOY_SSH_KEY}" > "${tmp}/key"
printf '%s\n' "${DEPLOY_KNOWN_HOSTS}" > "${tmp}/known_hosts"

rc=0
ssh -F /dev/null \
  -i "${tmp}/key" -o IdentitiesOnly=yes -o IdentityAgent=none \
  -o UserKnownHostsFile="${tmp}/known_hosts" -o GlobalKnownHostsFile=/dev/null -o StrictHostKeyChecking=yes \
  -o BatchMode=yes -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no \
  -o ForwardAgent=no -o ForwardX11=no -o ClearAllForwardings=yes -o RequestTTY=no \
  -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=8 \
  -p "${port}" -- "${user}@${DEPLOY_HOST}" "$*" || rc=$?

case ${rc} in
  0) ;;
  10) echo "::error::El servidor rechazó la petición por no válida (gate.sh o deploy.sh)" ;;
  11) echo "::error::El deploy/ instalado en el servidor no es el de este commit: una persona debe ejecutar install.sh con el deploy/ del tag. No cambió nada" ;;
  12) echo "::error::Falló la copia previa de la base de datos: no se desplegó nada" ;;
  13) echo "::error::Falló una comprobación previa en el servidor (firewall, imagen, candado o rollback sin versión anterior): no cambió nada. El detalle está en /var/log/opswatch del servidor" ;;
  20) echo "::error::La versión nueva no quedó lista y el servidor volvió a la anterior. El detalle está en /var/log/opswatch del servidor" ;;
  21) echo "::error::La versión nueva no quedó lista y la anterior tampoco volvió: el entorno puede estar caído. Hace falta una persona" ;;
  255) echo "::error::No se pudo conectar con el servidor por SSH (red, puerto, clave o huella del servidor)" ;;
  *) echo "::error::El despliegue terminó con un código inesperado (${rc})" ;;
esac
exit "${rc}"
