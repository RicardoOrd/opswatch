#!/usr/bin/env bash
# Comando forzado de la clave SSH de CI (OW-059): lo único que esa clave puede ejecutar.
#
#   gate.sh <staging|prod>
#
# authorized_keys lleva una clave por entorno, con `restrict,command="sudo -n /opt/opswatch/bin/gate.sh staging"` (deploy/ssh/):
# sin shell, sin pty, sin reenvíos de puertos, de agente ni de X11. sudo lo ejecuta como root (deploy/ssh/sudoers solo permite
# esas dos líneas) y le pasa lo que pidió el cliente en SSH_ORIGINAL_COMMAND, que es lo único que mira. Acepta, completa y
# sin nada más antes ni después:
#
#   deploy <X.Y.Z[-SNAPSHOT]> <sha256:64 hex> <64 hex>    desplegar esa versión, por ese digest, con ese hash de deploy/
#   rollback                                              volver a la versión anterior
#   status                                                una línea con el estado del entorno
#
# Cada espacio es uno solo y no se admiten tabuladores, saltos de línea, comillas ni nada del shell: se compara la petición
# entera con una expresión regular, sin `eval` ni partirla con el shell. Lo demás, también una petición vacía (una sesión sin
# comando, `scp`, `sftp`, una shell), sale con 10 y no ejecuta nada. Lo aceptado se pasa a deploy.sh como argumentos ya
# separados y con el entorno de este script (el de la clave), con el entorno de procesos vacío: nada de lo que mande el cliente
# (SendEnv, LD_*) llega a deploy.sh. deploy.sh vuelve a validar todo; no se fía de este script.
#
# Las salidas son las de deploy.sh (docs/devops/ci-cd.md): 10 es de este script o de deploy.sh. Cada petición, también la
# rechazada, queda en el journal (logger -t opswatch-deploy).
set -euo pipefail

trap '' HUP PIPE
umask 077
export LC_ALL=C

readonly VERSION_RE='(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(-SNAPSHOT)?'
readonly DEPLOY_RE="^deploy (${VERSION_RE}) (sha256:[0-9a-f]{64}) ([0-9a-f]{64})\$"

say() {
  { printf '%s\n' "$*"; } 2> /dev/null || true
}

journal() {
  logger -t opswatch-deploy -- "$*" > /dev/null 2>&1 || true
}

if [[ $# -ne 1 || ($1 != staging && $1 != prod) ]]; then
  say "Petición no válida: falta el entorno (staging o prod)"
  exit 10
fi
environment=$1
request=${SSH_ORIGINAL_COMMAND-}
unset SSH_ORIGINAL_COMMAND

# La petición, para el journal: corta y sin nada que no se imprima
printable=$(printf '%.100s' "${request}" | tr -c ' -~' '?')

reject() {
  journal "puerta=${environment} rechazada (${#request} caracteres): ${printable}"
  say "Petición no válida: solo se admite deploy <versión> <digest> <hash>, rollback o status"
  exit 10
}

# Un salto de línea, aunque la expresión lo rechace de todos modos
[[ ${request} != *$'\n'* && ${request} != *$'\r'* ]] || reject

args=()
if [[ ${request} == rollback || ${request} == status ]]; then
  args=("${request}")
elif [[ ${request} =~ ${DEPLOY_RE} ]]; then
  # BASH_REMATCH: 1 es la versión completa (2 a 5, sus partes), 6 el digest y 7 el hash
  args=(deploy "${BASH_REMATCH[1]}" "${BASH_REMATCH[6]}" "${BASH_REMATCH[7]}")
else
  reject
fi
journal "puerta=${environment} aceptada: ${printable}"

# Junto a este script (en el servidor, /opt/opswatch/bin). El PATH lleva primero las herramientas de OpsWatch (age y rclone, en
# /opt/opswatch/tools: install-tools.sh no escribe en /usr/local/bin, que es de otros), como el resto de los scripts
bin_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
deploy_sh=${bin_dir}/deploy.sh
tools_dir=$(dirname "${bin_dir}")/tools
exec env -i HOME=/root PATH="${tools_dir}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" LC_ALL=C \
  "${deploy_sh}" "${environment}" "${args[@]}"
