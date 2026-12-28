#!/usr/bin/env bash
# Reúne las imágenes por arquitectura de ci.yml en un índice multiplataforma y lo publica (OW-062, docs/devops/ci-cd.md):
# un índice con linux/amd64 y linux/arm64, cada una construida y escaneada en su propio runner. Lo usan los jobs `image` (contra
# un registro local, en cada PR) y `publish` (contra GHCR, solo en los push a main) de ci.yml.
#
#   ARCHIVES=<directorio> TAGS="sha-abc1234 main" [IMAGE_REPO=ghcr.io/ricardoord/opswatch] [EXPECTED_DIGEST=sha256:…] \
#     .github/scripts/publish-image.sh
#
#   - ARCHIVES: un directorio con image-amd64.tar e image-arm64.tar, los OCI que exportó cada job de construcción. Son los mismos
#     bytes que pasaron por Trivy: no se reconstruye nada.
#   - TAGS: los tags que se ponen sobre el índice, separados por espacios. Todos acaban con el mismo digest.
#   - IMAGE_REPO: el destino. Hace falta haber iniciado sesión con permiso de escritura. Sin él, el índice queda en el registro
#     local de este script (el job `image`: prueba el índice sin publicar nada).
#   - EXPECTED_DIGEST: si está, el digest del índice tiene que ser ese (el job `publish` lo toma de `image`).
#   - STAGING_REGISTRY: host:puerto de un registro ya en marcha para el paso intermedio. Sin él, el script levanta uno con la
#     misma imagen (por digest) que deploy/test/registry/compose.yml y lo para al terminar.
#
# Cómo: sube cada OCI a un registro local, tal cual (blob a blob, por la API del registro: el digest del manifiesto es el que
# exportó buildx), y `docker buildx imagetools create` junta los dos manifiestos en un índice y lo copia al destino con todos
# sus tags. No hay tags intermedios en GHCR, y ningún `docker load` ni `docker push` vuelve a comprimir las capas. Al final
# comprueba que el índice tiene exactamente linux/amd64 y linux/arm64, con los manifiestos que se subieron, y que cada tag
# lleva su digest. Escribe `digest=sha256:…` en $GITHUB_OUTPUT (o en la salida estándar).
set -euo pipefail

archives=${ARCHIVES:-}
tags=${TAGS:-}
repo=${IMAGE_REPO:-}
expected=${EXPECTED_DIGEST:-}
stage=${STAGING_REGISTRY:-}
name=opswatch
arches=(amd64 arm64)

fail() {
  echo "::error::$*"
  exit 1
}

[[ -n ${archives} && -d ${archives} ]] || fail "ARCHIVES no es un directorio (${archives:-vacío})"
[[ -n ${tags} ]] || fail "TAGS está vacío"
for tag in ${tags}; do
  [[ ${tag} =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]] || fail "«${tag}» no es un tag de imagen"
done
[[ -z ${repo} || ${repo} =~ ^[a-z0-9][a-zA-Z0-9._/:-]*$ ]] || fail "IMAGE_REPO no es un repositorio de imágenes"
[[ -z ${expected} || ${expected} =~ ^sha256:[0-9a-f]{64}$ ]] || fail "EXPECTED_DIGEST no es sha256:<64 hex>"
[[ -z ${stage} || ${stage} =~ ^[a-z0-9.-]+:[0-9]+$ ]] || fail "STAGING_REGISTRY no es host:puerto"
for arch in "${arches[@]}"; do
  [[ -f ${archives}/image-${arch}.tar ]] || fail "falta ${archives}/image-${arch}.tar: el índice necesita las dos arquitecturas"
done

work=$(mktemp -d)
container=""
cleanup() {
  [[ -z ${container} ]] || docker rm -f "${container}" > /dev/null 2>&1 || true
  rm -rf -- "${work}"
}
trap cleanup EXIT

# --- el registro intermedio

if [[ -z ${stage} ]]; then
  compose="$(dirname "$0")/../../deploy/test/registry/compose.yml"
  registry_image=$(sed -n 's/^[[:space:]]*image:[[:space:]]*\(registry:[^[:space:]]*\).*/\1/p' "${compose}" | head -n 1)
  [[ ${registry_image} =~ ^registry:[0-9][0-9.]*@sha256:[0-9a-f]{64}$ ]] \
    || fail "no se encontró la imagen del registro (registry:X.Y.Z@sha256:…) en ${compose}"
  container=opswatch-stage-registry-$$
  docker run -d --name "${container}" -p 127.0.0.1::5000 "${registry_image}" > /dev/null
  port=$(docker port "${container}" 5000/tcp | head -n 1 | sed 's/.*://')
  stage=127.0.0.1:${port}
fi
for attempt in $(seq 1 30); do
  [[ $(curl -s -o /dev/null -w '%{http_code}' "http://${stage}/v2/" || true) == 200 ]] && break
  [[ ${attempt} -lt 30 ]] || fail "el registro intermedio ${stage} no responde"
  sleep 1
done
target=${repo:-${stage}/${name}}

# --- subir cada OCI al registro intermedio

# upload_blob <archivo> <digest>: lo sube si el registro no lo tiene. El registro comprueba que el digest es el del contenido
upload_blob() {
  local file=$1 digest=$2 location
  [[ $(curl -s -o /dev/null -w '%{http_code}' -I "http://${stage}/v2/${name}/blobs/${digest}" || true) == 200 ]] && return 0
  location=$(curl -fsS -X POST -D - -o /dev/null "http://${stage}/v2/${name}/blobs/uploads/" | tr -d '\r' | sed -n 's/^[Ll]ocation: *//p')
  [[ -n ${location} ]] || fail "el registro intermedio no abrió una subida para ${digest}"
  [[ ${location} == http* ]] || location=http://${stage}${location}
  [[ ${location} == *\?* ]] && location+="&digest=${digest}" || location+="?digest=${digest}"
  curl -fsS -X PUT -H 'Content-Type: application/octet-stream' --data-binary "@${file}" -o /dev/null "${location}" \
    || fail "no se pudo subir ${digest} al registro intermedio"
}

sources=()
staged=()
for arch in "${arches[@]}"; do
  dir=${work}/${arch}
  mkdir -p "${dir}"
  tar -xf "${archives}/image-${arch}.tar" -C "${dir}"
  [[ $(jq -r '.manifests | length' < "${dir}/index.json") == 1 ]] || fail "image-${arch}.tar no tiene exactamente un manifiesto"
  manifest=$(jq -r '.manifests[0].digest' < "${dir}/index.json")
  [[ ${manifest} =~ ^sha256:[0-9a-f]{64}$ ]] || fail "image-${arch}.tar: el digest del manifiesto no es válido"
  manifest_file=${dir}/blobs/sha256/${manifest#sha256:}
  media=$(jq -r '.mediaType' < "${manifest_file}")
  [[ ${media} == application/vnd.oci.image.manifest.v1+json ]] || fail "image-${arch}.tar: ${media} no es un manifiesto de una sola imagen"
  config=$(jq -r '.config.digest' < "${manifest_file}")
  # La arquitectura de la imagen es la de su archivo: un runner mal elegido no puede acabar publicado con otro nombre
  got=$(jq -r '"\(.os)/\(.architecture)"' < "${dir}/blobs/sha256/${config#sha256:}")
  [[ ${got} == "linux/${arch}" ]] || fail "image-${arch}.tar contiene una imagen ${got}"
  while read -r digest; do
    upload_blob "${dir}/blobs/sha256/${digest#sha256:}" "${digest}"
  done < <(jq -r '.config.digest, .layers[].digest' < "${manifest_file}")
  put=$(curl -fsS -X PUT -H "Content-Type: ${media}" --data-binary "@${manifest_file}" -D - -o /dev/null \
    "http://${stage}/v2/${name}/manifests/${manifest}" | tr -d '\r' | sed -n 's/^[Dd]ocker-[Cc]ontent-[Dd]igest: *//p') \
    || fail "no se pudo subir el manifiesto de ${arch} al registro intermedio"
  [[ ${put} == "${manifest}" ]] || fail "el registro intermedio dio ${put:-nada} al manifiesto de ${arch} y no ${manifest}"
  sources+=("${stage}/${name}@${manifest}")
  staged+=("${manifest}")
  echo "linux/${arch}: ${manifest}"
done

# --- el índice y sus tags

args=()
for tag in ${tags}; do
  args+=(-t "${target}:${tag}")
done
docker buildx imagetools create "${args[@]}" "${sources[@]}"

# --- comprobaciones: el índice tiene lo que se subió, y nada más, y cada tag lleva su digest

# El digest del manifiesto raíz de una referencia, o nada si no existe
digest_of() {
  docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' 2> /dev/null | jq -r '.digest // empty' 2> /dev/null || true
}

first=${tags%% *}
index=$(digest_of "${target}:${first}")
[[ ${index} =~ ^sha256:[0-9a-f]{64}$ ]] || fail "${target}:${first} no existe después de publicarlo"
raw=$(docker buildx imagetools inspect "${target}:${first}" --raw)
[[ $(jq -r '.mediaType' <<< "${raw}") == application/vnd.oci.image.index.v1+json ]] || fail "${target}:${first} no es un índice OCI"
platforms=$(jq -r '[.manifests[] | "\(.platform.os)/\(.platform.architecture)"] | join(" ")' <<< "${raw}")
[[ ${platforms} == "linux/amd64 linux/arm64" ]] || fail "el índice tiene «${platforms}» y debería tener solo linux/amd64 y linux/arm64"
[[ $(jq -r '[.manifests[].digest] | join(" ")' <<< "${raw}") == "${staged[*]}" ]] \
  || fail "los manifiestos del índice no son los que se subieron"
for tag in ${tags}; do
  got=$(digest_of "${target}:${tag}")
  [[ ${got} == "${index}" ]] || fail "${target}:${tag} tiene el digest «${got:-nada}» y no el del índice (${index})"
done
[[ -z ${expected} || ${index} == "${expected}" ]] || fail "el índice quedó con el digest ${index} y se esperaba ${expected}"

echo "${target} (${tags}) -> ${index}: linux/amd64 y linux/arm64"
printf 'digest=%s\n' "${index}" >> "${GITHUB_OUTPUT:-/dev/stdout}"
