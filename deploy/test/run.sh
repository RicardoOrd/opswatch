#!/usr/bin/env bash
# Prueba el paquete de despliegue en un Linux limpio con Docker (runner de GitHub o un contenedor con su propio Docker):
# instala deploy/ con install.sh, genera los secretos con gen-secrets.sh y levanta staging y producción a la vez detrás
# de un Caddy instalado en el sistema (como el del servidor: binario 2.11.4 oficial, usuario `caddy`, unidad de systemd y un Caddyfile
# propio con otro sitio, el vecino; certificado interno), al que caddy-site.sh añade los dos sitios de OpsWatch, con un SMTP de prueba
# con STARTTLS y autenticación. Después ejecuta los deploy/test/checks/*.sh.
#
#   OPSWATCH_IMAGE=opswatch:ci bash deploy/test/run.sh [up|checks|down|all] [--keep] [check…]
#
# La imagen de la aplicación llega ya construida (OPSWATCH_IMAGE): construirla es un paso aparte del workflow, con su
# caché. Sin argumentos hace todo: `up`, `checks` y, siempre, `down`. Por partes, para depurar: `up` y `checks`
# dejan la pila en pie; `down` la quita. `--keep` hace que `all` no la quite.
#
# Los checks corren a la vez, cada uno con su salida en $DEPLOY_TEST_STATE/out/<check>.log; los que cambian algo global
# se marcan con `# deploy-check: alone` y corren después, solos. Un check que falla no detiene a los demás: al final hay
# un resumen y la salida de los que fallaron. Sale con 0 solo si todo pasó.
#
# `up` aplica el firewall de salida (deploy/bin/egress-firewall.sh) antes de levantar los entornos, y `down` lo quita:
# todos los checks corren con él puesto, igual que en el servidor.
#
# `up` levanta además un registro de imágenes (registry:3 en 127.0.0.1:15000, TEST_REGISTRY): las imágenes de prueba de los
# checks que despliegan tienen en él su digest.
#
# Con nombres de check detrás (`run.sh checks supervise neighbour`), corre solo esos: sirve para depurar.
#
# Necesita root, Docker con Compose, systemd, openssl, curl, jq, flock, iptables, python3, ip, unzip y los puertos 80 y 443 libres. El check
# del smoke (checks/smoke.sh) necesita además Node (el de e2e/.node-version, con `npm ci` hecho en e2e/, y accesible para root)
# y un navegador (Google Chrome, o el Chromium de Playwright con SMOKE_BROWSER=chromium). Al empezar se niega a seguir si ya hay
# proyectos de Compose con los nombres de los entornos, las reglas del firewall de salida, un Caddy o un usuario `caddy`: no pisa
# una instalación de verdad. Lo instalado fuera de Docker (Caddy y su usuario) lo quita `down`; el resto de la instalación vive en
# `$SANDBOX` (/var/lib/opswatch-deploy-test), no en /tmp: la unidad de Caddy trae PrivateTmp y no vería la clave de staging.
set -uo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
TESTDIR=${ROOT}/deploy/test
STATE=${DEPLOY_TEST_STATE:-/tmp/opswatch-deploy-test}
PROJECTS=(opswatch-prod opswatch-staging opswatch-test)
# Fuera de /tmp (la unidad de Caddy, como la del paquete oficial, usa PrivateTmp): ahí viven la instalación de prueba y la clave de staging
SANDBOX=${DEPLOY_TEST_SANDBOX:-/var/lib/opswatch-deploy-test}

mode=all
keep=0
only=()
for arg in "$@"; do
  case ${arg} in
    up | checks | down | all) mode=${arg} ;;
    --keep) keep=1 ;;
    [a-z]*)
      [[ -f ${TESTDIR}/checks/${arg}.sh ]] || {
        echo "No existe el check ${arg}" >&2
        exit 2
      }
      only+=("${arg}")
      ;;
    *)
      echo "Uso: $0 [up|checks|down|all] [--keep] [check…]" >&2
      exit 2
      ;;
  esac
done

log() {
  printf '[run] %s\n' "$*"
}

die() {
  printf '[run] Error: %s\n' "$*" >&2
  exit 1
}

# ---------------------------------------------------------------- down

down() {
  log "Apagando y borrando lo de esta prueba"
  local had_state=0
  if [[ -f ${STATE}/env.sh ]]; then
    had_state=1
    # shellcheck disable=SC1091  # Lo escribe `up`
    source "${STATE}/env.sh"
    # shellcheck source=deploy/test/lib.sh
    source "${TESTDIR}/lib.sh"
    # Mailpit y el registro comparten proyecto (opswatch-test): sin --remove-orphans, cada uno quita solo lo suyo
    dc_registry down -v > /dev/null 2>&1
    dc_mailpit down -v > /dev/null 2>&1
    dc prod down -v --remove-orphans > /dev/null 2>&1
    dc staging down -v --remove-orphans > /dev/null 2>&1
  fi
  # Por etiqueta, por si el estado se perdió o `up` se cortó a medias
  local project ids
  for project in "${PROJECTS[@]}"; do
    ids=$(docker ps -aq --filter "label=com.docker.compose.project=${project}")
    # shellcheck disable=SC2086  # Una lista de ids
    [[ -z ${ids} ]] || docker rm -f ${ids} > /dev/null 2>&1
    ids=$(docker volume ls -q --filter "label=com.docker.compose.project=${project}")
    # shellcheck disable=SC2086
    [[ -z ${ids} ]] || docker volume rm -f ${ids} > /dev/null 2>&1
    ids=$(docker network ls -q --filter "label=com.docker.compose.project=${project}")
    # shellcheck disable=SC2086
    [[ -z ${ids} ]] || docker network rm ${ids} > /dev/null 2>&1
  done
  # Solo si esta prueba lo puso (up escribe env.sh antes): `down` no quita el firewall de un servidor de verdad. Va al
  # final, con los contenedores ya fuera
  if ((had_state)); then
    bash "${ROOT}/deploy/bin/egress-firewall.sh" remove > /dev/null 2>&1
    # La unidad del firewall y los vigilantes que un check pudo dejar, y el Caddy de la prueba (install-caddy.sh solo quita lo que
    # puso esta prueba)
    systemctl stop 'opswatch-supervise@*.timer' 'opswatch-supervise@*.service' opswatch-egress-firewall.service > /dev/null 2>&1
    rm -f /run/systemd/system/opswatch-*.service /run/systemd/system/opswatch-*.timer
    rm -rf /run/systemd/system/opswatch-egress-firewall.service.d /run/systemd/system/opswatch-supervise@.service.d
    rm -f /run/systemd/system/timers.target.wants/opswatch-supervise@*.timer
    systemctl daemon-reload > /dev/null 2>&1
    bash "${TESTDIR}/install-caddy.sh" remove > /dev/null 2>&1
    # Solo lo que esta prueba creó: la instalación y los secretos de /var/lib/opswatch-deploy-test (no se borra una ruta que otra
    # persona haya elegido con DEPLOY_TEST_SANDBOX sin que sea un directorio propio de la prueba)
    if [[ -f ${SANDBOX}/.deploy-test-sandbox ]]; then
      rm -rf "${SANDBOX}"
    fi
  fi
  rm -rf "${STATE}"
  return 0
}

# ---------------------------------------------------------------- up

check_requirements() {
  local missing=() tool
  [[ $(id -u) -eq 0 ]] || missing+=("root")
  for tool in docker openssl curl jq flock sha256sum iptables iptables-restore python3 ip unzip systemctl useradd; do
    command -v "${tool}" > /dev/null || missing+=("${tool}")
  done
  docker compose version > /dev/null 2>&1 || missing+=("docker compose")
  if ((${#missing[@]} > 0)); then
    die "falta: ${missing[*]}"
  fi
  [[ -n ${OPSWATCH_IMAGE:-} ]] || die "define OPSWATCH_IMAGE con la imagen de la aplicación ya construida"
  docker image inspect "${OPSWATCH_IMAGE}" > /dev/null 2>&1 || die "no existe la imagen ${OPSWATCH_IMAGE}"
  [[ ! -f ${STATE}/env.sh ]] || die "ya hay una prueba en ${STATE}: ejecuta \`$0 down\` antes"

  local project existing
  for project in "${PROJECTS[@]}"; do
    existing=$(docker ps -aq --filter "label=com.docker.compose.project=${project}")
    [[ -z ${existing} ]] || die "ya hay contenedores del proyecto ${project}: esto no es un servidor de pruebas"
  done
  if iptables -w -n -L OPSWATCH-FORWARD > /dev/null 2>&1 || iptables -w -n -L OPSWATCH-INPUT > /dev/null 2>&1; then
    die "ya están las reglas del firewall de salida: esto no es un servidor de pruebas"
  fi
  [[ -d /run/systemd/system ]] || die "este equipo no corre systemd: Caddy y las unidades de la prueba lo necesitan"
  [[ ! -e ${SANDBOX} ]] || die "ya existe ${SANDBOX}: ejecuta \`$0 down\` antes"
  local port
  for port in 80 443; do
    if (exec 3<> "/dev/tcp/127.0.0.1/${port}") 2> /dev/null; then
      die "el puerto ${port} está ocupado"
    fi
  done
}

# Las imágenes de los servicios, en paralelo con el resto de la preparación
pull_images() {
  local image
  while read -r image; do
    docker image inspect "${image}" > /dev/null 2>&1 || docker pull -q "${image}" > /dev/null
  done < <(grep -hoE '^[[:space:]]+image: [^$ ]+' "${ROOT}/deploy/compose.yml" \
    "${TESTDIR}/mailpit/compose.yml" "${TESTDIR}/registry/compose.yml" | awk '{print $2}')
}

# Los dos entornos se instalan igual que en un servidor, solo que bajo un directorio de pruebas
prepare() {
  mkdir -p "${STATE}/out"
  export OPSWATCH_PREFIX=${PREFIX} OPSWATCH_ETC=${ETC} OPSWATCH_BACKUPS=${SANDBOX}/backups

  log "install.sh"
  bash "${ROOT}/deploy/bin/install.sh" > "${STATE}/out/install.log" 2>&1 || {
    cat "${STATE}/out/install.log"
    die "install.sh falló"
  }

  log "gen-secrets.sh"
  local environment gen_pids=() pid
  for environment in staging prod; do
    (bash "${PREFIX_BIN}/gen-secrets.sh" "${environment}" > "${STATE}/out/gen-secrets-${environment}.log" 2>&1) &
    gen_pids+=($!)
  done
  for pid in "${gen_pids[@]}"; do
    wait "${pid}" || die "gen-secrets.sh falló: $(cat "${STATE}"/out/gen-secrets-*.log)"
  done
  for environment in staging prod; do
    # El único secreto que genera una persona. Es un valor de esta ejecución, sin salto de línea
    printf '%s' "${TEST_SMTP_PASSWORD}" > "${OPSWATCH_ETC}/${environment}/secrets/spring.mail.password"
    bash "${PREFIX_BIN}/gen-secrets.sh" "${environment}" > "${STATE}/out/gen-secrets-${environment}-2.log" 2>&1 \
      || die "gen-secrets.sh ${environment} falló"
    [[ -s ${OPSWATCH_ETC}/${environment}/secrets/opswatch.security.jwt.private-key ]] \
      || die "gen-secrets.sh ${environment} no generó la clave JWT"
    printf 'OPSWATCH_IMAGE=%s\n' "${OPSWATCH_IMAGE}" > "${OPSWATCH_PREFIX}/${environment}/image.env"
  done
  # La clave de staging la lee Caddy, que corre como el usuario `caddy`: los directorios hasta ella se atraviesan
  chmod 0755 "${SANDBOX}" "${SANDBOX}/opt" "${SANDBOX}/etc"

  # Certificado del SMTP de pruebas (STARTTLS)
  mkdir -p "${STATE}/certs"
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=mailpit -addext subjectAltName=DNS:mailpit \
    -keyout "${STATE}/certs/tls.key" -out "${STATE}/certs/tls.crt" 2> /dev/null
  chmod 0644 "${STATE}/certs/tls.key"

  # Valores de prueba: el dominio de cada entorno, el SMTP y dónde están sus secretos
  for environment in staging prod; do
    cat > "${STATE}/${environment}.test.env" <<EOF
DEPLOY_DOMAIN=$([[ ${environment} == prod ]] && echo "${PROD_HOST}" || echo "${STAGING_HOST}")
DEPLOY_SECRETS_DIR=${OPSWATCH_ETC}/${environment}/secrets
SPRING_MAIL_HOST=mailpit
SPRING_MAIL_PORT=1025
EOF
  done
  cat > "${STATE}/mailpit.test.env" <<EOF
TEST_SMTP_PASSWORD=${TEST_SMTP_PASSWORD}
TEST_CERTS_DIR=${STATE}/certs
EOF
}

# Por qué un entorno no responde a través de Caddy: sin esto, el fallo se va con la pila. <entorno>
explain_unready() {
  local environment=$1 host id
  host=$(host_of "${environment}")
  echo "--- la petición a ${environment}"
  curl -sSv --max-time 10 --cacert "${CADDY_CA}" --resolve "${host}:443:127.0.0.1" "https://${host}/actuator/health/readiness" 2>&1 \
    | grep -v '^[{}]' | tail -n 30
  echo "--- directamente a la aplicación, sin Caddy"
  curl -sS --max-time 10 -w '\n%{http_code}\n' "http://$(app_ip_of "${environment}"):8081/actuator/health/readiness" 2>&1
  echo "--- reloj y certificado"
  date -u +%FT%TZ
  openssl x509 -in "${CADDY_CA}" -noout -subject -dates 2>&1
  openssl s_client -connect 127.0.0.1:443 -servername "${host}" -CAfile "${CADDY_CA}" < /dev/null 2>&1 \
    | grep -E '^(subject|issuer)=|Verif|error|notBefore|NotBefore' | head -n 10
  echo "--- red y firewall"
  ip -4 -o addr show | awk '{print $2, $4}'
  ip -4 route get "$(app_ip_of "${environment}")" 2>&1 | head -n 1
  iptables -w 10 -nvL OPSWATCH-INPUT 2>&1
  echo "--- contenedores"
  for id in $(docker ps -aq --filter 'label=com.docker.compose.project'); do
    docker inspect -f '{{.Name}}: {{.State.Status}}, salida {{.State.ExitCode}}, OOMKilled={{.State.OOMKilled}}, salud {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}}, desde {{.State.StartedAt}}, fin {{.State.FinishedAt}}' "${id}"
  done
  free -m
  journalctl -k --no-pager -n 200 2> /dev/null | grep -iE 'out of memory|oom-kill|killed process' | tail -n 10
  echo "--- aplicación de ${environment}"
  dc "${environment}" logs --no-color --tail 40 app 2>&1
  echo "--- Caddy"
  caddy_log -n 40
}

up() {
  PROD_HOST=prod.opswatch.test
  STAGING_HOST=staging.opswatch.test
  TEST_SMTP_PASSWORD=$(openssl rand -hex 12)
  PREFIX=${SANDBOX}/opt/opswatch
  PREFIX_BIN=${PREFIX}/bin
  ETC=${SANDBOX}/etc/opswatch
  CADDY_ROOT=/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt

  mkdir -p "${STATE}/out" "${SANDBOX}"
  # Lo que `down` puede borrar de $SANDBOX: solo un directorio que ha creado esta prueba
  : > "${SANDBOX}/.deploy-test-sandbox"
  chmod 0755 "${SANDBOX}"
  # Si algo de aquí falla, `all` y el trap de abajo lo recogen. Lo escrito en env.sh es lo que ve cada check
  {
    printf 'export ROOT=%q TESTDIR=%q STATE=%q\n' "${ROOT}" "${TESTDIR}" "${STATE}"
    printf 'export PREFIX=%q ETC=%q OPSWATCH_IMAGE=%q\n' "${PREFIX}" "${ETC}" "${OPSWATCH_IMAGE}"
    printf 'export OPSWATCH_PREFIX=%q OPSWATCH_ETC=%q OPSWATCH_BACKUPS=%q SANDBOX=%q\n' "${PREFIX}" "${ETC}" "${SANDBOX}/backups" "${SANDBOX}"
    printf 'export PROD_HOST=%q STAGING_HOST=%q\n' "${PROD_HOST}" "${STAGING_HOST}"
    printf 'export CADDY_CA=%q MAILPIT_API=%q\n' "${STATE}/caddy-root.crt" "http://127.0.0.1:18025/api/v1"
    # El registro de las pruebas: donde las imágenes de los checks tienen digest
    printf 'export TEST_REGISTRY=%q\n' "127.0.0.1:15000"
  } > "${STATE}/env.sh"

  # El Caddy del «servidor»: antes que install.sh, que lo exige, y que gen-secrets.sh, que necesita el grupo caddy
  log "Caddy del sistema"
  bash "${TESTDIR}/install-caddy.sh" install > "${STATE}/out/install-caddy.log" 2>&1 || {
    cat "${STATE}/out/install-caddy.log"
    die "no se pudo instalar Caddy"
  }
  # Si algo tenía el 443, que se vea aunque al final arrancara
  grep -A 8 '^Aviso' "${STATE}/out/install-caddy.log"
  pull_images &
  local pull_pid=$!
  prepare
  wait "${pull_pid}" || die "no se pudieron descargar las imágenes"

  # shellcheck source=deploy/test/lib.sh
  source "${TESTDIR}/lib.sh"

  # Antes que los entornos, como en el servidor: ningún contenedor arranca sin las reglas
  log "Firewall de salida"
  bash "${PREFIX_BIN}/egress-firewall.sh" apply > "${STATE}/out/egress-firewall.log" 2>&1 || {
    cat "${STATE}/out/egress-firewall.log"
    die "el firewall de salida no se aplicó"
  }

  log "Entornos"
  local environment pids=()
  for environment in staging prod; do
    (dc "${environment}" up -d --wait --wait-timeout 150 > "${STATE}/out/up-${environment}.log" 2>&1) &
    pids+=($!)
  done
  local failed=0 pid
  for pid in "${pids[@]}"; do
    wait "${pid}" || failed=1
  done
  if ((failed)); then
    for environment in staging prod; do
      echo "--- up ${environment}"
      cat "${STATE}/out/up-${environment}.log"
      dc "${environment}" logs --no-color --tail 60 2>&1
    done
    die "un entorno no quedó listo"
  fi

  log "SMTP y registro de prueba"
  (dc_mailpit up -d --wait --wait-timeout 60 > "${STATE}/out/up-mailpit.log" 2>&1) &
  local mail_pid=$!
  (dc_registry up -d --wait --wait-timeout 60 > "${STATE}/out/up-registry.log" 2>&1) &
  local registry_pid=$!
  wait "${mail_pid}" || {
    cat "${STATE}/out/up-mailpit.log"
    die "Mailpit no arrancó"
  }
  wait "${registry_pid}" || {
    cat "${STATE}/out/up-registry.log"
    die "el registro de pruebas no arrancó"
  }
  # Los dos sitios de OpsWatch en el Caddy del servidor, con el script que los instala en producción
  log "Sitios de OpsWatch en Caddy (caddy-site.sh)"
  OPSWATCH_PROD_DOMAIN=${PROD_HOST} OPSWATCH_STAGING_DOMAIN=${STAGING_HOST} bash "${PREFIX_BIN}/caddy-site.sh" install \
    > "${STATE}/out/caddy-site.log" 2>&1 || {
    cat "${STATE}/out/caddy-site.log"
    die "caddy-site.sh install falló"
  }
  # La CA interna de Caddy: con ella los checks verifican el certificado en vez de ignorarlo
  wait_for 30 cp "${CADDY_ROOT}" "${STATE}/caddy-root.crt" || die "Caddy no creó su CA interna"
  for environment in prod staging; do
    # shellcheck disable=SC2154  # CADDY_CA lo define env.sh
    wait_for 30 curl -fsS --cacert "${CADDY_CA}" --resolve "$(host_of "${environment}"):443:127.0.0.1" \
      "https://$(host_of "${environment}")/actuator/health/readiness" || {
      explain_unready "${environment}"
      die "${environment} no responde su readiness a través de Caddy"
    }
  done
  log "Listo: dos entornos detrás del Caddy del sistema"
}

# ---------------------------------------------------------------- checks

is_alone() {
  grep -qE '^# deploy-check: alone[[:space:]]*$' < <(head -n 15 "$1")
}

run_check() {
  local file=$1 name start
  name=$(basename "${file}" .sh)
  start=${SECONDS}
  bash "${file}" > "${STATE}/out/${name}.log" 2>&1
  echo "$?" > "${STATE}/out/${name}.rc"
  echo "$((SECONDS - start))" > "${STATE}/out/${name}.secs"
}

checks() {
  [[ -f ${STATE}/env.sh ]] || die "no hay pila levantada: ejecuta \`$0 up\`"
  local file name parallel=() alone=() pids=()
  for file in "${TESTDIR}"/checks/*.sh; do
    [[ -e ${file} ]] || continue
    # Con nombres en la línea de órdenes, solo esos
    if ((${#only[@]} > 0)) && [[ " ${only[*]} " != *" $(basename "${file}" .sh) "* ]]; then
      continue
    fi
    if is_alone "${file}"; then
      alone+=("${file}")
    else
      parallel+=("${file}")
    fi
  done
  log "Checks: ${#parallel[@]} a la vez y ${#alone[@]} solos"
  rm -f "${STATE}"/out/*.rc
  for file in "${parallel[@]}"; do
    run_check "${file}" &
    pids+=($!)
  done
  local pid
  for pid in "${pids[@]}"; do
    wait "${pid}"
  done
  for file in "${alone[@]}"; do
    run_check "${file}"
  done

  local failed=0 result
  echo
  echo "Resumen"
  for file in "${parallel[@]}" "${alone[@]}"; do
    name=$(basename "${file}" .sh)
    result=$(< "${STATE}/out/${name}.rc")
    if [[ ${result} -eq 0 ]]; then
      printf '  PASS  %-12s %ss\n' "${name}" "$(< "${STATE}/out/${name}.secs")"
    else
      printf '  FAIL  %-12s %ss\n' "${name}" "$(< "${STATE}/out/${name}.secs")"
      failed=1
    fi
  done
  echo
  for file in "${parallel[@]}" "${alone[@]}"; do
    name=$(basename "${file}" .sh)
    if [[ $(< "${STATE}/out/${name}.rc") -ne 0 ]]; then
      echo "----- ${name}"
      cat "${STATE}/out/${name}.log"
    fi
  done
  if ((failed)); then
    save_logs
  fi
  return "${failed}"
}

# Los logs de los servicios, junto a la salida de los checks, para el artefacto del workflow
save_logs() {
  # shellcheck source=deploy/test/lib.sh
  source "${TESTDIR}/lib.sh"
  mkdir -p "${STATE}/out/logs"
  local environment
  for environment in prod staging; do
    dc "${environment}" logs --no-color > "${STATE}/out/logs/${environment}.log" 2>&1
  done
  journalctl -u caddy --no-pager > "${STATE}/out/logs/caddy.log" 2>&1
  journalctl -t opswatch-supervise --no-pager > "${STATE}/out/logs/supervise.log" 2>&1
  dc_mailpit logs --no-color > "${STATE}/out/logs/mailpit.log" 2>&1
  dc_registry logs --no-color > "${STATE}/out/logs/registry.log" 2>&1
  echo "Logs de los servicios en ${STATE}/out/logs"
}

# Lo que el workflow sube como artefacto, antes de que `down` borre el estado. También cuando falla `up`: sin esto, un fallo
# del arranque no dejaba nada que mirar
keep_output() {
  [[ -n ${DEPLOY_TEST_OUT:-} && -f ${STATE}/env.sh ]] || return 0
  # shellcheck disable=SC1091  # Lo escribe `up`
  source "${STATE}/env.sh"
  [[ -d ${STATE}/out/logs ]] || save_logs > /dev/null 2>&1
  mkdir -p "${DEPLOY_TEST_OUT}"
  cp -R "${STATE}/out/." "${DEPLOY_TEST_OUT}/"
}

on_exit() {
  local status=$?
  ((status == 0)) || keep_output
  down
}

# ---------------------------------------------------------------- principal

case ${mode} in
  up)
    check_requirements
    up || exit 1
    ;;
  checks)
    checks
    exit $?
    ;;
  down)
    down
    ;;
  all)
    check_requirements
    # Siempre limpia lo suyo (el trap va después de comprobar los requisitos: si ya había otra prueba, no se toca), también
    # con Ctrl+C o si `up` se queda a medias. Con --keep se conserva, y también el directorio de salida
    if ((keep)); then
      trap 'exit 130' INT TERM
    else
      trap 'on_exit' EXIT
      trap 'exit 130' INT TERM
    fi
    up || exit 1
    checks
    exit $?
    ;;
esac
