#!/usr/bin/env bash
# Genera en el servidor los secretos de un entorno. Nunca sobrescribe: si un fichero existe, lo conserva.
#
#   gen-secrets.sh <staging|prod>
#
# Deja en /etc/opswatch/<entorno>/secrets/, 0400 del UID 10001 (el de la aplicación en la imagen), un fichero por
# propiedad (configtree lee /run/secrets con el nombre del fichero):
#
#   spring.datasource.password            contraseña de PostgreSQL
#   opswatch.security.jwt.private-key     RSA de 3072 bits, PEM PKCS#8
#   opswatch.security.encryption.keys.0   AES-256 en Base64 (32 bytes)
#   opswatch.security.fingerprint.key     32 bytes en Base64
#
# La contraseña del SMTP (spring.mail.password, la API key de Resend) no se genera: la pone una persona. Si falta, el
# script lo dice con la ruta.
#
# PostgreSQL arranca como root y baja al UID 70, así que no lee un fichero 0400 del UID 10001. Tiene el suyo,
# postgres.password: mismo valor, 0400 de root. Cada usuario lee solo el suyo y ninguno ve el del otro. Staging crea
# además la clave que abre ese entorno en el Caddy del servidor (/etc/opswatch/caddy/staging-key): 0440 de root y del grupo `caddy`, que
# es el que lee Caddy (caddy-site.sh no instala el sitio sin una clave que ese usuario pueda leer). Su directorio es 0710 de root y del
# grupo caddy, y /etc/opswatch 0711: Caddy atraviesa los directorios hasta la clave sin poder listar nada más.
#
# Variables, para las pruebas: OPSWATCH_ETC (por defecto /etc/opswatch) y OPSWATCH_CADDY_GROUP (caddy).
set -euo pipefail

readonly APP_UID=10001

usage() {
  echo "Uso: $0 <staging|prod>" >&2
  exit 2
}

[[ $# -eq 1 ]] || usage
environment=$1
[[ ${environment} == staging || ${environment} == prod ]] || usage

if [[ $(id -u) -ne 0 ]]; then
  echo "Error: hace falta root (los ficheros son del UID ${APP_UID})" >&2
  exit 1
fi
for tool in openssl flock; do
  command -v "${tool}" > /dev/null || {
    echo "Error: hace falta ${tool}" >&2
    exit 1
  }
done

etc=${OPSWATCH_ETC:-/etc/opswatch}
caddy_group=${OPSWATCH_CADDY_GROUP:-caddy}
env_dir=${etc}/${environment}
secrets=${env_dir}/secrets

umask 077
# 0711: quien no es root atraviesa el directorio hasta lo que sabe que hay (la clave de Caddy) sin poder listarlo
install -d -m 0711 -o 0 -g 0 "${etc}"
install -d -m 0750 -o 0 -g 0 "${env_dir}"
install -d -m 0700 -o 0 -g 0 "${secrets}"

# Dos ejecuciones a la vez no se pisan: la segunda espera y ve los ficheros de la primera
exec 9> "${env_dir}/.gen-secrets.lock"
flock 9

# Escribe el valor que llega por la entrada estándar en <ruta> si no existe. Primero a un temporal del mismo
# directorio, con su dueño y modo ya puestos: nunca hay un fichero a medias con permisos de más
write_new() {
  local path=$1 owner=$2 group=${3:-$2} mode=${4:-0400} tmp
  tmp=$(mktemp "${path}.XXXXXX")
  cat > "${tmp}"
  chown "${owner}:${group}" "${tmp}"
  chmod "${mode}" "${tmp}"
  mv -n "${tmp}" "${path}"
  rm -f "${tmp}"
}

# Deja el dueño y el modo de un fichero que ya existe, sin tocar su contenido
fix_perms() {
  chown "$2:$2" "$1"
  chmod 0400 "$1"
}

secret() {
  local name=$1
  local path=${secrets}/${name}
  if [[ -s ${path} ]]; then
    fix_perms "${path}" "${APP_UID}"
    echo "Se conserva ${path}"
    return
  fi
  rm -f "${path}"
  case ${name} in
    opswatch.security.jwt.private-key)
      openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 2> /dev/null | write_new "${path}" "${APP_UID}"
      ;;
    *)
      # Base64 sin salto de línea final: el valor es exactamente lo que lee la aplicación
      openssl rand -base64 32 | tr -d '\n' | write_new "${path}" "${APP_UID}"
      ;;
  esac
  echo "Creada ${path}"
}

secret opswatch.security.jwt.private-key
secret opswatch.security.encryption.keys.0
secret opswatch.security.fingerprint.key

# La contraseña de PostgreSQL vive en dos ficheros con el mismo valor. Si falta uno, se copia del otro; si no hay
# ninguno, se genera. Si los dos existen y difieren, algo los tocó a mano: la base y la aplicación no se entenderían
app_password=${secrets}/spring.datasource.password
pg_password=${secrets}/postgres.password
if [[ -s ${app_password} && -s ${pg_password} ]]; then
  if ! cmp -s "${app_password}" "${pg_password}"; then
    echo "Error: ${app_password} y ${pg_password} tienen valores distintos" >&2
    exit 1
  fi
  echo "Se conservan ${app_password} y ${pg_password}"
elif [[ -s ${app_password} ]]; then
  write_new "${pg_password}" 0 < "${app_password}"
  echo "Creada ${pg_password}, copia de ${app_password}"
elif [[ -s ${pg_password} ]]; then
  write_new "${app_password}" "${APP_UID}" < "${pg_password}"
  echo "Creada ${app_password}, copia de ${pg_password}"
else
  rm -f "${app_password}" "${pg_password}"
  # Hexadecimal: sin caracteres que escapar en una URL ni en un fichero de entorno
  password=$(openssl rand -hex 24)
  printf '%s' "${password}" | write_new "${app_password}" "${APP_UID}"
  printf '%s' "${password}" | write_new "${pg_password}" 0
  unset password
  echo "Creadas ${app_password} y ${pg_password}"
fi
fix_perms "${app_password}" "${APP_UID}"
fix_perms "${pg_password}" 0

# Solo la pone una persona: si ya está, se le dejan el dueño y el modo y nada más
mail_password=${secrets}/spring.mail.password
if [[ -s ${mail_password} ]]; then
  fix_perms "${mail_password}" "${APP_UID}"
  echo "Se conserva ${mail_password}"
else
  echo >&2
  echo "PENDIENTE: falta ${mail_password}" >&2
  echo "  Es la API key de Resend, sin salto de línea al final. Se crea a mano; después, otra vez este script" >&2
  echo "  le deja el dueño (UID ${APP_UID}) y el modo 0400. La aplicación no arranca sin ella." >&2
fi

if [[ ${environment} == staging ]]; then
  getent group "${caddy_group}" > /dev/null || {
    echo "Error: no existe el grupo ${caddy_group}, con el que lee Caddy la clave de staging (lo crea el paquete de Caddy)" >&2
    exit 1
  }
  install -d -m 0710 -o 0 -g "${caddy_group}" "${etc}/caddy"
  staging_key=${etc}/caddy/staging-key
  if [[ -s ${staging_key} ]]; then
    chown "0:${caddy_group}" "${staging_key}"
    chmod 0440 "${staging_key}"
    echo "Se conserva ${staging_key}"
  else
    rm -f "${staging_key}"
    # Hexadecimal: va en un parámetro de URL y en una cookie sin escapar
    openssl rand -hex 32 | tr -d '\n' | write_new "${staging_key}" 0 "${caddy_group}" 0440
    echo "Creada ${staging_key}"
  fi
fi
