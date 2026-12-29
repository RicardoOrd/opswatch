#!/usr/bin/env bash
# Instala, comprueba o quita los dos sitios de OpsWatch en el Caddy del servidor (OW-063). Como root.
#
#   caddy-site.sh install    valida y, solo si todo está bien, instala /etc/caddy/opswatch.caddy y la línea `import` y recarga
#   caddy-site.sh check      valida sin escribir nada en /etc/caddy (sale con 0 si `install` podría hacerlo)
#   caddy-site.sh remove     quita el fichero y la línea `import`, y recarga
#
# El Caddy es del servidor y sirve a más sitios: un fichero no válido en /etc/caddy no lo tumba en el momento, pero dejaría a
# todos sin volver tras el siguiente reinicio. Por eso nada se escribe antes de probar la configuración ENTERA con el sitio
# nuevo en una copia de /etc/caddy (`caddy validate`, que resuelve los `import` del Caddyfile del servidor). Si la
# configuración ya no valida sin OpsWatch, se niega y lo dice: el fallo no es nuestro. Tampoco instala si otro sitio del
# servidor ya sirve alguno de los dos dominios: Caddy compara las claves del Caddyfile como texto, y `https://dominio` y
# `dominio` son claves distintas que validan juntas y se pisan al servir. Lo comprueba con `caddy adapt` (como el usuario de
# Caddy) sobre la copia sin OpsWatch y `jq`, sin imprimir la configuración; un comodín (`*.dominio`) o un sitio sin host no
# es un choque. Después guarda la copia de lo anterior en /var/backups/opswatch/caddy/<fecha>/ (las diez últimas), escribe
# cada fichero con un `mv` y recarga con `systemctl reload caddy`; si la recarga falla, deja los ficheros como estaban y
# recarga otra vez. Cada fichero se escribe en uno temporal, se comprueba con `cmp` que es idéntico al origen y solo entonces
# se mueve: un disco lleno no deja un Caddyfile truncado.
#
# Lo que nunca hace: reiniciar o parar Caddy (solo recarga, y solo si está en marcha), tocar otra cosa de /etc/caddy que
# opswatch.caddy y una línea `import opswatch.caddy` al final del Caddyfile, ni escribir fuera de esos dos ficheros y de la copia
# (salvo lo que `caddy validate` abre como el usuario de Caddy: los ficheros de registro de los demás sitios, que serían suyos igual).
# Un Caddyfile que es un enlace simbólico se rechaza: el `mv` lo sustituiría por un fichero.
#
# La plantilla es deploy/caddy/opswatch.caddy (en el servidor, /opt/opswatch/caddy/). Sus tres marcadores salen de:
#   dominios       DEPLOY_DOMAIN de /opt/opswatch/{prod,staging}/opswatch.env (con OPSWATCH_PROD_DOMAIN y
#                  OPSWATCH_STAGING_DOMAIN, las pruebas los cambian)
#   clave staging  /etc/opswatch/caddy/staging-key. Sin una clave válida no se instala: el sitio de staging quedaría cerrado a
#                  todo el mundo (el sitio ya responde 403 si falta, pero instalarlo así sería un error de alta). Tiene que ser
#                  legible por el usuario del servicio de Caddy y no estar vacía
#
# No lee el entorno de la unidad de Caddy: un Caddyfile que dependa de variables que solo existen en su unidad no valida aquí, y el
# script se niega a tocar nada (el mensaje lo dice).
#
# Sale con 0, con 1 si no cambió nada (requisito, validación o escritura que falló antes de recargar) o con 2 si la recarga
# falló y se volvió a lo anterior. Variables, para las pruebas: OPSWATCH_PREFIX, OPSWATCH_ETC, OPSWATCH_BACKUPS,
# OPSWATCH_CADDY_DIR (/etc/caddy), OPSWATCH_CADDYFILE (<dir>/Caddyfile), OPSWATCH_CADDY_USER, OPSWATCH_RUN (/run), los dos
# dominios y OPSWATCH_SYSTEMCTL (systemctl: el que recarga y pregunta si Caddy corre; con el PATH fijo de más abajo, un
# `systemctl` simulado de una prueba no se usaría nunca).
set -euo pipefail

umask 022
export LC_ALL=C

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
prefix=${OPSWATCH_PREFIX:-$(dirname "${script_dir}")}
etc=${OPSWATCH_ETC:-/etc/opswatch}
backups=${OPSWATCH_BACKUPS:-/var/backups/opswatch}
caddy_dir=${OPSWATCH_CADDY_DIR:-/etc/caddy}
caddyfile=${OPSWATCH_CADDYFILE:-${caddy_dir}/Caddyfile}
run_dir=${OPSWATCH_RUN:-/run}
template=${prefix}/caddy/opswatch.caddy
site_name=opswatch.caddy
import_line="import ${site_name}"
marker_line="# OpsWatch: deploy/bin/caddy-site.sh"
key_file=${etc}/caddy/staging-key
keep_backups=10
systemctl_bin=${OPSWATCH_SYSTEMCTL:-systemctl}
domains=()

# Para que `caddy` de PATH no sea otro: el del sistema, antes que nada de /opt
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin${PATH:+:${PATH}}"

say() {
  printf '%s\n' "$*"
}

# Termina antes de cambiar nada
fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

usage() {
  echo "Uso: $0 <install|check|remove>" >&2
  exit 2
}

[[ $# -eq 1 ]] || usage
action=$1
case ${action} in
  install | check | remove) ;;
  *) usage ;;
esac

missing=()
[[ $(id -u) -eq 0 ]] || missing+=("ejecutarlo como root")
for tool in caddy flock cmp install sed grep awk mktemp runuser jq; do
  command -v "${tool}" > /dev/null || missing+=("el comando ${tool}")
done
command -v "${systemctl_bin}" > /dev/null || missing+=("el comando ${systemctl_bin}")
if ((${#missing[@]} > 0)); then
  echo "Error: falta" >&2
  printf '  - %s\n' "${missing[@]}" >&2
  exit 1
fi

[[ -f ${caddyfile} ]] || fail "no existe ${caddyfile}: el servidor tiene que tener ya su Caddyfile"
# Un `mv` sobre un enlace lo sustituiría por un fichero: el Caddyfile del servidor dejaría de ser lo que su dueño montó
[[ ! -L ${caddyfile} ]] || fail "${caddyfile} es un enlace simbólico (a $(readlink "${caddyfile}")): se sustituiría por un fichero. No se cambió nada: añade a mano la línea \`${import_line}\` al fichero de verdad y pon opswatch.caddy junto a él"
[[ ${caddyfile} == "${caddy_dir}"/* ]] || fail "${caddyfile} no está dentro de ${caddy_dir}"

# Dos ejecuciones a la vez (o con otro `caddy-site.sh` de una persona) se turnan
exec 9> "${run_dir}/opswatch-caddy-site.lock"
flock -w 120 9 || fail "otra ejecución de caddy-site.sh no termina"

work=$(mktemp -d)
trap 'rm -rf -- "${work}"' EXIT

# ---------------------------------------------------------------- piezas

# El valor de CLAVE= de un fichero de entorno (vacío si no está)
env_value() {
  [[ -f $1 ]] || return 0
  sed -n "s/^$2=//p" "$1" | sed -n 1p
}

valid_domain() {
  [[ $1 =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$ ]]
}

# El usuario con el que corre Caddy, para comprobar que lee la clave
caddy_user() {
  local user=${OPSWATCH_CADDY_USER:-}
  [[ -n ${user} ]] || user=$(systemctl show -p User --value caddy.service 2> /dev/null || true)
  echo "${user:-caddy}"
}

# La plantilla con sus marcadores sustituidos, en <destino>. Comprueba lo que no puede ir mal en silencio
render() {
  local to=$1 prod staging key user
  [[ -f ${template} ]] || fail "no existe ${template}: ¿se ejecutó install.sh?"
  prod=${OPSWATCH_PROD_DOMAIN:-$(env_value "${prefix}/prod/opswatch.env" DEPLOY_DOMAIN)}
  staging=${OPSWATCH_STAGING_DOMAIN:-$(env_value "${prefix}/staging/opswatch.env" DEPLOY_DOMAIN)}
  valid_domain "${prod}" || fail "el dominio de producción no es válido (DEPLOY_DOMAIN de ${prefix}/prod/opswatch.env): «${prod}»"
  valid_domain "${staging}" || fail "el dominio de staging no es válido (DEPLOY_DOMAIN de ${prefix}/staging/opswatch.env): «${staging}»"
  [[ ${prod} != "${staging}" ]] || fail "producción y staging tienen el mismo dominio (${prod})"
  domains=("${prod}" "${staging}")

  # La clave: un fichero normal, no vacío, que el usuario de Caddy puede leer, y de una forma que cabe en una cookie
  [[ -f ${key_file} && ! -L ${key_file} ]] || fail "no existe ${key_file} (gen-secrets.sh staging la crea): sin ella, staging quedaría cerrado a todo el mundo"
  user=$(caddy_user)
  id -u "${user}" > /dev/null 2>&1 || fail "no existe el usuario ${user}, con el que corre Caddy"
  key=$(runuser -u "${user}" -- cat "${key_file}" 2> /dev/null) \
    || fail "el usuario ${user} no puede leer ${key_file} (tiene que ser 0440 de root y del grupo de ${user}, y sus directorios atravesables)"
  [[ ${key} =~ ^[A-Za-z0-9._~-]{16,200}$ ]] \
    || fail "${key_file} está vacía o no es una clave válida (de 16 a 200 caracteres: letras, números y . _ ~ -)"

  [[ ${key_file} =~ ^/[A-Za-z0-9._/-]+$ ]] || fail "la ruta de la clave de staging tiene caracteres que no puede llevar el Caddyfile: ${key_file}"
  sed -e "s|@@OPSWATCH_PROD_DOMAIN@@|${prod}|g" -e "s|@@OPSWATCH_STAGING_DOMAIN@@|${staging}|g" \
    -e "s|@@OPSWATCH_STAGING_KEY_FILE@@|${key_file}|g" "${template}" > "${to}"
  ! grep -Eq '@@[A-Z_]+@@' "${to}" || fail "${template} tiene un marcador que no se sustituyó"
}

# ¿Tiene el Caddyfile la línea `import opswatch.caddy`?
has_import() {
  grep -Eq "^[[:space:]]*import[[:space:]]+(\\./|${caddy_dir}/)?${site_name}[[:space:]]*\$" "$1"
}

# <origen> <destino>: el Caddyfile con la línea `import` al final, y con ella solo una vez
add_import() {
  cp -p "$1" "$2"
  if ! has_import "$2"; then
    [[ ! -s $2 || $(tail -c 1 "$2" | wc -l) -gt 0 ]] || printf '\n' >> "$2"
    printf '\n%s\n%s\n' "${marker_line}" "${import_line}" >> "$2"
  fi
}

# <origen> <destino>: el Caddyfile sin lo que añadió add_import (el comentario, la línea y la línea en blanco de antes) ni
# ninguna otra línea `import opswatch.caddy`: sin el fichero, esa línea dejaría a Caddy sin poder arrancar
drop_import() {
  awk -v marker="${marker_line}" -v re="^[ \t]*import[ \t]+(\\\\./|${caddy_dir}/)?opswatch\\\\.caddy[ \t]*\$" '
    { lines[NR] = $0 }
    END {
      for (i = 1; i <= NR; i++) {
        if (lines[i] == marker && lines[i + 1] ~ re) {
          # La línea en blanco que puso add_import antes del comentario, si es la anterior
          if (n > 0 && out[n] == "") n--
          i++
          continue
        }
        if (lines[i] ~ re) continue
        out[++n] = lines[i]
      }
      for (i = 1; i <= n; i++) print out[i]
    }' "$1" > "$2"
  chmod --reference="$1" "$2"
}

# Deja ${work} y sus tres directorios de trabajo para el usuario de Caddy (idempotente) y escribe su nombre
prepare_caddy_dirs() {
  local user
  user=$(caddy_user)
  id -u "${user}" > /dev/null 2>&1 || fail "no existe el usuario ${user}, con el que corre Caddy"
  chgrp "$(id -g "${user}")" "${work}"
  chmod 0710 "${work}"
  install -d -m 0700 -o "${user}" "${work}/xdg-data" "${work}/xdg-config" "${work}/home"
  echo "${user}"
}

# Valida la configuración entera: <directorio con una copia de caddy_dir>. La copia se valida con sus `import` relativos; los
# absolutos siguen apuntando al directorio de verdad, que es lo que hay que probar. Corre como el usuario de Caddy, no como root:
# `caddy validate` aprovisiona la configuración, y eso abre los `log { output file … }` de todos los sitios; un fichero que
# todavía no existe lo crearía quien valida, y si fuera root, Caddy ya no podría escribirlo después. Además comprueba lo que Caddy
# puede leer de verdad. El almacenamiento y la configuración automática de Caddy van a tres directorios suyos dentro de ${work}, que
# sigue siendo de root y él solo atraviesa: lo que se instala después sale de ahí. Los ficheros de registro de otros sitios son lo
# único que toca fuera. La última salida queda en VALIDATE_OUT
VALIDATE_OUT=""
validate_copy() {
  local copy=$1 user
  user=$(prepare_caddy_dirs) || exit 1
  VALIDATE_OUT=$(runuser -u "${user}" -- env XDG_DATA_HOME="${work}/xdg-data" XDG_CONFIG_HOME="${work}/xdg-config" HOME="${work}/home" \
    caddy validate --config "${copy}/$(basename "${caddyfile}")" --adapter caddyfile 2>&1) || {
    VALIDATE_OUT=$(printf '%s\n' "${VALIDATE_OUT}" | tail -n 12)
    return 1
  }
}

# Una copia de /etc/caddy con <fichero del sitio, o - para sin él> y <Caddyfile>, en <directorio>
make_copy() {
  local copy=$1 site=$2 main=$3
  rm -rf -- "${copy}"
  cp -a "${caddy_dir}" "${copy}"
  if [[ ${site} == - ]]; then
    rm -f -- "${copy}/${site_name}"
  else
    install -m 0644 "${site}" "${copy}/${site_name}"
  fi
  # Con `cat` sobre el Caddyfile de la copia (que `cp -a` dejó con el dueño, el grupo y el modo del original): uno 0640 de
  # root:caddy sigue siendo legible por Caddy, y con `install` pasaría a ser de root:root y no validaría
  cat "${main}" > "${copy}/$(basename "${caddyfile}")"
}

# ---------------------------------------------------------------- copia de lo anterior y escritura

backup_dir=""
had_site=0

save_backup() {
  local stamp main_copy
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  backup_dir=${backups}/caddy/${stamp}
  install -d -m 0700 "${backups}" "${backups}/caddy" "${backup_dir}"
  main_copy=${backup_dir}/$(basename "${caddyfile}")
  if ! { cp -p "${caddyfile}" "${main_copy}" && cmp -s "${caddyfile}" "${main_copy}"; }; then
    fail "no se pudo guardar una copia idéntica de ${caddyfile} en ${backup_dir}: no se cambió nada"
  fi
  if [[ -f ${caddy_dir}/${site_name} ]]; then
    had_site=1
    if ! { cp -p "${caddy_dir}/${site_name}" "${backup_dir}/${site_name}" \
      && cmp -s "${caddy_dir}/${site_name}" "${backup_dir}/${site_name}"; }; then
      fail "no se pudo guardar una copia idéntica de ${caddy_dir}/${site_name} en ${backup_dir}: no se cambió nada"
    fi
  fi
  # Solo las copias de esta herramienta, por su nombre
  find "${backups}/caddy" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]{8}T[0-9]{6}Z' \
    | LC_ALL=C sort -r | tail -n +$((keep_backups + 1)) | while IFS= read -r old; do rm -rf -- "${old}"; done
}

# Pone <origen> en <destino> con un `mv` en el mismo directorio: nunca hay un fichero a medias. Se llama con `||`, y dentro
# de esa lista `errexit` no actúa: cada paso lleva su propia salida. Con el disco lleno, `cat` falla, y sin esa guarda el
# `mv` dejaría el Caddyfile de todos truncado y devolvería 0. Devuelve 1 y no toca el destino si algo falla
put_file() {
  local from=$1 to=$2 tmp
  tmp=$(mktemp "${to}.XXXXXX") || return 1
  if ! { cat "${from}" > "${tmp}" && cmp -s "${from}" "${tmp}"; }; then
    rm -f -- "${tmp}"
    return 1
  fi
  # El dueño y el modo del fichero que se sustituye (el Caddyfile del servidor no es nuestro); uno nuevo, 0644 de root
  if [[ -e ${to} ]]; then
    if ! { chown --reference="${to}" "${tmp}" && chmod --reference="${to}" "${tmp}"; }; then
      rm -f -- "${tmp}"
      return 1
    fi
  else
    chmod 0644 "${tmp}" || { rm -f -- "${tmp}"; return 1; }
  fi
  mv -f "${tmp}" "${to}" || { rm -f -- "${tmp}"; return 1; }
}

# Deja /etc/caddy como lo guardó save_backup. Devuelve 1, y lo dice, si no pudo
restore_backup() {
  local problems=0
  put_file "${backup_dir}/$(basename "${caddyfile}")" "${caddyfile}" || problems=1
  if ((had_site)); then
    put_file "${backup_dir}/${site_name}" "${caddy_dir}/${site_name}" || problems=1
  else
    rm -f -- "${caddy_dir:?}/${site_name}" || problems=1
  fi
  ((problems == 0)) \
    || printf 'Error: no se pudo dejar %s como estaba: restáurala a mano desde %s\n' "${caddy_dir}" "${backup_dir}" >&2
  return "${problems}"
}

caddy_running() {
  "${systemctl_bin}" is-active --quiet caddy
}

# Recarga y, si falla, vuelve a lo anterior y recarga otra vez. Sale con 2 en ese caso
reload_or_roll_back() {
  if ! caddy_running; then
    say "Caddy no está en marcha: queda escrito (y validado) y se aplicará cuando arranque. No se arranca desde aquí"
    return 0
  fi
  if "${systemctl_bin}" reload caddy; then
    say "Caddy recargado"
    return 0
  fi
  printf 'Error: Caddy no aceptó la configuración al recargar: se vuelve a lo anterior\n' >&2
  restore_backup || true
  if "${systemctl_bin}" reload caddy; then
    printf 'Lo anterior quedó restaurado y Caddy recargado (copia en %s)\n' "${backup_dir}" >&2
  else
    printf 'Error: tampoco recargó con lo anterior: mira el registro de Caddy con journalctl -u caddy. Los ficheros son los de antes (copia en %s)\n' "${backup_dir}" >&2
  fi
  exit 2
}

# Un dominio de OpsWatch que otro sitio del servidor ya sirve: <copia del servidor sin OpsWatch>. `caddy validate` no lo ve
# (compara las claves como texto), así que se adapta la copia a JSON, como el usuario de Caddy, y se sacan los `host` de las
# rutas. La configuración adaptada no se imprime. Un comodín (`*.dominio`) o un sitio sin host no son un choque
check_domain_clash() {
  local copy=$1 user adapted hosts domain
  user=$(prepare_caddy_dirs) || exit 1
  adapted=$(runuser -u "${user}" -- env XDG_DATA_HOME="${work}/xdg-data" XDG_CONFIG_HOME="${work}/xdg-config" \
    HOME="${work}/home" caddy adapt --config "${copy}/$(basename "${caddyfile}")" --adapter caddyfile 2> "${work}/adapt.err") \
    || {
      tail -n 12 "${work}/adapt.err" >&2
      fail "no se pudo adaptar el Caddyfile del servidor para comprobar que ningún sitio usa ya los dominios de OpsWatch." \
        "No se cambió nada en ${caddy_dir}"
    }
  hosts=$(jq -r '[.apps.http.servers[]?.routes[]?.match[]?.host[]?] | unique | .[]' <<< "${adapted}" | tr '[:upper:]' '[:lower:]') \
    || fail "no se pudieron leer los sitios del Caddyfile adaptado. No se cambió nada en ${caddy_dir}"
  for domain in "${domains[@]}"; do
    if grep -qxF -- "${domain}" <<< "${hosts}"; then
      fail "el dominio ${domain} ya lo sirve otro sitio del Caddyfile del servidor (con o sin https://): los de OpsWatch" \
        "se pisarían con él. No se cambió nada en ${caddy_dir}"
    fi
  done
}

# ---------------------------------------------------------------- acciones

do_check_or_install() {
  local probe_out rendered=${work}/${site_name} new_main=${work}/Caddyfile.new baseline=${work}/baseline probe=${work}/probe old_main=${work}/Caddyfile.old
  render "${rendered}"
  add_import "${caddyfile}" "${new_main}"
  make_copy "${probe}" "${rendered}" "${new_main}"
  if ! validate_copy "${probe}"; then
    probe_out=$VALIDATE_OUT
    # ¿Es nuestro? La misma copia sin OpsWatch: si tampoco valida, el fallo ya estaba ahí
    drop_import "${caddyfile}" "${old_main}"
    make_copy "${baseline}" - "${old_main}"
    if validate_copy "${baseline}"; then
      printf "%s\n" "${probe_out}" >&2
      # Si es un dominio que ya sirve otro sitio, lo dice con su nombre
      check_domain_clash "${baseline}"
      fail "la configuración entera de Caddy no valida con los sitios de OpsWatch. No se cambió nada en ${caddy_dir}"
    fi
    printf "%s\n" "${probe_out}" >&2
    fail "la configuración de Caddy del servidor no valida ni siquiera sin OpsWatch (arréglala antes; sin las variables de la unidad de Caddy tampoco valida). No se cambió nada en ${caddy_dir}"
  fi
  say "La configuración entera de Caddy valida con los sitios de OpsWatch"
  drop_import "${caddyfile}" "${old_main}"
  make_copy "${baseline}" - "${old_main}"
  check_domain_clash "${baseline}"
  say "Ningún otro sitio del servidor usa los dominios de OpsWatch"
  [[ ${action} == install ]] || return 0

  if [[ -f ${caddy_dir}/${site_name} ]] && cmp -s "${rendered}" "${caddy_dir}/${site_name}" && has_import "${caddyfile}"; then
    say "Sin cambios: ${caddy_dir}/${site_name} ya es el de deploy/ y el Caddyfile ya lo importa"
    return 0
  fi
  save_backup
  say "Copia de lo anterior en ${backup_dir}"
  put_file "${rendered}" "${caddy_dir}/${site_name}" \
    || { restore_backup || true; fail "no se pudo escribir ${caddy_dir}/${site_name}"; }
  if ! has_import "${caddyfile}"; then
    put_file "${new_main}" "${caddyfile}" || { restore_backup || true; fail "no se pudo escribir ${caddyfile}"; }
  fi
  say "Instalado ${caddy_dir}/${site_name} y su línea \`${import_line}\` en ${caddyfile}"
  reload_or_roll_back
}

do_remove() {
  local new_main=${work}/Caddyfile.new probe=${work}/probe
  if [[ ! -f ${caddy_dir}/${site_name} ]] && ! has_import "${caddyfile}"; then
    say "Sin cambios: OpsWatch no está instalado en ${caddy_dir}"
    return 0
  fi
  drop_import "${caddyfile}" "${new_main}"
  make_copy "${probe}" - "${new_main}"
  validate_copy "${probe}" || { printf "%s\n" "${VALIDATE_OUT}" >&2; fail "sin los sitios de OpsWatch, la configuración de Caddy no valida: no se cambió nada"; }
  save_backup
  say "Copia de lo anterior en ${backup_dir}"
  if has_import "${caddyfile}"; then
    put_file "${new_main}" "${caddyfile}" || { restore_backup || true; fail "no se pudo escribir ${caddyfile}"; }
  fi
  rm -f -- "${caddy_dir:?}/${site_name}"
  say "Quitados ${caddy_dir}/${site_name} y su línea \`${import_line}\`"
  reload_or_roll_back
}

case ${action} in
  check | install) do_check_or_install ;;
  remove) do_remove ;;
esac
