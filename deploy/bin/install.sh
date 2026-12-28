#!/usr/bin/env bash
# Instala deploy/ en un servidor. Idempotente: otra ejecución con los mismos ficheros no cambia nada.
#
#   sudo bash deploy/bin/install.sh
#
# Copia a /opt/opswatch lo que el servidor ejecuta:
#
#   bin/                    los scripts de deploy/bin
#   caddy/                  opswatch.caddy, la plantilla de los dos sitios (la instala caddy-site.sh en el Caddy del servidor)
#   tools/                  para age y rclone (install-tools.sh): install.sh no lo toca ni lo poda
#   staging/, prod/         compose.yml y opswatch.env del entorno
#   ssh/                    sudoers y authorized_keys.example del usuario de CI (activarlos es del alta del servidor)
#   systemd/                las unidades, si deploy/ las trae
#   deploy.sha256           el hash de deploy/ (bin/deploy-hash.sh) del que salió todo lo anterior
#
# y crea con sus permisos los directorios del contrato: /etc/opswatch/<entorno>/secrets (0700, root), /etc/opswatch/caddy (0710, root
# y grupo caddy: Caddy atraviesa hasta la clave de staging sin poder listarlo) y /var/backups/opswatch/<entorno> (0700, root). No
# instala paquetes, no abre puertos ni crea usuarios: eso es el alta del servidor (runbook). Comprueba que están los programas que
# necesitan los scripts (jq, curl, unzip, iptables, Caddy 2.8 o superior y su grupo `caddy`) y se niega si falta alguno. Tampoco genera secretos (gen-secrets.sh) ni toca los ficheros de estado que escribe el despliegue
# (deploy.sh): image.env, previous.env y deploying.env.
# Si cambió alguna unidad de systemd, recarga systemd (solo en una instalación de verdad), pero no activa ninguna: el
# firewall de salida y los vigilantes los activa una persona (mensaje final). Un servidor que ya tuviera activado el firewall con la
# versión anterior de la unidad (requisito de Docker, enlace en docker.service.requires/) lo recibe con el enlace nuevo
# (docker.service.wants/): si no, un fallo del firewall seguiría impidiendo que arrancara Docker. Nunca reinicia ni para nada.
#
# Una persona la ejecuta; el pipeline de despliegue no puede: solo compara su hash con deploy.sha256 y se detiene si no
# coincide.
#
# Variables, para las pruebas: OPSWATCH_PREFIX (/opt/opswatch), OPSWATCH_ETC (/etc/opswatch), OPSWATCH_BACKUPS
# (/var/backups/opswatch), OPSWATCH_CADDY_GROUP (caddy) y OPSWATCH_SYSTEMD_DIR (/etc/systemd/system, donde está el enlace del firewall;
# con ella se hace la migración del enlace aunque haya OPSWATCH_PREFIX).
set -euo pipefail

source_dir=$(cd "$(dirname "$0")/.." && pwd)
prefix=${OPSWATCH_PREFIX:-/opt/opswatch}
etc=${OPSWATCH_ETC:-/etc/opswatch}
backups=${OPSWATCH_BACKUPS:-/var/backups/opswatch}
caddy_group=${OPSWATCH_CADDY_GROUP:-caddy}
systemd_dir=${OPSWATCH_SYSTEMD_DIR:-/etc/systemd/system}
environments=(staging prod)

# Requisitos: se listan todos los que faltan antes de parar
missing=()
if [[ $(id -u) -ne 0 ]]; then
  missing+=("ejecutarlo como root")
fi
for tool in openssl flock sha256sum install find sort cmp jq curl unzip iptables; do
  command -v "${tool}" > /dev/null || missing+=("el comando ${tool}")
done
if ! command -v docker > /dev/null; then
  missing+=("Docker")
else
  # start_interval en los healthchecks necesita Docker 25 y Compose 2.20
  engine=$(docker version --format '{{.Server.Version}}' 2> /dev/null || true)
  if [[ -z ${engine} ]]; then
    missing+=("el motor de Docker en marcha (docker version no responde)")
  elif [[ $(printf '%s\n25.0.0\n' "${engine}" | sort -V | head -n 1) != 25.0.0 ]]; then
    missing+=("Docker 25 o superior (hay ${engine})")
  fi
  compose=$(docker compose version --short 2> /dev/null || true)
  compose=${compose#v}
  if [[ -z ${compose} ]]; then
    missing+=("el plugin Docker Compose")
  elif [[ $(printf '%s\n2.20.0\n' "${compose}" | sort -V | head -n 1) != 2.20.0 ]]; then
    missing+=("Docker Compose 2.20 o superior (hay ${compose})")
  fi
fi
# El Caddy del servidor (lo instala el alta: paquete oficial, con su usuario y su unidad). Ya no hay un contenedor de Caddy de OpsWatch
if ! command -v caddy > /dev/null; then
  missing+=("Caddy (el del servidor: caddy-site.sh instala los sitios de OpsWatch en él)")
else
  caddy_version=$(caddy version 2> /dev/null | cut -d' ' -f1)
  caddy_version=${caddy_version#v}
  if [[ -z ${caddy_version} ]] || [[ $(printf '%s\n2.8.0\n' "${caddy_version}" | sort -V | head -n 1) != 2.8.0 ]]; then
    missing+=("Caddy 2.8 o superior (hay ${caddy_version:-una versión que no se reconoce})")
  fi
fi
getent group "${caddy_group}" > /dev/null || missing+=("el grupo ${caddy_group} (lo crea el paquete de Caddy: la clave de staging es suya)")
if ((${#missing[@]} > 0)); then
  echo "Error: falta" >&2
  printf '  - %s\n' "${missing[@]}" >&2
  exit 1
fi

for file in compose.yml caddy/opswatch.caddy bin/deploy-hash.sh bin/supervise.sh bin/caddy-site.sh ssh/sudoers ssh/authorized_keys.example; do
  [[ -f ${source_dir}/${file} ]] || {
    echo "Error: no es un deploy/ completo, falta ${source_dir}/${file}" >&2
    exit 1
  }
done
for environment in "${environments[@]}"; do
  [[ -f ${source_dir}/env/${environment}.env ]] || {
    echo "Error: falta ${source_dir}/env/${environment}.env" >&2
    exit 1
  }
done

umask 022
changed=0

# Copia <origen> a <destino> con el modo dado, si el contenido o el modo difieren
put() {
  local mode=$1 from=$2 to=$3
  if [[ -f ${to} ]] && cmp -s "${from}" "${to}" && [[ $(stat -c %a "${to}") == "${mode}" ]]; then
    return
  fi
  install -D -m "${mode}" -o 0 -g 0 "${from}" "${to}"
  echo "Instalado ${to}"
  changed=1
}

# Quita de <directorio> lo que ya no está en el origen: sin esto, un fichero retirado seguiría en el servidor y el hash
# de deploy.sha256 ya no describiría lo que hay. Se le pasa la lista de los ficheros que sí deben quedar
prune() {
  local dir=$1 keep=$2 path
  [[ -d ${dir} ]] || return 0
  while IFS= read -r -d '' path; do
    if ! grep -qxF -- "${path}" <<< "${keep}"; then
      rm -f -- "${path}"
      echo "Retirado ${path}"
      changed=1
    fi
  done < <(find "${dir}" -type f -print0)
}

# ${prefix}/tools es de install-tools.sh (age y rclone): aquí solo se crea, y nada lo poda
for dir in "${prefix}" "${prefix}/bin" "${prefix}/caddy" "${prefix}/tools"; do
  install -d -m 0755 -o 0 -g 0 "${dir}"
done
# 0711: quien no es root atraviesa /etc/opswatch hasta la clave de Caddy sin poder listarlo
install -d -m 0711 -o 0 -g 0 "${etc}"
for environment in "${environments[@]}"; do
  install -d -m 0755 -o 0 -g 0 "${prefix}/${environment}"
  install -d -m 0750 -o 0 -g 0 "${etc}/${environment}"
  install -d -m 0700 -o 0 -g 0 "${etc}/${environment}/secrets"
  install -d -m 0700 -o 0 -g 0 "${backups}/${environment}"
done
install -d -m 0710 -o 0 -g "${caddy_group}" "${etc}/caddy"
install -d -m 0700 -o 0 -g 0 "${backups}"

keep=""
for script in "${source_dir}"/bin/*; do
  [[ -f ${script} ]] || continue
  put 755 "${script}" "${prefix}/bin/$(basename "${script}")"
  keep+="${prefix}/bin/$(basename "${script}")"$'\n'
done
prune "${prefix}/bin" "${keep}"

put 644 "${source_dir}/caddy/opswatch.caddy" "${prefix}/caddy/opswatch.caddy"
prune "${prefix}/caddy" "${prefix}/caddy/opswatch.caddy"

for environment in "${environments[@]}"; do
  put 644 "${source_dir}/compose.yml" "${prefix}/${environment}/compose.yml"
  put 644 "${source_dir}/env/${environment}.env" "${prefix}/${environment}/opswatch.env"
  # El estado lo escribe el despliegue (deploy.sh): se deja donde esté
  prune "${prefix}/${environment}" "${prefix}/${environment}/compose.yml"$'\n'"${prefix}/${environment}/opswatch.env"$'\n'"${prefix}/${environment}/image.env"$'\n'"${prefix}/${environment}/previous.env"$'\n'"${prefix}/${environment}/deploying.env"
done

keep=""
while IFS= read -r -d '' file; do
  put 644 "${file}" "${prefix}/ssh/${file#"${source_dir}"/ssh/}"
  keep+="${prefix}/ssh/${file#"${source_dir}"/ssh/}"$'\n'
done < <(find "${source_dir}/ssh" -type f -print0)
prune "${prefix}/ssh" "${keep}"

if [[ -d ${source_dir}/systemd ]]; then
  # Aparte de `changed`, para saber si hay que recargar systemd: solo cuenta lo que cambió en las unidades
  was_changed=${changed}
  changed=0
  keep=""
  while IFS= read -r -d '' unit; do
    rel=${unit#"${source_dir}"/systemd/}
    put 644 "${unit}" "${prefix}/systemd/${rel}"
    keep+="${prefix}/systemd/${rel}"$'\n'
  done < <(find "${source_dir}/systemd" -type f -print0)
  prune "${prefix}/systemd" "${keep}"
  units_changed=${changed}
  changed=$((changed || was_changed))
  # Solo en una instalación de verdad: las pruebas (OPSWATCH_PREFIX) no tocan el systemd del equipo. No activa ni arranca
  # nada: de eso se ocupa una persona (último mensaje)
  if ((units_changed)) && [[ -z ${OPSWATCH_PREFIX:-} ]] && [[ -d /run/systemd/system ]] && command -v systemctl > /dev/null; then
    systemctl daemon-reload
    echo "systemd recargado"
  fi
fi

# El firewall de salida ya no es requisito de Docker. Quien lo activó con la unidad anterior tiene su enlace en
# docker.service.requires/: se cambia por uno de docker.service.wants/ al mismo fichero, sin reiniciar nada (el efecto es el de la
# próxima vez que arranque Docker). Con la unidad nueva, el enlace viejo haría que un fallo del firewall impidiera arrancar Docker
legacy_link=${systemd_dir}/docker.service.requires/opswatch-egress-firewall.service
if [[ -L ${legacy_link} ]] && [[ -z ${OPSWATCH_PREFIX:-} || -n ${OPSWATCH_SYSTEMD_DIR:-} ]]; then
  unit_target=$(readlink "${legacy_link}")
  install -d -m 0755 "${systemd_dir}/docker.service.wants"
  ln -sfn "${unit_target}" "${systemd_dir}/docker.service.wants/opswatch-egress-firewall.service"
  rm -f -- "${legacy_link}"
  rmdir --ignore-fail-on-non-empty "${systemd_dir}/docker.service.requires" 2> /dev/null || true
  echo "Firewall de salida: el enlace de docker.service.requires/ pasa a docker.service.wants/ (ya no impide arrancar Docker)"
  changed=1
  if [[ -z ${OPSWATCH_PREFIX:-} ]] && [[ -d /run/systemd/system ]] && command -v systemctl > /dev/null; then
    systemctl daemon-reload
  fi
fi

# El hash va al final: si algo de arriba falló, deploy.sha256 sigue describiendo la instalación anterior
hash=$("${source_dir}/bin/deploy-hash.sh" "${source_dir}")
if [[ ! -f ${prefix}/deploy.sha256 ]] || [[ $(< "${prefix}/deploy.sha256") != "${hash}" ]]; then
  printf '%s\n' "${hash}" > "${prefix}/deploy.sha256.new"
  mv -f "${prefix}/deploy.sha256.new" "${prefix}/deploy.sha256"
  chmod 0644 "${prefix}/deploy.sha256"
  changed=1
fi

if ((changed == 0)); then
  echo "Sin cambios: ${prefix} ya coincide con deploy/ (${hash})"
else
  echo "Instalado deploy/ en ${prefix} (${hash})"
fi
echo "Siguiente:"
echo "  - systemctl enable --now ${prefix}/systemd/opswatch-egress-firewall.service, el firewall de salida: antes de levantar"
echo "    ningún entorno (la unidad lo aplica también cada vez que arranca Docker, y si falla, Docker arranca igual)"
echo "  - ${prefix}/bin/install-tools.sh, para age y rclone en ${prefix}/tools (nunca en /usr/local/bin)"
echo "  - gen-secrets.sh <staging|prod> para los secretos, y la contraseña del SMTP a mano"
echo "  - ${prefix}/bin/caddy-site.sh install, los dos sitios en el Caddy del servidor (valida la configuración entera antes)"
echo "  - systemctl enable --now ${prefix}/systemd/opswatch-supervise@<staging|prod>.timer, quien levanta los contenedores"
