#!/usr/bin/env bash
# La promoción de la imagen (OW-059): los tags X.Y.Z y X.Y salen sobre el MISMO digest que ya pasó la CI, y un tag de versión
# no se mueve nunca (.github/scripts/promote.sh), y lo que exige release.yml antes de desplegar (.github/scripts/resolve.sh):
# el commit está en main y el pom.xml lleva la versión del tag (git), `ci` pasó en ese commit (ci, con un `gh` sustituto), la
# imagen se construyó desde él (image) y el hash de deploy/ es el que calcula el servidor (hash).
#
# Contra el registro local de la pila de pruebas ($TEST_REGISTRY, run.sh up): imágenes vacías sin capas, con una etiqueta que
# las distingue, en un repositorio propio de esta ejecución. Desde OW-062 cada imagen es un índice con linux/amd64 y linux/arm64,
# como el que publica ci.yml, y los tags de la promoción tienen que conservar el digest del índice y sus dos manifiestos. Las
# condiciones de git, en un repositorio temporal.
# Las funciones que llama el trap (SC2317 en shellcheck antiguos, SC2329 en los nuevos) no están sin usar. Un `a && ok || bad` es
# seguro: ok y bad solo hacen echo y siempre salen con 0
# shellcheck disable=SC2015,SC2317,SC2329
# shellcheck source=deploy/test/lib.sh
source "$(dirname "$0")/../lib.sh"

check_begin "promoción de imágenes y condiciones de git del release"

PROMOTE=${ROOT}/.github/scripts/promote.sh
RESOLVE=${ROOT}/.github/scripts/resolve.sh
WORK=""
REPO_NAME=""

cleanup() {
  [[ -z ${WORK} ]] || rm -rf "${WORK}"
  if [[ -n ${REPO_NAME} ]]; then
    docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -F "${REPO_NAME}:" | xargs -r docker image rm -f > /dev/null 2>&1
  fi
}
trap cleanup EXIT

if [[ -z ${TEST_REGISTRY:-} ]]; then
  bad "TEST_REGISTRY no está definido: run.sh up levanta el registro local y lo exporta en env.sh"
  finish
fi
for tool in docker git jq; do
  command -v "${tool}" > /dev/null || {
    bad "falta ${tool}"
    finish
  }
done
docker buildx version > /dev/null 2>&1 || {
  bad "falta docker buildx"
  finish
}

WORK=$(mktemp -d)
REPO_NAME=${TEST_REGISTRY}/promote-check-$$

# ---------------------------------------------------------------- imágenes de prueba

digest_of() {
  docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' 2> /dev/null | jq -r '.digest // empty'
}

# Las plataformas de un índice, ordenadas y separadas por espacios; vacío si la referencia no es un índice. Es la comprobación
# de que una imagen tiene las dos arquitecturas (la misma que hace publish-image.sh con el índice que publica)
platforms_of() {
  docker buildx imagetools inspect "$1" --raw 2> /dev/null | jq -r '[.manifests[]? | "\(.platform.os)/\(.platform.architecture)"] | sort | join(" ")'
}
TWO_PLATFORMS="linux/amd64 linux/arm64"

# Los digests de los manifiestos de un índice, en orden
members_of() {
  docker buildx imagetools inspect "$1" --raw 2> /dev/null | jq -r '[.manifests[]?.digest] | join(" ")'
}

# push_arch <etiqueta> <arquitectura> <etiqueta de la imagen>: sube una imagen sin capas de una arquitectura. La etiqueta
# <etiqueta>-<arquitectura> es solo de paso: lo que cuenta es el índice
push_arch() {
  local tag=$1 arch=$2 label=$3
  tar -cT /dev/null | docker import --platform "linux/${arch}" --change "LABEL ${label}" - "${REPO_NAME}:${tag}-${arch}" > /dev/null || return 1
  docker push "${REPO_NAME}:${tag}-${arch}" > /dev/null
}

# put_single_index <etiqueta> <etiqueta de la imagen de origen>: un índice OCI con un solo manifiesto (linux/amd64). `imagetools
# create` con una sola fuente no lo crea: copia la imagen suelta, así que el índice se escribe a mano por la API del registro
put_single_index() {
  local tag=$1 source=$2 descriptor
  descriptor=$(docker buildx imagetools inspect "${REPO_NAME}:${source}" --format '{{json .Manifest}}') || return 1
  jq -c '{schemaVersion: 2, mediaType: "application/vnd.oci.image.index.v1+json",
    manifests: [{mediaType, digest, size, platform: {architecture: "amd64", os: "linux"}}]}' <<< "${descriptor}" \
    | curl -fsS -X PUT -H "Content-Type: application/vnd.oci.image.index.v1+json" --data-binary @- -o /dev/null \
      "http://${TEST_REGISTRY}/v2/${REPO_NAME#"${TEST_REGISTRY}"/}/manifests/${tag}"
}

# push_index <etiqueta> <etiqueta de la imagen>: sube una imagen por arquitectura y un índice con las dos en <etiqueta>, como
# el de ci.yml; escribe el digest del índice
push_index() {
  local tag=$1 label=$2
  push_arch "${tag}" amd64 "${label}" || return 1
  push_arch "${tag}" arm64 "${label}" || return 1
  docker buildx imagetools create -t "${REPO_NAME}:${tag}" "${REPO_NAME}:${tag}-amd64" "${REPO_NAME}:${tag}-arm64" > /dev/null 2>&1 || return 1
  digest_of "${REPO_NAME}:${tag}"
}

DIGEST_A=$(push_index a "check=origen-$$-a") || DIGEST_A=""
DIGEST_B=$(push_index b "check=origen-$$-b") || DIGEST_B=""
if [[ ! ${DIGEST_A} =~ ^sha256:[0-9a-f]{64}$ || ! ${DIGEST_B} =~ ^sha256:[0-9a-f]{64}$ || ${DIGEST_A} == "${DIGEST_B}" ]]; then
  bad "no se pudieron subir dos imágenes distintas al registro de pruebas (${DIGEST_A:-?}, ${DIGEST_B:-?})"
  finish
fi
ok "dos índices de origen con digests distintos"
[[ $(platforms_of "${REPO_NAME}:a") == "${TWO_PLATFORMS}" && $(platforms_of "${REPO_NAME}:b") == "${TWO_PLATFORMS}" ]] \
  && ok "cada uno con linux/amd64 y linux/arm64" || bad "los índices de origen tienen «$(platforms_of "${REPO_NAME}:a")» y «$(platforms_of "${REPO_NAME}:b")»"

# Un índice con una sola arquitectura, y una imagen suelta: lo que el check tiene que detectar
echo "-- el check detecta un índice con una sola arquitectura"
push_arch solo amd64 "check=solo-$$" || bad "no se pudo subir la imagen de una sola arquitectura"
put_single_index solo solo-amd64 || bad "no se pudo crear el índice de una sola arquitectura"
[[ $(platforms_of "${REPO_NAME}:solo") == "linux/amd64" ]] && ok "el índice de una arquitectura se ve como «linux/amd64»" || bad "índice de una arquitectura: «$(platforms_of "${REPO_NAME}:solo")»"
[[ $(platforms_of "${REPO_NAME}:solo") != "${TWO_PLATFORMS}" ]] && ok "y no pasa por uno de dos (el check va en rojo)" || bad "un índice con una sola arquitectura pasó por uno de dos"
[[ $(platforms_of "${REPO_NAME}:solo-amd64") != "${TWO_PLATFORMS}" ]] && ok "una imagen suelta tampoco pasa" || bad "una imagen suelta pasó por un índice de dos"

# Un repositorio de git con los tags que pide cada caso: promote.sh los lee del directorio actual
git_repo() {
  local dir=$1
  shift
  rm -rf "${dir}"
  git init -q -b main "${dir}"
  local tag
  for tag in "$@"; do
    git -C "${dir}" -c user.name=check -c user.email=check@example.invalid commit -q --allow-empty -m "${tag}"
    git -C "${dir}" tag "${tag}"
  done
}

# promote <repo de git> <versión> <digest>
promote() {
  (cd "$1" && IMAGE_REPO=${REPO_NAME} VERSION=$2 DIGEST=$3 bash "${PROMOTE}")
}

# ---------------------------------------------------------------- X.Y.Z y X.Y

echo "-- los dos tags salen sobre el digest de origen"
git_repo "${WORK}/g1" v1.2.0 v1.2.1
out=$(promote "${WORK}/g1" 1.2.1 "${DIGEST_A}" 2>&1) && rc=0 || rc=$?
[[ ${rc} -eq 0 ]] && ok "promote 1.2.1 termina bien" || bad "promote 1.2.1: salida ${rc}: ${out}"
[[ $(digest_of "${REPO_NAME}:1.2.1") == "${DIGEST_A}" ]] && ok "X.Y.Z (1.2.1) tiene el digest idéntico al de origen" || bad "1.2.1 tiene $(digest_of "${REPO_NAME}:1.2.1")"
[[ $(digest_of "${REPO_NAME}:1.2") == "${DIGEST_A}" ]] && ok "X.Y (1.2) tiene el digest idéntico al de origen" || bad "1.2 tiene $(digest_of "${REPO_NAME}:1.2")"
[[ $(digest_of "${REPO_NAME}:a") == "${DIGEST_A}" ]] && ok "el tag de origen sigue igual" || bad "el origen cambió"
for tag in 1.2.1 1.2; do
  [[ $(platforms_of "${REPO_NAME}:${tag}") == "${TWO_PLATFORMS}" && $(members_of "${REPO_NAME}:${tag}") == "$(members_of "${REPO_NAME}:a")" ]] \
    && ok "${tag} sigue siendo el índice de origen: linux/amd64 y linux/arm64, con los mismos manifiestos" \
    || bad "${tag} tiene «$(platforms_of "${REPO_NAME}:${tag}")», manifiestos «$(members_of "${REPO_NAME}:${tag}")»"
done

echo "-- relanzar no cambia nada"
out=$(promote "${WORK}/g1" 1.2.1 "${DIGEST_A}" 2>&1) && rc=0 || rc=$?
[[ ${rc} -eq 0 && ${out} == *"sin cambios"* ]] && ok "relanzar termina bien y dice que no cambió nada" || bad "relanzar: salida ${rc}: ${out}"
[[ $(digest_of "${REPO_NAME}:1.2.1") == "${DIGEST_A}" && $(digest_of "${REPO_NAME}:1.2") == "${DIGEST_A}" ]] && ok "los digests siguen igual" || bad "relanzar cambió un digest"

echo "-- un tag de versión no se mueve"
out=$(promote "${WORK}/g1" 1.2.1 "${DIGEST_B}" 2>&1) && rc=0 || rc=$?
[[ ${rc} -ne 0 && ${out} == *"ya existe con otro digest"* ]] && ok "X.Y.Z con otro digest falla" || bad "1.2.1 con otro digest: salida ${rc}: ${out}"
[[ $(digest_of "${REPO_NAME}:1.2.1") == "${DIGEST_A}" && $(digest_of "${REPO_NAME}:1.2") == "${DIGEST_A}" ]] && ok "y no mueve ni X.Y.Z ni X.Y" || bad "un tag se movió: 1.2.1 $(digest_of "${REPO_NAME}:1.2.1"), 1.2 $(digest_of "${REPO_NAME}:1.2")"

echo "-- X.Y avanza con un patch mayor y no retrocede con uno menor"
git_repo "${WORK}/g2" v1.2.0 v1.2.1 v1.2.2
out=$(promote "${WORK}/g2" 1.2.2 "${DIGEST_B}" 2>&1) && rc=0 || rc=$?
[[ ${rc} -eq 0 && $(digest_of "${REPO_NAME}:1.2.2") == "${DIGEST_B}" && $(digest_of "${REPO_NAME}:1.2") == "${DIGEST_B}" ]] \
  && ok "1.2.2 mueve 1.2 a su digest" || bad "1.2.2: salida ${rc}, 1.2 en $(digest_of "${REPO_NAME}:1.2"): ${out}"
# Ahora sale un parche de una versión anterior (la 1.2.1 ya tiene su tag, pero llega tarde): 1.2 no puede volver atrás
git_repo "${WORK}/g3" v1.2.0 v1.2.1 v1.2.2 v1.2.3
out=$(promote "${WORK}/g3" 1.2.0 "${DIGEST_A}" 2>&1) && rc=0 || rc=$?
[[ ${rc} -eq 0 && $(digest_of "${REPO_NAME}:1.2.0") == "${DIGEST_A}" ]] && ok "1.2.0 se publica (su tag de versión no existía)" || bad "1.2.0: salida ${rc}: ${out}"
[[ $(digest_of "${REPO_NAME}:1.2") == "${DIGEST_B}" ]] && ok "1.2 no retrocede: hay una 1.2.3 en git" || bad "1.2 retrocedió a $(digest_of "${REPO_NAME}:1.2")"
[[ ${out} == *"no se mueve"* ]] && ok "y lo dice" || bad "no avisó de que no movía X.Y: ${out}"
out=$(promote "${WORK}/g2" 1.3.0 "${DIGEST_A}" 2>&1) && rc=0 || rc=$?
[[ ${rc} -eq 0 && $(digest_of "${REPO_NAME}:1.3") == "${DIGEST_A}" ]] && ok "otra serie (1.3.0) crea su X.Y" || bad "1.3.0: salida ${rc}: ${out}"

echo "-- entradas malas"
out=$(promote "${WORK}/g2" 1.4 "${DIGEST_A}" 2>&1) && rc=0 || rc=$?
[[ ${rc} -ne 0 ]] && ok "una versión que no es X.Y.Z falla" || bad "aceptó la versión 1.4"
out=$(promote "${WORK}/g2" 1.4.0 "sha256:abc" 2>&1) && rc=0 || rc=$?
[[ ${rc} -ne 0 ]] && ok "un digest mal formado falla" || bad "aceptó un digest corto"
out=$(promote "${WORK}/g2" 1.4.0 "sha256:$(printf '0%.0s' {1..64})" 2>&1) && rc=0 || rc=$?
[[ ${rc} -ne 0 && -z $(digest_of "${REPO_NAME}:1.4.0") ]] && ok "un digest que no está en el registro falla y no crea tags" || bad "digest inexistente: salida ${rc}: ${out}"

# ---------------------------------------------------------------- condiciones de git (resolve.sh git)

echo "-- el commit está en main y el pom.xml lleva la versión del tag"
G=${WORK}/pom
git init -q -b main "${G}"
git_commit() {
  git -C "${G}" -c user.name=check -c user.email=check@example.invalid commit -q -a -m "$1"
}
write_pom() {
  cat > "${G}/pom.xml" << EOF
<project>
    <modelVersion>4.0.0</modelVersion>
    <parent>
        <groupId>org.example</groupId>
        <artifactId>padre</artifactId>
        <version>9.9.9</version>
    </parent>
    <groupId>io.example</groupId>
    <artifactId>app</artifactId>
    <version>$1</version>
</project>
EOF
}
write_pom 1.2.3
git -C "${G}" add pom.xml
git_commit "release 1.2.3"
MAIN_COMMIT=$(git -C "${G}" rev-parse HEAD)
git -C "${G}" tag v1.2.3
git -C "${G}" switch -q -c lateral
write_pom 1.2.4
git_commit "fuera de main"
SIDE_COMMIT=$(git -C "${G}" rev-parse HEAD)
git -C "${G}" tag v1.2.4
git -C "${G}" switch -q main
write_pom 1.2.5-SNAPSHOT
git_commit "siguiente"
NEXT_COMMIT=$(git -C "${G}" rev-parse HEAD)
git -C "${G}" tag v1.2.9

# resolve <evento> <ref> <sha> [<sha de workflow_dispatch>]: salida de resolve.sh git en $out y su código en $rc
resolve() {
  : > "${WORK}/output"
  out=$(cd "${G}" && EVENT_NAME=$1 REF=$2 SHA=$3 INPUT_SHA=${4:-} MAIN_REF=main GITHUB_OUTPUT=${WORK}/output bash "${RESOLVE}" git 2>&1) && rc=0 || rc=$?
}
resolve push refs/tags/v1.2.3 "${MAIN_COMMIT}"
[[ ${rc} -eq 0 && $(grep -c '^version=1.2.3$' "${WORK}/output") -eq 1 && $(grep -c "^commit=${MAIN_COMMIT}$" "${WORK}/output") -eq 1 ]] \
  && ok "un tag en main, con el pom de esa versión: version y commit" || bad "tag bueno: salida ${rc}: ${out}"
resolve push refs/tags/v1.2.4 "${SIDE_COMMIT}"
[[ ${rc} -ne 0 && ${out} == *"no está en main"* ]] && ok "un tag cuyo commit no está en main falla" || bad "tag fuera de main: salida ${rc}: ${out}"
resolve push refs/tags/v1.2.9 "${NEXT_COMMIT}"
[[ ${rc} -ne 0 && ${out} == *"pom.xml"*"1.2.5-SNAPSHOT"* ]] && ok "un tag con otra versión en el pom.xml falla (y no confunde la del parent)" || bad "tag con pom distinto: salida ${rc}: ${out}"
resolve push refs/heads/main "${MAIN_COMMIT}"
[[ ${rc} -ne 0 ]] && ok "un push que no es de un tag vX.Y.Z falla" || bad "aceptó un push a una rama"
resolve push refs/tags/v1.2 "${MAIN_COMMIT}"
[[ ${rc} -ne 0 ]] && ok "un tag que no es vX.Y.Z falla" || bad "aceptó el tag v1.2"
resolve workflow_dispatch refs/heads/main "${NEXT_COMMIT}" "${NEXT_COMMIT:0:7}"
[[ ${rc} -eq 0 && $(grep -c '^version=1.2.5-SNAPSHOT$' "${WORK}/output") -eq 1 && $(grep -c "^commit=${NEXT_COMMIT}$" "${WORK}/output") -eq 1 ]] \
  && ok "manual: el sha corto se expande y la versión es la del pom.xml" || bad "manual: salida ${rc}: ${out}"
resolve workflow_dispatch refs/heads/main "${NEXT_COMMIT}" "${SIDE_COMMIT:0:7}"
[[ ${rc} -ne 0 && ${out} == *"no está en main"* ]] && ok "manual: un commit fuera de main falla" || bad "manual con commit fuera de main: salida ${rc}: ${out}"
resolve workflow_dispatch refs/heads/lateral "${SIDE_COMMIT}" "${MAIN_COMMIT:0:7}"
[[ ${rc} -ne 0 && ${out} == *"solo se lanza desde main"* ]] && ok "manual: lanzado desde otra rama falla" || bad "manual desde otra rama: salida ${rc}: ${out}"
resolve workflow_dispatch refs/heads/main "${NEXT_COMMIT}" "xyz123;ls"
[[ ${rc} -ne 0 && ${out} == *"hexadecimales"* ]] && ok "manual: un sha mal formado falla" || bad "manual con sha mal formado: salida ${rc}: ${out}"
resolve workflow_dispatch refs/heads/main "${NEXT_COMMIT}" "deadbeef"
[[ ${rc} -ne 0 ]] && ok "manual: un sha que no existe falla" || bad "manual con un sha inexistente"
resolve schedule refs/heads/main "${NEXT_COMMIT}"
[[ ${rc} -ne 0 ]] && ok "un evento no previsto falla" || bad "aceptó el evento schedule"

echo "-- la versión del pom.xml real, con su parent"
REAL=${WORK}/real
git init -q -b main "${REAL}"
cp "${ROOT}/pom.xml" "${REAL}/pom.xml"
git -C "${REAL}" add pom.xml
git -C "${REAL}" -c user.name=check -c user.email=check@example.invalid commit -q -m pom
real_commit=$(git -C "${REAL}" rev-parse HEAD)
expected=$(awk '/<\/parent>/ { after = 1 } after && /<version>/ { sub(/.*<version>/, ""); sub(/<\/version>.*/, ""); print; exit }' "${ROOT}/pom.xml")
: > "${WORK}/output"
out=$(cd "${REAL}" && EVENT_NAME=workflow_dispatch REF=refs/heads/main SHA=${real_commit} INPUT_SHA=${real_commit:0:7} MAIN_REF=main \
  GITHUB_OUTPUT=${WORK}/output bash "${RESOLVE}" git 2>&1) && rc=0 || rc=$?
[[ ${rc} -eq 0 && -n ${expected} && $(grep -c "^version=${expected}$" "${WORK}/output") -eq 1 ]] \
  && ok "el pom.xml del repo da ${expected}, no la versión de su parent" || bad "pom.xml real: salida ${rc}, esperada ${expected}: ${out}"

# ---------------------------------------------------------------- resolve.sh hash, image y ci

check_begin "resolve.sh: hash de deploy/, imagen del commit y resultado de ci"
# step <subcomando> <commit> [VARIABLE=valor…]: la salida en $out, su código en $rc y lo que emitió en ${WORK}/output
step() {
  local command=$1 commit=$2
  shift 2
  : > "${WORK}/output"
  out=$(cd "${REAL}" && env COMMIT="${commit}" GITHUB_OUTPUT="${WORK}/output" "$@" bash "${RESOLVE}" "${command}" 2>&1) && rc=0 || rc=$?
}

cp -R "${ROOT}/deploy" "${REAL}/deploy"
git -C "${REAL}" add deploy
git -C "${REAL}" -c user.name=check -c user.email=check@example.invalid commit -q -m deploy
real_commit=$(git -C "${REAL}" rev-parse HEAD)
# Un cambio sin confirmar no cuenta: el hash es el del commit, no el del directorio
echo "# sin confirmar" >> "${REAL}/deploy/compose.yml"
mkdir -p "${WORK}/tmp"
step hash "${real_commit}" TMPDIR="${WORK}/tmp"
expected=$(bash "${ROOT}/deploy/bin/deploy-hash.sh" "${ROOT}/deploy")
[[ ${rc} -eq 0 && $(< "${WORK}/output") == "hash=${expected}" ]] && ok "hash: el de deploy/ en ese commit, igual al que guarda install.sh" \
  || bad "hash: salida ${rc}, «$(< "${WORK}/output")», esperado ${expected}: ${out}"
[[ -z $(ls -A "${WORK}/tmp") ]] && ok "hash: no deja nada en el directorio temporal" || bad "hash: dejó $(ls -A "${WORK}/tmp")"

# Imágenes como las que publica ci.yml: sha-<7>, un índice de las dos arquitecturas con el commit entero en la etiqueta de
# revisión de cada una
push_revision() {
  push_index "$1" "org.opencontainers.image.revision=$2" > /dev/null
}
push_revision "sha-${real_commit:0:7}" "${real_commit}"
step image "${real_commit}" IMAGE_REPO="${REPO_NAME}"
[[ ${rc} -eq 0 && $(< "${WORK}/output") == "digest=$(digest_of "${REPO_NAME}:sha-${real_commit:0:7}")" ]] && ok "image: el digest de la imagen de ese commit" \
  || bad "image: salida ${rc}, «$(< "${WORK}/output")»: ${out}"
push_revision "sha-${MAIN_COMMIT:0:7}" "${NEXT_COMMIT}"
step image "${MAIN_COMMIT}" IMAGE_REPO="${REPO_NAME}"
[[ ${rc} -ne 0 && ${out} == *"construido desde"* && ! -s ${WORK}/output ]] && ok "image: falla si la imagen dice venir de otro commit" || bad "image de otro commit: salida ${rc}: ${out}"
step image "${SIDE_COMMIT}" IMAGE_REPO="${REPO_NAME}"
[[ ${rc} -ne 0 && ${out} == *"no existe"* && ! -s ${WORK}/output ]] && ok "image: falla si ese commit no tiene imagen" || bad "image sin publicar: salida ${rc}: ${out}"
# Un índice con una sola arquitectura y una imagen suelta (la de antes de OW-062): no se promocionan ni se despliegan
single_commit=$(git -C "${REAL}" rev-parse HEAD~1)
push_arch "sha-${single_commit:0:7}" amd64 "org.opencontainers.image.revision=${single_commit}" > /dev/null
put_single_index "sha-${single_commit:0:7}" "sha-${single_commit:0:7}-amd64" || bad "no se pudo crear el índice de una sola arquitectura"
step image "${single_commit}" IMAGE_REPO="${REPO_NAME}"
[[ ${rc} -ne 0 && ${out} == *"no es un índice con linux/amd64 y linux/arm64"* && ! -s ${WORK}/output ]] \
  && ok "image: falla si el índice tiene una sola arquitectura" || bad "image con un índice de una arquitectura: salida ${rc}: ${out}"
docker buildx imagetools create --prefer-index=false -t "${REPO_NAME}:sha-${single_commit:0:7}" "${REPO_NAME}:sha-${single_commit:0:7}-amd64" > /dev/null 2>&1
step image "${single_commit}" IMAGE_REPO="${REPO_NAME}"
[[ ${rc} -ne 0 && ${out} == *"no es un índice con linux/amd64 y linux/arm64"*"una sola plataforma"* && ! -s ${WORK}/output ]] \
  && ok "image: falla si la imagen es de una sola plataforma" || bad "image con una imagen suelta: salida ${rc}: ${out}"

# Un `gh` que contesta lo que diga GH_RUNS, con la forma de `gh run list --json status,conclusion,url`
mkdir -p "${WORK}/bin"
# shellcheck disable=SC2016  # Lo expande el sustituto al ejecutarse
printf '#!/bin/sh\n[ "$1 $2" = "run list" ] || exit 9\nprintf "%%s\\n" "${GH_RUNS}"\n' > "${WORK}/bin/gh"
chmod +x "${WORK}/bin/gh"
ci_case() {
  step ci "${real_commit}" PATH="${WORK}/bin:${PATH}" REPO=example/repo GH_RUNS="$1"
}
ci_case '[{"status":"completed","conclusion":"failure","url":"u2"},{"status":"completed","conclusion":"success","url":"u1"}]'
[[ ${rc} -eq 0 ]] && ok "ci: basta con que una ejecución de ese commit pasara entera" || bad "ci en verde: salida ${rc}: ${out}"
ci_case '[{"status":"in_progress","conclusion":"","url":"u1"}]'
[[ ${rc} -ne 0 && ${out} == *"sigue en curso"* ]] && ok "ci: falla si sigue en curso" || bad "ci en curso: salida ${rc}: ${out}"
ci_case '[{"status":"completed","conclusion":"failure","url":"u1"}]'
[[ ${rc} -ne 0 && ${out} == *"no pasó"*"failure (u1)"* ]] && ok "ci: falla si no pasó, y dice cuál fue" || bad "ci en rojo: salida ${rc}: ${out}"
ci_case '[]'
[[ ${rc} -ne 0 && ${out} == *"no hay ninguna ejecución"* ]] && ok "ci: falla si nunca corrió en ese commit" || bad "ci sin ejecuciones: salida ${rc}: ${out}"

finish
