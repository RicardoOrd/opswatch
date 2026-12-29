#!/usr/bin/env bash
# El Caddy del sistema de las pruebas (deploy/test/run.sh): el mismo que tendrá el servidor, no un contenedor. Instala el
# binario oficial de GitHub, comprobado contra una suma SHA-256 fijada aquí, el usuario y el grupo `caddy` y una unidad de systemd
# como la del paquete oficial, con un Caddyfile propio del «servidor»: certificados de su CA interna (`local_certs`), solo HTTP/1.1
# y HTTP/2, y un sitio de otro servicio (el vecino de checks/neighbour.sh). Los sitios de OpsWatch NO van aquí: los instala
# caddy-site.sh, como en el servidor.
#
#   install-caddy.sh install    instala y arranca Caddy
#   install-caddy.sh remove     lo quita todo (solo lo que `install` puso; no actúa si no lo instaló esta prueba)
#
# Se niega a instalar si ya hay un `caddy`, un usuario `caddy` o un /etc/caddy: no es un servidor de pruebas. La versión y las
# sumas se cambian juntas, de https://github.com/caddyserver/caddy/releases (caddy_<versión>_checksums.txt trae SHA-512: las
# sumas de aquí son SHA-256 de los mismos ficheros, comprobadas contra ese fichero el 2026-12-28).
#
# Variables, para el laboratorio: OPSWATCH_CADDY_MIRROR (una URL de la que bajar el tar.gz en lugar de GitHub; la suma sigue
# siendo la fijada).
set -euo pipefail

readonly CADDY_VERSION=2.11.4
declare -A SHA256=(
  [amd64]=527fbf917c39189a1e3b31d34fa955601680b2d5c8055d2a87b8b9588dec7bb9
  [arm64]=52d42ae12b3462097e9868da6dfed3c9648ae12edd3b3638102312af84cb6904
)
readonly MARK=/etc/caddy/.opswatch-test-caddy
readonly UNIT=/etc/systemd/system/caddy.service
work=""

die() {
  echo "Error: $*" >&2
  exit 1
}

[[ $# -eq 1 && ($1 == install || $1 == remove) ]] || {
  echo "Uso: $0 <install|remove>" >&2
  exit 2
}
[[ $(id -u) -eq 0 ]] || die "hace falta root"

case $(uname -m) in
  x86_64 | amd64) arch=amd64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) die "arquitectura no admitida: $(uname -m)" ;;
esac

remove() {
  # Solo si lo puso esta prueba
  [[ -f ${MARK} ]] || {
    echo "Caddy no lo instaló esta prueba: no se quita nada"
    return 0
  }
  systemctl stop caddy > /dev/null 2>&1 || true
  systemctl disable caddy > /dev/null 2>&1 || true
  rm -f "${UNIT}" /usr/bin/caddy
  rm -rf /etc/caddy /var/lib/caddy /var/log/caddy
  systemctl daemon-reload > /dev/null 2>&1 || true
  userdel caddy > /dev/null 2>&1 || true
  getent group caddy > /dev/null 2>&1 && groupdel caddy > /dev/null 2>&1 || true
  echo "Caddy de prueba quitado"
}

# Caddy responde de verdad: el sitio vecino, por HTTPS
answers() {
  curl -fsSk --max-time 3 --resolve neighbour.opswatch.test:443:127.0.0.1 https://neighbour.opswatch.test/ > /dev/null 2>&1
}

# `systemctl start` no basta: la unidad del paquete es `Type=notify`, y con el 443 ocupado Caddy avisa de que está listo y muere
# después, así que el arranque sale con 0. En los runners de GitHub algo ajeno a la prueba tiene a veces el 443 (visto el
# 2026-12-28 en ARM): se dice quién lo tiene y se reintenta seis veces. Si no se libera, falla con ese dato
start_caddy() {
  local attempt second
  for attempt in 1 2 3 4 5 6; do
    systemctl reset-failed caddy > /dev/null 2>&1 || true
    systemctl start caddy > /dev/null 2>&1 || true
    for second in 1 2 3 4 5; do
      if answers; then
        ((attempt == 1)) || echo "Aviso: Caddy arrancó al intento ${attempt}"
        return 0
      fi
      systemctl is-active --quiet caddy || break
      sleep 1
    done
    echo "Aviso: Caddy no arrancó (intento ${attempt}, segundo ${second}). Quién tiene los puertos 80 y 443:"
    ss -Htanp '( sport = :80 or sport = :443 )' 2>&1 | sed 's/^/  /'
    sleep 5
  done
  journalctl -u caddy --no-pager -o cat -n 20 2> /dev/null
  die "Caddy no arrancó en ${attempt} intentos"
}

install_caddy() {
  command -v caddy > /dev/null && die "ya hay un caddy en este equipo: no es un servidor de pruebas"
  getent passwd caddy > /dev/null && die "ya hay un usuario caddy: no es un servidor de pruebas"
  [[ ! -e /etc/caddy ]] || die "ya existe /etc/caddy: no es un servidor de pruebas"
  for tool in curl tar sha256sum ss systemctl useradd; do
    command -v "${tool}" > /dev/null || die "falta ${tool}"
  done

  local file url actual
  work=$(mktemp -d)
  trap 'rm -rf -- "${work}"' EXIT
  file=caddy_${CADDY_VERSION}_linux_${arch}.tar.gz
  url=${OPSWATCH_CADDY_MIRROR:-https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}}/${file}
  curl --fail --silent --show-error --location --retry 3 --max-time 300 --output "${work}/${file}" "${url}" || die "no se pudo descargar ${file}"
  actual=$(sha256sum "${work}/${file}" | cut -d' ' -f1)
  [[ ${actual} == "${SHA256[${arch}]}" ]] || die "la suma de ${file} no coincide (esperada ${SHA256[${arch}]}, descargada ${actual}): no se instala"
  tar -xzf "${work}/${file}" -C "${work}" caddy

  # Como lo deja el paquete oficial: el usuario y el grupo del sistema, con su directorio de datos
  groupadd --system caddy
  useradd --system --gid caddy --create-home --home-dir /var/lib/caddy --shell /usr/sbin/nologin caddy
  install -m 0755 "${work}/caddy" /usr/bin/caddy
  [[ $(caddy version | cut -d' ' -f1) == "v${CADDY_VERSION}" ]] || die "el binario no es la v${CADDY_VERSION}"

  install -d -m 0755 /etc/caddy
  : > "${MARK}"
  cat > /etc/caddy/Caddyfile << 'EOF'
# El Caddyfile del «servidor» de las pruebas: opciones propias de un servidor que sirve a más gente, y un sitio de otro servicio.
{
	local_certs
	servers {
		protocols h1 h2
	}
}

# Un vecino: otro servicio del mismo Caddy (deploy/test/checks/neighbour.sh)
https://neighbour.opswatch.test {
	respond "neighbour ok" 200
}
EOF
  chmod 0644 /etc/caddy/Caddyfile
  # La unidad del paquete oficial (caddyserver.com/docs/running)
  cat > "${UNIT}" << 'EOF'
[Unit]
Description=Caddy
Documentation=https://caddyserver.com/docs/
After=network.target network-online.target
Requires=network-online.target

[Service]
Type=notify
User=caddy
Group=caddy
ExecStart=/usr/bin/caddy run --environ --config /etc/caddy/Caddyfile
ExecReload=/usr/bin/caddy reload --config /etc/caddy/Caddyfile --force
TimeoutStopSec=5s
LimitNOFILE=1048576
PrivateTmp=true
ProtectHome=true
ProtectSystem=full
AmbientCapabilities=CAP_NET_ADMIN CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF
  chmod 0644 "${UNIT}"
  systemctl daemon-reload
  systemctl enable caddy > /dev/null 2>&1 || die "no se pudo activar la unidad de Caddy"
  start_caddy
  echo "Instalado Caddy ${CADDY_VERSION} (${arch}) como servicio del sistema"
}

case $1 in
  install) install_caddy ;;
  remove) remove ;;
esac
