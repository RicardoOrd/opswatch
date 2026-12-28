#!/usr/bin/env bash
# Los secretos de cada entorno: ficheros 0400 del UID 10001, con el formato que acepta la aplicación, que la aplicación
# lee desde /run/secrets, y que no aparecen ni en `docker inspect` ni en el entorno de ningún proceso (OW-056, T-08).
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0
# shellcheck disable=SC2015
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

APP_UID=10001
secrets_of() { echo "${ETC}/$1/secrets"; }

# Los ficheros que lee la aplicación, uno por propiedad
APP_SECRETS=(
  spring.datasource.password
  opswatch.security.jwt.private-key
  opswatch.security.encryption.keys.0
  opswatch.security.fingerprint.key
  spring.mail.password
)

for environment in prod staging; do
  dir=$(secrets_of "${environment}")
  check_begin "${environment}: ficheros de secretos"

  # El directorio no lo lee nadie más que root
  [[ $(stat -c '%a %u' "${dir}") == "700 0" ]] && ok "${dir} es 0700 de root" || bad "${dir} no es 0700 de root: $(stat -c '%a %u' "${dir}")"

  for name in "${APP_SECRETS[@]}"; do
    path=${dir}/${name}
    if [[ ! -s ${path} ]]; then
      bad "falta ${path}"
      continue
    fi
    [[ $(stat -c '%a %u' "${path}") == "400 ${APP_UID}" ]] && ok "${name}: 0400 del UID ${APP_UID}" \
      || bad "${name}: $(stat -c '%a %u' "${path}"), debería ser 400 ${APP_UID}"
  done
  # PostgreSQL arranca como root: su copia de la contraseña es de root, no del UID de la aplicación
  [[ $(stat -c '%a %u' "${dir}/postgres.password") == "400 0" ]] && ok "postgres.password: 0400 de root" \
    || bad "postgres.password: $(stat -c '%a %u' "${dir}/postgres.password"), debería ser 400 0"
  cmp -s "${dir}/postgres.password" "${dir}/spring.datasource.password" \
    && ok "PostgreSQL y la aplicación comparten contraseña" || bad "las contraseñas de PostgreSQL y de la aplicación difieren"

  # Formato
  head -n 1 "${dir}/opswatch.security.jwt.private-key" | grep -q '^-----BEGIN PRIVATE KEY-----$' \
    && ok "JWT: PEM PKCS#8" || bad "JWT: no es PEM PKCS#8"
  bits=$(openssl pkey -in "${dir}/opswatch.security.jwt.private-key" -text -noout 2> /dev/null | sed -n 's/.*Private-Key: (\([0-9]*\) bit.*/\1/p')
  [[ ${bits} == 3072 ]] && ok "JWT: RSA de 3072 bits" || bad "JWT: ${bits:-ilegible} bits, deberían ser 3072"
  for name in opswatch.security.encryption.keys.0 opswatch.security.fingerprint.key; do
    length=$(base64 -d < "${dir}/${name}" 2> /dev/null | wc -c)
    [[ ${length} -eq 32 ]] && ok "${name}: 32 bytes en Base64" || bad "${name}: ${length} bytes, deberían ser 32"
    [[ $(tail -c 1 "${dir}/${name}" | wc -l) -eq 0 ]] && ok "${name}: sin salto de línea final" || bad "${name}: termina en salto de línea"
  done
done

check_begin "Cada entorno tiene sus propias claves"
for name in opswatch.security.jwt.private-key opswatch.security.encryption.keys.0 opswatch.security.fingerprint.key spring.datasource.password; do
  cmp -s "$(secrets_of prod)/${name}" "$(secrets_of staging)/${name}" \
    && bad "${name} es igual en prod y en staging" || ok "${name} difiere entre prod y staging"
done
staging_key=${ETC}/caddy/staging-key
# La clave de staging la lee el Caddy del servidor, que corre como `caddy`: 0440 de root y del grupo caddy
[[ $(stat -c '%a %U:%G' "${staging_key}") == "440 root:caddy" ]] && ok "staging-key: 0440 de root y del grupo caddy" || bad "staging-key: $(stat -c '%a %U:%G' "${staging_key}")"
[[ -s ${staging_key} ]] && ok "staging-key no está vacía" || bad "staging-key está vacía: sin la guarda de la plantilla, Caddy aceptaría una clave vacía"
[[ $(stat -c '%a %U:%G' "${ETC}/caddy") == "710 root:caddy" ]] && ok "/etc/opswatch/caddy: 0710 de root y del grupo caddy (se atraviesa, no se lista)" || bad "/etc/opswatch/caddy: $(stat -c '%a %U:%G' "${ETC}/caddy")"
[[ $(stat -c '%a' "${ETC}") == 711 ]] && ok "/etc/opswatch: 0711 (se atraviesa, no se lista)" || bad "/etc/opswatch: $(stat -c '%a' "${ETC}"), debería ser 711"

check_begin "El usuario caddy lee la clave de staging y no ve nada más"
can() { runuser -u caddy -- "$@" > /dev/null 2>&1; }
can cat "${staging_key}" && ok "caddy lee staging-key" || bad "caddy no puede leer staging-key: Caddy no abriría staging"
can ls "${ETC}" && bad "caddy lista /etc/opswatch" || ok "caddy no lista /etc/opswatch"
can ls "${ETC}/caddy" && bad "caddy lista /etc/opswatch/caddy" || ok "caddy no lista /etc/opswatch/caddy"
can ls "${ETC}/prod" && bad "caddy lista /etc/opswatch/prod" || ok "caddy no entra en /etc/opswatch/prod"
for environment in prod staging; do
  for name in "${APP_SECRETS[@]}" postgres.password; do
    can cat "${ETC}/${environment}/secrets/${name}" && bad "caddy lee ${environment}/${name}" || ok "caddy no lee ${environment}/secrets/${name}"
  done
done
# En rojo: la misma clave con los permisos de antes (0400 de root) no la lee caddy, y la comprobación de arriba lo vería
mkdir -p "${STATE}/secrets-check"
install -m 0400 -o 0 -g 0 "${staging_key}" "${STATE}/secrets-check/key-0400"
chmod 0755 "${STATE}/secrets-check"
can cat "${STATE}/secrets-check/key-0400" && bad "una clave 0400 de root la lee caddy: la prueba de arriba no discrimina" || ok "una clave 0400 de root no la lee caddy: la prueba de arriba discrimina"
rm -rf "${STATE}/secrets-check"

check_begin "gen-secrets.sh no sobrescribe"
snapshot() { find "${ETC}" -type f ! -name '.gen-secrets.lock' -print0 | sort -z | xargs -0 sha256sum; }
before=$(snapshot)
for environment in prod staging; do
  OPSWATCH_ETC="${ETC}" bash "${PREFIX}/bin/gen-secrets.sh" "${environment}" > /dev/null 2>&1
done
[[ $(snapshot) == "${before}" ]] && ok "otra ejecución no cambia ningún fichero" || bad "gen-secrets.sh cambió un secreto que ya existía"

for environment in prod staging; do
  dir=$(secrets_of "${environment}")
  app=$(container_of "${environment}" app)
  db=$(container_of "${environment}" postgres)
  check_begin "${environment}: la aplicación lee los secretos de /run/secrets"
  for name in "${APP_SECRETS[@]}"; do
    docker exec "${app}" sh -c "test -s /run/secrets/${name} && wc -c < /run/secrets/${name}" > /dev/null 2>&1 \
      && ok "${name} legible por el proceso (UID $(docker exec "${app}" id -u))" || bad "${name}: el proceso de la aplicación no lo lee"
  done
  # El usuario con el que corre el proceso es el dueño de los ficheros
  [[ $(docker exec "${app}" id -u) == "${APP_UID}" ]] && ok "la aplicación corre con el UID ${APP_UID}" || bad "la aplicación no corre con el UID ${APP_UID}"
  # Y PostgreSQL no puede leer los de la aplicación: ni los monta
  docker exec "${db}" sh -c 'ls /run/secrets' | grep -qx 'postgres.password' && ok "PostgreSQL monta su contraseña" || bad "PostgreSQL no monta postgres.password"
  [[ $(docker exec "${db}" ls /run/secrets | wc -l) -eq 1 ]] && ok "PostgreSQL no ve ningún otro secreto" || bad "PostgreSQL ve más de un secreto"

  check_begin "${environment}: ningún secreto en docker inspect ni en el entorno"
  inspect=$(docker inspect "${app}" "${db}")
  environ_app=$(docker exec "${app}" sh -c 'cat /proc/1/environ | tr "\0" "\n"')
  environ_db=$(docker exec "${db}" sh -c 'for p in /proc/[0-9]*; do cat "$p/environ" 2>/dev/null | tr "\0" "\n"; done')
  for name in "${APP_SECRETS[@]}" postgres.password; do
    # Los valores multilínea (la clave PEM) se buscan por una línea de cuerpo; el resto, enteros
    if [[ ${name} == opswatch.security.jwt.private-key ]]; then
      needle=$(sed -n '2p' "${dir}/${name}")
    else
      needle=$(< "${dir}/${name}")
    fi
    [[ ${#needle} -ge 8 ]] || {
      bad "${name}: valor demasiado corto para buscarlo"
      continue
    }
    grep -qF -- "${needle}" <<< "${inspect}" && bad "${name} aparece en docker inspect" || ok "${name} no aparece en docker inspect"
    grep -qF -- "${needle}" <<< "${environ_app}" && bad "${name} aparece en el entorno de la aplicación" || ok "${name} no está en el entorno de la aplicación"
    grep -qF -- "${needle}" <<< "${environ_db}" && bad "${name} aparece en el entorno de PostgreSQL" || ok "${name} no está en el entorno de PostgreSQL"
  done
done

finish
