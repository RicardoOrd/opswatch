#!/usr/bin/env bash
# deploy-check: alone
# Copias de seguridad cifradas y restauración probada (OW-058, R-17): copia con escrituras en marcha, subida, descarga y
# restauración con los mismos datos; el objeto subido solo lo abre una de las dos claves; una copia cortada o alterada hace
# fallar la prueba de restauración y avisa; retención de 7, 4 y 5; una subida fallida no borra nada; las unidades de systemd.
#
# Restaura sobre staging (para su aplicación y vuelve a arrancarla), por eso corre solo y al final. El remoto es un
# directorio local de rclone y los avisos van a un servidor HTTP de python3 que los apunta (deploy/test/ping-server.py).
# Un `a && ok || bad` es seguro: ok y bad solo hacen echo y siempre salen con 0
# Los checks llaman a sus funciones por trap, en segundo plano o con wait_for (SC2317), miran el código de salida después de
# redirigir la salida a un fichero (SC2181) y listan nombres de copia con formato fijo (SC2012, SC2094, SC2143)
# shellcheck disable=SC2015,SC2317,SC2181,SC2012,SC2094,SC2143
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

W=${STATE}/backup-check
BIN=${PREFIX}/bin
TOOLS=${W}/tools
UNIT_DIR=/run/systemd/system
mkdir -p "${W}/out"
: > "${W}/pings.log"
# Mismo texto que el principio de un volcado de PostgreSQL en formato custom, partido para que este fichero no lo contenga
MAGIC='PGD''MP'
MARKER="MARCA-$(openssl rand -hex 8)"

export OPSWATCH_TOOLS_DIR=${TOOLS}
export PATH="${TOOLS}:${PATH}"

server_pid=""
writer_pid=""
watcher_pid=""
bg_pids=()

cleanup() {
  [[ -z ${watcher_pid} ]] || { touch "${W}/watch.stop"; kill "${watcher_pid}" 2> /dev/null; }
  [[ -z ${writer_pid} ]] || kill "${writer_pid}" 2> /dev/null
  [[ -z ${server_pid} ]] || kill "${server_pid}" 2> /dev/null
  rm -rf "${UNIT_DIR}/opswatch-backup@.service" "${UNIT_DIR}/opswatch-backup@staging.service.d" \
    "${UNIT_DIR}/opswatch-disk-check.service" "${UNIT_DIR}/opswatch-disk-check.service.d"
  systemctl daemon-reload > /dev/null 2>&1
  docker ps -aq --filter "label=opswatch.restore-check=staging" | xargs -r docker rm -f -v > /dev/null 2>&1
}
trap cleanup EXIT

# ------------------------------------------------------------------ servidor de avisos y herramientas

check_begin "Avisos y herramientas"
python3 "${TESTDIR}/ping-server.py" "${W}/pings.log" "${W}/port" &
server_pid=$!
wait_for 15 test -s "${W}/port" || { bad "el servidor de avisos no arrancó"; finish; }
PORT=$(< "${W}/port")
hc() { echo "http://127.0.0.1:${PORT}/hc/$1"; }
mark() { wc -l < "${W}/pings.log" | tr -d ' '; }
# Los avisos de /hc/<nombre> desde una marca: «start ok», «start fail»…
pings_since() {
  tail -n +"$(($1 + 1))" "${W}/pings.log" | awk -v p="/hc/$2" '
    $2 == p { printf "ok " } $2 == p "/start" { printf "start " } $2 == p "/fail" { printf "fail " }' | sed 's/ $//'
}
fail_body_since() {
  tail -n +"$(($1 + 1))" "${W}/pings.log" | awk -v p="/hc/$2/fail" '$2 == p { $1 = ""; $2 = ""; print }'
}

# La descarga de las herramientas y la prueba de la suma, a la vez
(
  bash "${BIN}/install-tools.sh" "${TOOLS}" > "${W}/out/tools.log" 2>&1
  echo $? > "${W}/out/tools.rc"
) &
bad_mirror_pid=""
(
  OPSWATCH_TOOLS_MIRROR="http://127.0.0.1:${PORT}/mirror" bash "${BIN}/install-tools.sh" "${W}/tools-bad" > "${W}/out/tools-bad.log" 2>&1
  echo $? > "${W}/out/tools-bad.rc"
) &
bad_mirror_pid=$!
wait_for 240 test -s "${W}/out/tools.rc" || bad "install-tools.sh no terminó"
wait "${bad_mirror_pid}" 2> /dev/null

[[ $(< "${W}/out/tools.rc") == 0 ]] && ok "install-tools.sh instala age y rclone" || { bad "install-tools.sh falló: $(< "${W}/out/tools.log")"; finish; }
[[ $("${TOOLS}/age" --version) == v1.4.0 ]] && ok "age 1.4.0" || bad "age no es la 1.4.0"
[[ $("${TOOLS}/rclone" version | head -n 1) == "rclone v1.76.1" ]] && ok "rclone 1.76.1" || bad "rclone no es la 1.76.1"
[[ -x ${TOOLS}/age-keygen ]] && ok "age-keygen instalado" || bad "falta age-keygen"
bash "${BIN}/install-tools.sh" "${TOOLS}" 2>&1 | grep -q '^Sin cambios' && ok "una segunda ejecución no descarga nada" || bad "install-tools.sh no es idempotente"
[[ $(< "${W}/out/tools-bad.rc") != 0 ]] && grep -q 'no coincide' "${W}/out/tools-bad.log" \
  && ok "con una suma que no coincide, falla" || bad "install-tools.sh aceptó un fichero con otra suma"
[[ ! -e ${W}/tools-bad ]] && ok "y no instala nada (ni crea el directorio)" || bad "install-tools.sh dejó algo tras una suma incorrecta"

# ------------------------------------------------------------------ claves, configuración y datos

check_begin "Claves y configuración"
for name in server ricardo stranger; do
  age-keygen -pq=false -o "${W}/${name}.key" > /dev/null 2>&1
done
age-keygen -o "${W}/pq.key" > /dev/null 2>&1
pub() { age-keygen -y "${W}/$1.key"; }
SERVER_PUB=$(pub server)
RICARDO_PUB=$(pub ricardo)
STRANGER_PUB=$(pub stranger)
PQ_PUB=$(pub pq)
install -m 0400 -o 0 -g 0 "${W}/server.key" "${ETC}/backup.agekey"

# write_config <directorio> <remoto> <destinatarios> [líneas extra…]: un backup.env 0400 y la clave del servidor al lado
write_config() {
  local dir=$1 remote=$2 recipients=$3
  shift 3
  install -d -m 0755 "${dir}"
  {
    echo "BACKUP_REMOTE=\"${remote}\""
    echo 'RCLONE_CONFIG_BKT_TYPE="local"'
    echo 'RCLONE_CONFIG_BROKEN_TYPE="s3"'
    echo 'RCLONE_CONFIG_BROKEN_PROVIDER="Other"'
    echo 'RCLONE_CONFIG_BROKEN_ENDPOINT="http://127.0.0.1:9"'
    echo 'RCLONE_CONFIG_BROKEN_ACCESS_KEY_ID="a"'
    echo 'RCLONE_CONFIG_BROKEN_SECRET_ACCESS_KEY="b"'
    echo 'RCLONE_CONFIG_BROKEN_NO_CHECK_BUCKET="true"'
    echo 'RCLONE_RETRIES="1"'
    echo 'RCLONE_LOW_LEVEL_RETRIES="1"'
    echo "BACKUP_AGE_RECIPIENTS=\"${recipients}\""
    echo "HC_BACKUP_URL=\"$(hc backup)\""
    echo "HC_RESTORE_CHECK_URL=\"$(hc restore)\""
    echo "HC_DISK_URL=\"$(hc disk)\""
    (($# == 0)) || printf '%s\n' "$@"
  } > "${dir}/backup.env"
  chown 0:0 "${dir}/backup.env"
  chmod 0400 "${dir}/backup.env"
  install -m 0400 -o 0 -g 0 "${W}/server.key" "${dir}/backup.agekey"
}
REMOTE=${W}/remote
write_config "${ETC}" "bkt:${REMOTE}" "${SERVER_PUB} ${RICARDO_PUB}"
[[ -f ${ETC}/backup.env && $(stat -c %a "${ETC}/backup.env") == 400 ]] && ok "backup.env 0400 de root, con las dos claves públicas" || bad "backup.env no quedó 0400"
[[ ${SERVER_PUB} != "${RICARDO_PUB}" ]] && ok "la clave del servidor y la de Ricardo son distintas" || bad "las dos claves son iguales"

# Los trabajos sin relación con staging, a la vez que el resto: cada uno en su directorio de configuración
bg() {
  local name=$1
  ( "$2" > "${W}/out/bg-${name}.out" 2>&1 ) &
  bg_pids+=($!)
}

cfg_one_recipient() {
  check_begin "Menos de dos destinatarios: los scripts se niegan"
  local d=${W}/etc-uno m
  write_config "${d}" "bkt:${W}/remote-uno" "${SERVER_PUB}" 'HC_BACKUP_URL="'"$(hc uno)"'"'
  m=$(mark)
  OPSWATCH_ETC="${d}" bash "${BIN}/backup.sh" staging daily > "${W}/out/uno.log" 2>&1
  local rc=$?
  [[ ${rc} -ne 0 ]] && grep -q 'al menos dos claves' "${W}/out/uno.log" && ok "backup.sh se niega con una sola clave" || bad "backup.sh siguió con una sola clave (rc ${rc})"
  [[ ! -e ${W}/remote-uno ]] && ok "no subió nada" || bad "subió algo con una sola clave"
  [[ $(pings_since "${m}" uno) == fail ]] && ok "y avisó a /fail (sin start: la configuración se valida antes)" || bad "no avisó a /fail: «$(pings_since "${m}" uno)»"
  OPSWATCH_ETC="${d}" bash "${BIN}/restore.sh" staging latest > "${W}/out/uno-restore.log" 2>&1
  [[ $? -ne 0 ]] && grep -q 'al menos dos claves' "${W}/out/uno-restore.log" && ok "restore.sh también se niega" || bad "restore.sh siguió con una sola clave"
  OPSWATCH_ETC="${d}" bash "${BIN}/restore-check.sh" staging > "${W}/out/uno-restore-check.log" 2>&1
  [[ $? -ne 0 ]] && grep -q 'al menos dos claves' "${W}/out/uno-restore-check.log" && ok "restore-check.sh también se niega" || bad "restore-check.sh siguió con una sola clave"
}

cfg_mixed() {
  check_begin "Claves poscuánticas y clásicas mezcladas"
  write_config "${W}/etc-mezcla" "bkt:${W}/remote-mezcla" "${SERVER_PUB} ${PQ_PUB}"
  OPSWATCH_ETC="${W}/etc-mezcla" bash "${BIN}/backup.sh" staging daily > "${W}/out/mezcla.log" 2>&1
  [[ $? -ne 0 ]] && grep -q 'mezcla' "${W}/out/mezcla.log" && ok "age no admite la mezcla y el script lo dice antes de empezar" || bad "se aceptó una mezcla de familias de claves"
}

cfg_key_not_recipient() {
  check_begin "La clave del servidor tiene que estar entre los destinatarios"
  write_config "${W}/etc-ajena" "bkt:${W}/remote-ajena" "${RICARDO_PUB} ${STRANGER_PUB}"
  OPSWATCH_ETC="${W}/etc-ajena" bash "${BIN}/backup.sh" staging daily > "${W}/out/ajena.log" 2>&1
  [[ $? -ne 0 ]] && grep -q 'no está entre los destinatarios' "${W}/out/ajena.log" \
    && ok "una copia que el servidor no podría abrir no se hace" || bad "backup.sh aceptó una clave de servidor que no es destinataria"
}

cfg_permissions() {
  check_begin "backup.env legible por otros: se niega"
  write_config "${W}/etc-permisos" "bkt:${W}/remote-permisos" "${SERVER_PUB} ${RICARDO_PUB}"
  chmod 0644 "${W}/etc-permisos/backup.env"
  OPSWATCH_ETC="${W}/etc-permisos" bash "${BIN}/backup.sh" staging daily > "${W}/out/permisos.log" 2>&1
  [[ $? -ne 0 ]] && grep -q 'debe ser de root y 0400' "${W}/out/permisos.log" && ok "backup.env 0644 no se acepta" || bad "backup.sh aceptó un backup.env legible por todos"
  OPSWATCH_ETC="${W}/etc-no-existe" bash "${BIN}/backup.sh" staging daily > "${W}/out/sinconfig.log" 2>&1
  [[ $? -ne 0 ]] && grep -q 'falta .*backup.env' "${W}/out/sinconfig.log" && ok "sin backup.env tampoco sigue" || bad "backup.sh siguió sin backup.env"
}

cfg_disk_and_pings() {
  check_begin "disk-check.sh y los avisos"
  local d m rc
  # Sin URL: funciona y lo dice
  d=${W}/etc-disco-sinurl
  write_config "${d}" "bkt:${W}/remote-disco" "${SERVER_PUB} ${RICARDO_PUB}" 'HC_DISK_URL=""'
  OPSWATCH_ETC="${d}" bash "${BIN}/disk-check.sh" > "${W}/out/disco-sinurl.log" 2>&1
  rc=$?
  [[ ${rc} -eq 0 ]] && grep -q 'Sin URL de aviso' "${W}/out/disco-sinurl.log" && ok "sin URL de aviso funciona y lo dice" || bad "disk-check.sh sin URL: rc ${rc}"
  # Un aviso que no sale no hace fallar un trabajo que fue bien, y la URL no queda en el registro
  d=${W}/etc-disco-caido
  write_config "${d}" "bkt:${W}/remote-disco" "${SERVER_PUB} ${RICARDO_PUB}" 'HC_DISK_URL="http://127.0.0.1:9/secreto-del-aviso"' 'BACKUP_DISK_THRESHOLD="100"'
  OPSWATCH_ETC="${d}" bash "${BIN}/disk-check.sh" > "${W}/out/disco-caido.log" 2>&1
  rc=$?
  [[ ${rc} -eq 0 ]] && grep -q 'no se pudo enviar el aviso' "${W}/out/disco-caido.log" && ok "un aviso que no sale no hace fallar y queda en el registro" || bad "disk-check.sh con el vigilante caído: rc ${rc}"
  ! grep -q 'secreto-del-aviso' "${W}/out/disco-caido.log" && ok "la URL del aviso no aparece en el registro" || bad "la URL del aviso aparece en el registro"
  # En verde y en rojo
  d=${W}/etc-disco-ok
  write_config "${d}" "bkt:${W}/remote-disco" "${SERVER_PUB} ${RICARDO_PUB}" 'BACKUP_DISK_THRESHOLD="100"'
  m=$(mark)
  OPSWATCH_ETC="${d}" bash "${BIN}/disk-check.sh" > "${W}/out/disco-ok.log" 2>&1
  [[ $? -eq 0 && $(pings_since "${m}" disk) == "start ok" ]] && ok "con espacio de sobra: sale bien y avisa a start y ok" || bad "disk-check.sh con espacio: «$(pings_since "${m}" disk)»"
  d=${W}/etc-disco-lleno
  write_config "${d}" "bkt:${W}/remote-disco" "${SERVER_PUB} ${RICARDO_PUB}" 'BACKUP_DISK_THRESHOLD="1"'
  m=$(mark)
  OPSWATCH_ETC="${d}" bash "${BIN}/disk-check.sh" > "${W}/out/disco-lleno.log" 2>&1
  rc=$?
  [[ ${rc} -ne 0 && $(pings_since "${m}" disk) == "start fail" ]] && fail_body_since "${m}" disk | grep -q 'disco por encima del 1 %' \
    && ok "con el umbral al 1 %: falla y avisa a /fail con el motivo" || bad "disk-check.sh con el umbral al 1 %: rc ${rc}, «$(pings_since "${m}" disk)»"
  # Rojo por las otras dos rutas: el directorio de las copias que no existe no es un fallo, y OPSWATCH_BACKUPS sí se respeta
  OPSWATCH_ETC="${d}" OPSWATCH_BACKUPS="${W}/no-hay-copias" bash "${BIN}/disk-check.sh" > "${W}/out/disco-sincopias.log" 2>&1
  grep -q 'no existe .*no-hay-copias' "${W}/out/disco-sincopias.log" && ok "respeta OPSWATCH_BACKUPS" || bad "disk-check.sh no respeta OPSWATCH_BACKUPS"
}

bg uno cfg_one_recipient
bg mezcla cfg_mixed
bg ajena cfg_key_not_recipient
bg permisos cfg_permissions
bg disco cfg_disk_and_pings

# Datos propios de la prueba en staging: contenido variado (tildes, saltos de línea, bytes, JSON, fechas) y una tabla donde
# escribe una sesión mientras se hace la copia
check_begin "Datos de prueba en staging"
pg=$(docker ps -q --filter "label=com.docker.compose.project=opswatch-staging" --filter "label=com.docker.compose.service=postgres")
app=$(docker ps -q --filter "label=com.docker.compose.project=opswatch-staging" --filter "label=com.docker.compose.service=app")
[[ -n ${pg} && -n ${app} ]] && ok "staging está en marcha (PostgreSQL y aplicación)" || { bad "staging no está en marcha"; finish; }
sql() { docker exec -i "${pg}" psql -X -q -At -v ON_ERROR_STOP=1 -U opswatch -d "${DB:-opswatch}" "$@"; }
sql > /dev/null << SQL
CREATE TABLE backup_probe (id int PRIMARY KEY, texto text, datos bytea, doc jsonb, momento timestamptz);
INSERT INTO backup_probe
SELECT i, 'Ñandú ' || i || ' ✓ ' || md5(i::text) || E'\n"comillas" y \\ barras', decode(md5(i::text), 'hex'),
       jsonb_build_object('i', i, 'ñ', 'á'), timestamptz '2026-01-01 00:00:00+00' + i * interval '1 minute'
FROM generate_series(1, 3000) i;
INSERT INTO backup_probe VALUES (0, '${MARKER}', '\\xdeadbeef', '{}', now());
CREATE TABLE backup_writes (id bigserial PRIMARY KEY, payload text);
SQL
[[ $(sql -c 'SELECT count(*) FROM backup_probe') == 3001 ]] && ok "3 001 filas de prueba" || bad "no se crearon las filas de prueba"

table_hash() { # <base> <tabla> [condición]
  DB=$1 sql -c "SELECT md5(coalesce(string_agg(t::text, E'\n' ORDER BY t::text), '')) FROM $2 t ${3:+WHERE $3}"
}
latest_flyway() { DB=$1 sql -c 'SELECT version FROM flyway_schema_history WHERE success ORDER BY installed_rank DESC LIMIT 1'; }
PROBE_HASH=$(table_hash opswatch backup_probe)
FLYWAY_BEFORE=$(latest_flyway opswatch)
FLYWAY_ROWS=$(sql -c 'SELECT count(*) FROM flyway_schema_history')

# ------------------------------------------------------------------ la copia, con escrituras en marcha

check_begin "Copia diaria con escrituras durante el volcado"
touch "${W}/ref"
# Vigila que ningún volcado en claro toque el disco: el principio de un volcado de PostgreSQL o el texto de prueba
(
  while [[ ! -e ${W}/watch.stop ]]; do
    find /tmp /var/tmp /dev/shm "${OPSWATCH_BACKUPS}" -xdev -type f -newer "${W}/ref" ! -path "${W}/*" ! -path "${STATE}/out/*" \
      -size -200M -print0 2> /dev/null | xargs -0 -r grep -la -e "${MAGIC}" -e "${MARKER}" 2> /dev/null >> "${W}/plain-found.txt"
    sleep 0.05
  done
) &
watcher_pid=$!
docker exec -e PGAPPNAME=backup_writer "${pg}" psql -X -q -U opswatch -d opswatch \
  -c "DO \$\$ BEGIN FOR i IN 1..6000 LOOP INSERT INTO backup_writes(payload) VALUES ('w' || i || md5(i::text)); COMMIT; PERFORM pg_sleep(0.005); END LOOP; END \$\$" \
  > /dev/null 2>&1 &
writer_pid=$!
wait_for 30 bash -c "[[ \$(docker exec ${pg} psql -X -At -U opswatch -d opswatch -c 'SELECT count(*) FROM backup_writes') -ge 100 ]]" \
  && ok "una sesión escribe en la base mientras se copia" || bad "la sesión de escritura no arrancó"

m=$(mark)
bash "${BIN}/backup.sh" staging daily > "${W}/out/backup1.log" 2>&1
RC=$?
stop_writer() {
  docker exec "${pg}" psql -X -q -At -U opswatch -d opswatch \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'backup_writer'" > /dev/null 2>&1
  wait "${writer_pid}" 2> /dev/null
  writer_pid=""
}
stop_writer
[[ ${RC} -eq 0 ]] && ok "backup.sh staging daily termina bien" || { bad "backup.sh falló: $(tail -n 15 "${W}/out/backup1.log")"; finish; }
[[ $(pings_since "${m}" backup) == "start ok" ]] && ok "avisó a start y a ok, en ese orden" || bad "avisos de la copia: «$(pings_since "${m}" backup)»"
! grep -q '/hc/' "${W}/out/backup1.log" && ok "la URL del aviso no está en el registro" || bad "la URL del aviso aparece en el registro de la copia"
STEM1=$(ls "${OPSWATCH_BACKUPS}/staging/daily" | sed -n 's/^\(.*\)\.dump\.age$/\1/p' | head -n 1)
LOCAL=${OPSWATCH_BACKUPS}/staging/daily
REMOTE_ENV=${REMOTE}/staging
[[ -n ${STEM1} && -s ${LOCAL}/${STEM1}.dump.age && -s ${LOCAL}/${STEM1}.json.age ]] && ok "copia local ${STEM1}: volcado y manifiesto" || bad "falta la copia local"
for ext in dump json; do
  cmp -s "${LOCAL}/${STEM1}.${ext}.age" "${REMOTE_ENV}/daily/${STEM1}.${ext}.age" && ok "subida: .${ext}.age es idéntico en el remoto" || bad "subida: .${ext}.age difiere del local"
  cmp -s "${LOCAL}/${STEM1}.${ext}.age" "${REMOTE_ENV}/weekly/${STEM1}.${ext}.age" && ok "la primera copia de la semana va también a weekly (.${ext}.age)" || bad "weekly no tiene .${ext}.age"
done
[[ $(stat -c %a "${LOCAL}") == 700 && $(stat -c %a "${LOCAL}/${STEM1}.dump.age") == 600 ]] && ok "directorio 0700 y ficheros 0600" || bad "permisos de las copias locales"
[[ -z $(find "${OPSWATCH_BACKUPS}/staging" -type f ! -name '*.age' ! -name '.*.lock') ]] && ok "en disco solo hay ficheros .age (y el candado)" || bad "hay otros ficheros en las copias locales"

# El manifiesto, abierto con cada clave
MANIFEST=$(age -d -i "${W}/server.key" "${REMOTE_ENV}/daily/${STEM1}.json.age" 2> /dev/null)
[[ -n ${MANIFEST} && $(age -d -i "${W}/ricardo.key" "${REMOTE_ENV}/daily/${STEM1}.json.age" 2> /dev/null) == "${MANIFEST}" ]] \
  && ok "el manifiesto se abre con la clave del servidor y con la de Ricardo, y es el mismo" || bad "el manifiesto no se abre con las dos claves"
mget() { jq -r "$1" <<< "${MANIFEST}"; }
[[ $(mget .flyway_version) == "${FLYWAY_BEFORE}" ]] && ok "manifiesto: última versión de Flyway (${FLYWAY_BEFORE})" || bad "manifiesto: Flyway $(mget .flyway_version), debería ser ${FLYWAY_BEFORE}"
[[ $(mget '.tables["public.backup_probe"]') == 3001 && $(mget '.tables["public.flyway_schema_history"]') == "${FLYWAY_ROWS}" ]] \
  && ok "manifiesto: recuento exacto de filas por tabla" || bad "manifiesto: recuentos distintos"
[[ $(mget .dump_sha256) == "$(sha256sum "${REMOTE_ENV}/daily/${STEM1}.dump.age" | cut -d' ' -f1)" ]] && ok "manifiesto: SHA-256 del volcado cifrado" || bad "manifiesto: SHA-256 distinto"
[[ -n $(mget .app_digest) && $(mget .app_digest) != desconocido && $(mget .environment) == staging && $(mget .kind) == daily ]] \
  && ok "manifiesto: digest de la imagen desplegada, entorno y clase" || bad "manifiesto: faltan el digest, el entorno o la clase"
SNAP_WRITES=$(mget '.tables["public.backup_writes"]')
LIVE_WRITES=$(sql -c 'SELECT count(*) FROM backup_writes')
((SNAP_WRITES >= 100 && LIVE_WRITES > SNAP_WRITES)) && ok "hubo escrituras después del snapshot (${SNAP_WRITES} en la copia, ${LIVE_WRITES} en vivo)" \
  || bad "no se probó la copia con escrituras en marcha (${SNAP_WRITES} en la copia, ${LIVE_WRITES} en vivo)"

check_begin "Quién abre el objeto subido"
obj=${REMOTE_ENV}/daily/${STEM1}.dump.age
age -d "${obj}" > /dev/null 2>&1 && bad "se abre sin ninguna clave" || ok "sin clave no se abre"
age -d -i "${W}/stranger.key" "${obj}" > /dev/null 2>&1 && bad "se abre con una clave ajena" || ok "con una clave ajena no se abre"
server_sum=$(age -d -i "${W}/server.key" "${obj}" 2> /dev/null | sha256sum | cut -d' ' -f1)
ricardo_sum=$(age -d -i "${W}/ricardo.key" "${obj}" 2> /dev/null | sha256sum | cut -d' ' -f1)
[[ ${server_sum} == "${ricardo_sum}" && ${server_sum} != e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 ]] \
  && ok "con la clave del servidor y con la de Ricardo sale lo mismo" || bad "las dos claves no abren lo mismo"
[[ $(age -d -i "${W}/ricardo.key" "${obj}" 2> /dev/null | head -c 5) == "${MAGIC}" ]] && ok "por dentro es un volcado de PostgreSQL" || bad "el contenido no es un volcado"
[[ $(head -c 21 "${obj}") == age-encryption.org/v1 ]] && ok "el objeto empieza como un fichero de age" || bad "el objeto no es un fichero de age"

# ------------------------------------------------------------------ segunda copia y prueba de restauración

check_begin "restore-check.sh con la última copia diaria"
bash "${BIN}/backup.sh" staging daily > "${W}/out/backup2.log" 2>&1 && ok "segunda copia diaria" || bad "la segunda copia falló: $(tail -n 8 "${W}/out/backup2.log")"
STEM2=$(ls "${LOCAL}" | sed -n 's/^\(.*\)\.dump\.age$/\1/p' | sort | tail -n 1)
[[ ${STEM2} > "${STEM1}" ]] && ok "la segunda copia (${STEM2}) es posterior a la primera" || bad "los nombres no están en orden"
[[ ! -e ${REMOTE_ENV}/weekly/${STEM2}.dump.age ]] && ok "la segunda de la semana no va a weekly" || bad "la segunda copia de la semana fue a weekly"

restore_check() { # restore_check <log>: deja RC y las marcas de avisos de esa ejecución
  PM=$(mark)
  bash "${BIN}/restore-check.sh" staging > "$1" 2>&1
  RC=$?
}
restore_check "${W}/out/rc-ok.log"
[[ ${RC} -eq 0 && $(pings_since "${PM}" restore) == "start ok" ]] && ok "una copia buena pasa y avisa a ok" || bad "restore-check.sh con una copia buena: rc ${RC}, «$(pings_since "${PM}" restore)»: $(tail -n 5 "${W}/out/rc-ok.log")"
grep -q "daily/${STEM2}" "${W}/out/rc-ok.log" && ok "usó la última copia (${STEM2})" || bad "no usó la última copia"
[[ -z $(docker ps -aq --filter "label=opswatch.restore-check=staging") ]] && ok "el PostgreSQL desechable ya no existe" || bad "quedó un contenedor desechable"
[[ -z $(find "${OPSWATCH_BACKUPS}/staging" -maxdepth 1 -type d -name '.restore*') ]] && ok "y no quedó nada descargado" || bad "quedó un directorio de descarga"

check_begin "restore-check.sh con copias malas"
obj2=${REMOTE_ENV}/daily/${STEM2}.dump.age
cp -p "${obj2}" "${W}/dump2.good"
cp -p "${REMOTE_ENV}/daily/${STEM2}.json.age" "${W}/json2.good"
size=$(stat -c %s "${obj2}")
head -c $((size - 4096)) "${W}/dump2.good" > "${obj2}"
restore_check "${W}/out/rc-cortada.log"
[[ ${RC} -ne 0 && $(pings_since "${PM}" restore) == "start fail" ]] && fail_body_since "${PM}" restore | grep -q 'cortada o alterada' \
  && ok "una copia cortada falla y avisa a /fail" || bad "copia cortada: rc ${RC}, «$(pings_since "${PM}" restore)»"
cp -p "${W}/dump2.good" "${obj2}"
# Un byte cambiado a la mitad: la suma del manifiesto ya no coincide
printf '\x00' | dd of="${obj2}" bs=1 seek=$((size / 2)) conv=notrunc 2> /dev/null
restore_check "${W}/out/rc-alterada.log"
[[ ${RC} -ne 0 && $(pings_since "${PM}" restore) == "start fail" ]] && ok "una copia alterada falla y avisa a /fail" || bad "copia alterada: rc ${RC}, «$(pings_since "${PM}" restore)»"
# Alterada y con la suma al día: age la rechaza al descifrar (el cifrado autentica), y la prueba falla igualmente
cp -p "${W}/dump2.good" "${obj2}"
rm -f "${REMOTE_ENV}/daily/${STEM2}.json.age"
restore_check "${W}/out/rc-sinmanifiesto.log"
[[ ${RC} -eq 0 ]] && grep -q "daily/${STEM1}" "${W}/out/rc-sinmanifiesto.log" && ! grep -q "daily/${STEM2}" "${W}/out/rc-sinmanifiesto.log" \
  && ok "una copia sin manifiesto se ignora: usa la anterior (${STEM1})" || bad "copia sin manifiesto: rc ${RC}: $(tail -n 4 "${W}/out/rc-sinmanifiesto.log")"
cp -p "${W}/json2.good" "${REMOTE_ENV}/daily/${STEM2}.json.age"
restore_check "${W}/out/rc-vuelta.log"
[[ ${RC} -eq 0 ]] && ok "con la copia restablecida vuelve a pasar" || bad "restore-check.sh no se recuperó"
# Más de 48 horas sin copia nueva: se renombran las dos, con la fecha de hace tres días
old_a=$(date -u -d '-3 days' +%Y%m%dT%H%M%SZ)
old_b=$(date -u -d '-3 days +1 min' +%Y%m%dT%H%M%SZ)
for ext in dump json; do
  mv "${REMOTE_ENV}/daily/${STEM1}.${ext}.age" "${REMOTE_ENV}/daily/${old_a}.${ext}.age"
  mv "${REMOTE_ENV}/daily/${STEM2}.${ext}.age" "${REMOTE_ENV}/daily/${old_b}.${ext}.age"
done
restore_check "${W}/out/rc-vieja.log"
[[ ${RC} -ne 0 && $(pings_since "${PM}" restore) == "start fail" ]] && fail_body_since "${PM}" restore | grep -q 'más de 48 h' \
  && ok "con la última copia de hace tres días falla y avisa" || bad "copia vieja: rc ${RC}, «$(pings_since "${PM}" restore)»"
for ext in dump json; do
  mv "${REMOTE_ENV}/daily/${old_a}.${ext}.age" "${REMOTE_ENV}/daily/${STEM1}.${ext}.age"
  mv "${REMOTE_ENV}/daily/${old_b}.${ext}.age" "${REMOTE_ENV}/daily/${STEM2}.${ext}.age"
done
# Sin copias en el remoto
mv "${REMOTE_ENV}/daily" "${REMOTE_ENV}/daily.apartada"
restore_check "${W}/out/rc-vacio.log"
[[ ${RC} -ne 0 && $(pings_since "${PM}" restore) == "start fail" ]] && ok "sin ninguna copia falla y avisa" || bad "remoto sin copias: rc ${RC}"
mv "${REMOTE_ENV}/daily.apartada" "${REMOTE_ENV}/daily"
[[ -z $(docker ps -aq --filter "label=opswatch.restore-check=staging") ]] && ok "ninguna de estas ejecuciones dejó un contenedor" || bad "una ejecución fallida dejó un contenedor desechable"

# ------------------------------------------------------------------ retención

check_begin "Retención: 7 diarias, 4 semanales y 5 de predeploy"
fake() { # fake <clase> <fecha AAAAMMDD> [solo-volcado]: un par de ficheros con nombre de copia, en local y en el remoto
  local kind=$1 stem=$2T030000Z dir
  for dir in "${OPSWATCH_BACKUPS}/staging/${kind}" "${REMOTE_ENV}/${kind}"; do
    mkdir -p "${dir}"
    head -c 64 /dev/urandom > "${dir}/${stem}.dump.age"
    [[ -n ${3:-} ]] || head -c 64 /dev/urandom > "${dir}/${stem}.json.age"
  done
}
for day in 20200101 20200102 20200103 20200104 20200105 20200106 20200107 20200108 20200109 20200110 20200111 20200112; do fake daily "${day}"; done
fake daily 20200201 solo-volcado
for day in 20200106 20200113 20200120 20200127 20200203 20200210; do fake weekly "${day}"; done
for day in 20200301 20200302 20200303 20200304 20200305 20200306 20200307 20200308; do fake predeploy "${day}"; done
# Lo que no es una copia no se toca, ni aunque se parezca
for dir in "${OPSWATCH_BACKUPS}/staging/daily" "${REMOTE_ENV}/daily" "${REMOTE_ENV}/weekly" "${REMOTE_ENV}/predeploy" "${OPSWATCH_BACKUPS}/staging/predeploy"; do
  echo ajeno > "${dir}/LEEME.txt"
  echo ajeno > "${dir}/20200101T030000Z.dump.age.bak"
done
echo ajeno > "${REMOTE_ENV}/daily/20200101T030000Z.dump.age.partial"

stems_of() { # <directorio>: los nombres de copia completos, de más nuevo a más viejo, en una línea
  (ls "$1" 2> /dev/null | sed -n 's/^\(.*\)\.json\.age$/\1/p' | sort -r | while read -r s; do [[ -e $1/${s}.dump.age ]] && echo "${s}"; done) | tr '\n' ' '
}
bash "${BIN}/backup.sh" staging daily > "${W}/out/backup3.log" 2>&1 && ok "tercera copia diaria, con 14 diarias y 7 semanales de mentira alrededor" || bad "la tercera copia falló: $(tail -n 8 "${W}/out/backup3.log")"
STEM3=$(ls "${LOCAL}" | sed -n 's/^\(.*\)\.dump\.age$/\1/p' | sort | tail -n 1)
expected_daily="${STEM3} ${STEM2} ${STEM1} 20200112T030000Z 20200111T030000Z 20200110T030000Z 20200109T030000Z "
for where in "${LOCAL}" "${REMOTE_ENV}/daily"; do
  [[ $(stems_of "${where}") == "${expected_daily}" ]] && ok "diarias en ${where##*/}: 7, las más nuevas" || bad "diarias de ${where}: «$(stems_of "${where}")»"
done
expected_weekly="${STEM1} 20200210T030000Z 20200203T030000Z 20200127T030000Z "
for where in "${OPSWATCH_BACKUPS}/staging/weekly" "${REMOTE_ENV}/weekly"; do
  [[ $(stems_of "${where}") == "${expected_weekly}" ]] && ok "semanales: 4 (la de esta semana y las 3 más nuevas)" || bad "semanales de ${where}: «$(stems_of "${where}")»"
done
[[ ! -e ${LOCAL}/20200201T030000Z.dump.age && ! -e ${REMOTE_ENV}/daily/20200201T030000Z.dump.age ]] && ok "un volcado sin manifiesto, más viejo que lo conservado, se retira" || bad "quedó un volcado sin manifiesto"
bash "${BIN}/backup.sh" staging predeploy > "${W}/out/backup4.log" 2>&1 && ok "copia predeploy" || bad "la copia predeploy falló: $(tail -n 8 "${W}/out/backup4.log")"
STEM4=$(ls "${OPSWATCH_BACKUPS}/staging/predeploy" | sed -n 's/^\(.*\)\.dump\.age$/\1/p' | sort | tail -n 1)
expected_pre="${STEM4} 20200308T030000Z 20200307T030000Z 20200306T030000Z 20200305T030000Z "
for where in "${OPSWATCH_BACKUPS}/staging/predeploy" "${REMOTE_ENV}/predeploy"; do
  [[ $(stems_of "${where}") == "${expected_pre}" ]] && ok "predeploy: 5" || bad "predeploy de ${where}: «$(stems_of "${where}")»"
done
[[ ! -e ${REMOTE_ENV}/weekly/${STEM4}.dump.age ]] && ok "una copia predeploy no va a weekly" || bad "una copia predeploy fue a weekly"
missing=0
for dir in "${OPSWATCH_BACKUPS}/staging/daily" "${REMOTE_ENV}/daily" "${REMOTE_ENV}/weekly" "${REMOTE_ENV}/predeploy" "${OPSWATCH_BACKUPS}/staging/predeploy"; do
  for name in LEEME.txt 20200101T030000Z.dump.age.bak; do
    [[ -f ${dir}/${name} && $(cat "${dir}/${name}") == ajeno ]] || { missing=1; echo "  falta ${dir}/${name}"; }
  done
done
[[ -e ${REMOTE_ENV}/daily/20200101T030000Z.dump.age.partial ]] || missing=1
((missing == 0)) && ok "ningún fichero ajeno se borró, ni los que se le parecen" || bad "la retención borró un fichero ajeno"

# ------------------------------------------------------------------ una subida que falla

check_begin "Una subida que falla: error, aviso y nada se borra"
write_config "${W}/etc-subida" "broken:bucket" "${SERVER_PUB} ${RICARDO_PUB}" "HC_BACKUP_URL=\"$(hc subida)\""
before_local=$(stems_of "${LOCAL}")
before_remote=$(stems_of "${REMOTE_ENV}/daily")
m=$(mark)
OPSWATCH_ETC="${W}/etc-subida" bash "${BIN}/backup.sh" staging daily > "${W}/out/subida.log" 2>&1
RC=$?
[[ ${RC} -ne 0 ]] && ok "backup.sh sale con error (${RC})" || bad "backup.sh dio por buena una subida que falló"
[[ $(pings_since "${m}" subida) == "start fail" ]] && fail_body_since "${m}" subida | grep -q 'no se pudo subir' && ok "avisó a /fail con el motivo" || bad "avisos: «$(pings_since "${m}" subida)»"
after_local=$(stems_of "${LOCAL}")
[[ ${after_local} == *"${before_local}" ]] && (($(wc -w <<< "${after_local}") == $(wc -w <<< "${before_local}") + 1)) \
  && ok "en local solo se añadió la copia nueva: no se borró ninguna antigua (habría quedado en 7)" || bad "las copias locales cambiaron: «${after_local}»"
[[ $(stems_of "${REMOTE_ENV}/daily") == "${before_remote}" ]] && ok "el remoto quedó como estaba" || bad "el remoto cambió"
# Lo que dice rclone (el endpoint) no va al aviso
fail_body_since "${m}" subida | grep -q '127.0.0.1' && bad "el aviso lleva datos de rclone" || ok "el aviso no lleva lo que dice rclone"

# ------------------------------------------------------------------ systemd

check_begin "Unidades de systemd"
rm -rf "${W}/units"
mkdir -p "${W}/units"
for f in "${PREFIX}"/systemd/opswatch-{backup,restore-check}@.{service,timer} "${PREFIX}"/systemd/opswatch-disk-check.{service,timer}; do
  if [[ -f ${f} ]]; then
    sed "s|/opt/opswatch|${PREFIX}|g" "${f}" > "${W}/units/$(basename "${f}")"
  else
    bad "no está instalada la unidad ${f}"
  fi
done
[[ $(ls "${W}/units" | wc -l) -eq 6 ]] && ok "install.sh instaló las seis unidades" || bad "faltan unidades"
verify_out=$(cd "${W}/units" && systemd-analyze verify opswatch-backup@staging.service opswatch-restore-check@staging.service \
  opswatch-disk-check.service opswatch-backup@staging.timer opswatch-restore-check@staging.timer opswatch-disk-check.timer 2>&1)
verify_rc=$?
# Los avisos de systemd-analyze que no son de las unidades (el fichero de otra herramienta) no cuentan
[[ ${verify_rc} -eq 0 && -z $(grep -E "opswatch-(backup|restore-check|disk-check)" <<< "${verify_out}") ]] \
  && ok "systemd-analyze verify sin avisos" || bad "systemd-analyze verify: ${verify_out}"
for spec in "*-*-* 03:15:00 UTC" "Sun *-*-* 05:00:00 UTC" hourly; do
  systemd-analyze calendar "${spec}" > /dev/null 2>&1 && ok "OnCalendar válido: ${spec}" || bad "OnCalendar no válido: ${spec}"
done
grep -q '^Persistent=true' "${W}/units/opswatch-backup@.timer" "${W}/units/opswatch-restore-check@.timer" && ok "los timers de copia y de prueba son Persistent=true" || bad "falta Persistent=true"
grep -q '^UMask=0077' "${W}/units/opswatch-backup@.service" "${W}/units/opswatch-restore-check@.service" "${W}/units/opswatch-disk-check.service" \
  && ok "UMask=0077 en los tres servicios" || bad "falta UMask=0077"

if [[ -d /run/systemd/system ]]; then
  install -m 0644 "${W}/units/opswatch-backup@.service" "${UNIT_DIR}/opswatch-backup@.service"
  install -m 0644 "${W}/units/opswatch-disk-check.service" "${UNIT_DIR}/opswatch-disk-check.service"
  # Solo cambia lo de la prueba: dónde están el estado y las herramientas, y /tmp, que el servicio real no ve (PrivateTmp)
  for unit in opswatch-backup@staging.service opswatch-disk-check.service; do
    mkdir -p "${UNIT_DIR}/${unit}.d"
    cat > "${UNIT_DIR}/${unit}.d/prueba.conf" << EOF
[Service]
PrivateTmp=false
Environment=OPSWATCH_ETC=${ETC} OPSWATCH_BACKUPS=${OPSWATCH_BACKUPS} OPSWATCH_PREFIX=${PREFIX} OPSWATCH_TOOLS_DIR=${TOOLS}
EOF
  done
  systemctl daemon-reload
  m=$(mark)
  systemctl start opswatch-backup@staging.service > "${W}/out/systemd-backup.log" 2>&1
  [[ $? -eq 0 && $(systemctl show -p Result --value opswatch-backup@staging.service) == success ]] \
    && ok "opswatch-backup@staging.service se ejecuta con systemd y termina bien" || bad "la unidad de copia falló: $(journalctl -u opswatch-backup@staging.service -n 15 --no-pager 2>&1)"
  [[ $(pings_since "${m}" backup) == "start ok" ]] && ok "y avisó a start y ok" || bad "avisos de la unidad: «$(pings_since "${m}" backup)»"
  STEM5=$(ls "${LOCAL}" | sed -n 's/^\(.*\)\.dump\.age$/\1/p' | sort | tail -n 1)
  [[ ${STEM5} > "${STEM3}" && -s ${REMOTE_ENV}/daily/${STEM5}.json.age ]] && ok "la copia de la unidad (${STEM5}) está en el remoto" || bad "la unidad no dejó una copia nueva"
  [[ $(stat -c %a "${LOCAL}/${STEM5}.dump.age") == 600 ]] && ok "con UMask=0077, el fichero es 0600" || bad "permisos de la copia hecha por la unidad"
  m=$(mark)
  systemctl start opswatch-disk-check.service > "${W}/out/systemd-disk.log" 2>&1
  [[ $? -eq 0 && $(pings_since "${m}" disk) == "start ok" ]] && ok "opswatch-disk-check.service también corre y avisa" || bad "la unidad de disco: «$(pings_since "${m}" disk)»"
else
  bad "no hay systemd en marcha: el check necesita un Linux con systemd (el runner lo tiene)"
fi

# ------------------------------------------------------------------ restauración

check_begin "restore.sh: la confirmación y una copia cortada no tocan nada"
state_of_db() { echo "$(table_hash opswatch backup_probe) $(DB=opswatch sql -c 'SELECT count(*) FROM backup_writes') $(DB=postgres sql -c "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database")"; }
db_state_before=$(state_of_db)
echo "no" | bash "${BIN}/restore.sh" staging latest --key "${W}/ricardo.key" > "${W}/out/restore-no.log" 2>&1
[[ $? -ne 0 ]] && grep -q 'cancelado' "${W}/out/restore-no.log" && ok "sin la confirmación escrita no restaura" || bad "restore.sh siguió sin confirmación"
[[ $(state_of_db) == "${db_state_before}" && -n $(docker ps -q --filter "id=${app}") ]] && ok "y no cambió nada: ni las bases ni la aplicación" || bad "restore.sh cambió algo sin confirmación"

latest_dump=$(ls "${REMOTE_ENV}/daily"/*.dump.age | sort | tail -n 1)
cp -p "${latest_dump}" "${W}/latest.good"
head -c $(($(stat -c %s "${latest_dump}") - 2048)) "${W}/latest.good" > "${latest_dump}"
bash "${BIN}/restore.sh" staging latest --key "${W}/ricardo.key" --yes > "${W}/out/restore-cortada.log" 2>&1
[[ $? -ne 0 ]] && grep -q 'cortada o alterada' "${W}/out/restore-cortada.log" && ok "una copia cortada se rechaza antes de tocar la base" || bad "restore.sh no rechazó una copia cortada"
[[ $(state_of_db) == "${db_state_before}" && -n $(docker ps -q --filter "id=${app}") ]] && ok "la base y la aplicación siguen igual" || bad "una copia cortada cambió algo"
cp -p "${W}/latest.good" "${latest_dump}"
bash "${BIN}/restore.sh" staging 19990101T000000Z --yes > "${W}/out/restore-nombre.log" 2>&1
[[ $? -ne 0 ]] && ok "un nombre que no existe falla" || bad "restore.sh aceptó una copia que no existe"
bash "${BIN}/restore.sh" staging latest --key "${W}/stranger.key" --yes > "${W}/out/restore-ajena.log" 2>&1
[[ $? -ne 0 ]] && grep -q 'no se abre con la clave' "${W}/out/restore-ajena.log" && ok "con una clave ajena falla antes de tocar nada" || bad "restore.sh aceptó una clave ajena"

check_begin "restore.sh: restaura la primera copia con la clave de Ricardo"
# La copia 1 se hizo con escrituras en marcha: su base tiene SNAP_WRITES filas de backup_writes, y la base viva más
writes_live=$(sql -c 'SELECT count(*) FROM backup_writes')
t0=${SECONDS}
bash "${BIN}/restore.sh" staging "daily/${STEM1}" --key "${W}/ricardo.key" --yes > "${W}/out/restore.log" 2>&1
RC=$?
[[ ${RC} -eq 0 ]] && ok "restore.sh daily/${STEM1} --key (Ricardo) termina bien ($((SECONDS - t0)) s)" || { bad "restore.sh falló: $(tail -n 15 "${W}/out/restore.log")"; finish; }
old_db=$(DB=postgres sql -c "SELECT datname FROM pg_database WHERE datname LIKE 'opswatch_antes_%'")
[[ -n ${old_db} && $(wc -l <<< "${old_db}") -eq 1 ]] && ok "la base anterior se conserva como ${old_db}" || bad "no está la base anterior: «${old_db}»"
[[ -z $(DB=postgres sql -c "SELECT datname FROM pg_database WHERE datname LIKE 'opswatch_restaurada_%'") ]] && ok "la base nueva ya se llama opswatch" || bad "quedó una base opswatch_restaurada_*"
grep -q "DROP DATABASE \"${old_db}\"" "${W}/out/restore.log" && ok "imprime cómo borrar la anterior, sin hacerlo" || bad "no explica cómo borrar la base anterior"
restored_writes=$(sql -c 'SELECT count(*) FROM backup_writes')
[[ ${restored_writes} == "${SNAP_WRITES}" && $(DB=${old_db} sql -c 'SELECT count(*) FROM backup_writes') == "${writes_live}" ]] \
  && ok "la base restaurada tiene las ${SNAP_WRITES} filas del snapshot; la anterior, las ${writes_live} de la base viva" || bad "recuentos: restaurada ${restored_writes}, snapshot ${SNAP_WRITES}"
[[ $(table_hash opswatch backup_probe) == "${PROBE_HASH}" ]] && ok "el contenido de backup_probe (tildes, bytes, JSON, fechas) es idéntico al de antes de la copia" || bad "backup_probe cambió"
max_id=$(sql -c 'SELECT max(id) FROM backup_writes')
[[ $(table_hash opswatch backup_writes "id <= ${max_id}") == "$(table_hash "${old_db}" backup_writes "id <= ${max_id}")" ]] \
  && ok "el contenido de backup_writes coincide fila por fila con la base viva hasta el snapshot" || bad "backup_writes difiere de la base viva"
[[ $(latest_flyway opswatch) == "${FLYWAY_BEFORE}" && $(sql -c 'SELECT count(*) FROM flyway_schema_history') == "${FLYWAY_ROWS}" ]] && ok "el historial de Flyway es el mismo" || bad "el historial de Flyway cambió"
state=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${app}")
[[ ${state} == healthy || ${state} == running ]] && ok "la aplicación volvió a arrancar (${state})" || bad "la aplicación quedó ${state}"
[[ -z $(find "${OPSWATCH_BACKUPS}/staging" -maxdepth 1 -type d -name '.restore*') ]] && ok "no quedó nada descargado" || bad "quedó un directorio de descarga de restore.sh"

# ------------------------------------------------------------------ nada en claro

check_begin "Ningún volcado en claro"
touch "${W}/watch.stop"
wait "${watcher_pid}" 2> /dev/null
watcher_pid=""
[[ ! -s ${W}/plain-found.txt ]] && ok "durante las copias y las restauraciones no apareció ningún volcado en claro en el disco" || bad "el vigilante encontró en claro: $(sort -u "${W}/plain-found.txt")"
found=$(grep -rla -e "${MAGIC}" -e "${MARKER}" "${OPSWATCH_BACKUPS}" "${REMOTE}" 2> /dev/null)
[[ -z ${found} ]] && ok "en las copias locales y en el remoto no hay ni el principio de un volcado ni el texto de prueba" || bad "datos en claro en: ${found}"
plain=0
for f in "${OPSWATCH_BACKUPS}"/staging/{daily,weekly,predeploy}/*.age "${REMOTE}"/staging/{daily,weekly,predeploy}/*.age; do
  [[ -f ${f} && $(basename "${f}") != 2020* ]] || continue
  [[ $(head -c 21 "${f}") == age-encryption.org/v1 ]] || { plain=1; echo "  no es de age: ${f}"; }
done
((plain == 0)) && ok "todos los ficheros de copia son ficheros de age" || bad "hay ficheros de copia que no son de age"

# Los trabajos de configuración, que corrían a la vez
for pid in "${bg_pids[@]}"; do
  wait "${pid}"
done
for f in "${W}"/out/bg-*.out; do
  cat "${f}"
  checks_failed=$((checks_failed + $(grep -c '^  FAIL' "${f}")))
done

finish
