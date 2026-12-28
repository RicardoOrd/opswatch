#!/usr/bin/env bash
# Pone los tags de imagen de una versión sobre el digest que ya pasó la CI (OW-059): X.Y.Z y X.Y apuntan al MISMO digest que
# sha-<7>, sin reconstruir nada (docs/devops/ci-cd.md). Desde OW-062 ese digest es el de un índice con linux/amd64 y
# linux/arm64 (.github/scripts/publish-image.sh): se copia el índice entero, con sus dos manifiestos. Lo usa release.yml (job
# promote) y deploy/test/checks/promote.sh.
#
#   VERSION=1.2.3 DIGEST=sha256:… IMAGE_REPO=ghcr.io/ricardoord/opswatch .github/scripts/promote.sh
#
#   - X.Y.Z: si ya existe con otro digest, falla y no mueve nada (un tag de versión no cambia nunca); con el mismo, sigue.
#   - X.Y: se mueve a este digest, salvo que haya un tag de git vX.Y.Z con un patch mayor (un parche de una versión vieja no
#     puede quitarle X.Y a la más nueva). Los tags de git se leen del repositorio en el directorio actual: el workflow lo
#     baja entero, con sus tags.
#
# Es relanzable: lo que ya está puesto no se vuelve a poner. `docker buildx imagetools create` convierte un manifiesto suelto en
# un índice, y eso cambia el digest, salvo con --prefer-index=false (una copia exacta; con un índice de origen también lo es):
# después de cada tag se comprueba que el digest del registro es el de origen. Hace falta haber iniciado sesión en el registro
# con permiso de escritura.
set -euo pipefail

repo=${IMAGE_REPO:-ghcr.io/ricardoord/opswatch}
version=${VERSION:-}
digest=${DIGEST:-}

fail() {
  echo "::error::$*"
  exit 1
}

[[ ${version} =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail "VERSION no es X.Y.Z (${version:-vacía})"
major=${BASH_REMATCH[1]}
minor=${BASH_REMATCH[2]}
patch=${BASH_REMATCH[3]}
[[ ${digest} =~ ^sha256:[0-9a-f]{64}$ ]] || fail "DIGEST no es sha256:<64 hex>"
[[ ${repo} =~ ^[a-z0-9][a-zA-Z0-9._/:-]*$ ]] || fail "IMAGE_REPO no es un repositorio de imágenes"

# El digest de un tag o de una referencia, o nada si no existe
manifest_digest() {
  docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' 2> /dev/null | jq -r '.digest // empty' 2> /dev/null || true
}

# Pone <tag> sobre el digest de origen y comprueba que el digest del registro es el mismo
put_tag() {
  local tag=$1 got
  docker buildx imagetools create --prefer-index=false -t "${repo}:${tag}" "${repo}@${digest}"
  got=$(manifest_digest "${repo}:${tag}")
  [[ ${got} == "${digest}" ]] || fail "${repo}:${tag} quedó con el digest «${got}» y no con ${digest}: imagetools no hizo una copia exacta"
  echo "${repo}:${tag} -> ${digest}"
}

[[ $(manifest_digest "${repo}@${digest}") == "${digest}" ]] || fail "no existe ${repo}@${digest}: ¿ci publicó esta imagen?"

# X.Y.Z
current=$(manifest_digest "${repo}:${version}")
if [[ -z ${current} ]]; then
  put_tag "${version}"
elif [[ ${current} == "${digest}" ]]; then
  echo "${repo}:${version} ya apunta a ${digest}: sin cambios"
else
  fail "${repo}:${version} ya existe con otro digest (${current}); un tag de versión no se mueve. Origen: ${digest}"
fi

# X.Y, solo si ninguna versión de esta serie es más nueva
newest=${patch}
while IFS= read -r tag; do
  [[ ${tag} =~ ^v${major}\.${minor}\.(0|[1-9][0-9]*)$ ]] || continue
  ((BASH_REMATCH[1] <= newest)) || newest=${BASH_REMATCH[1]}
done < <(git tag --list "v${major}.${minor}.*")
if ((newest > patch)); then
  echo "::notice::${repo}:${major}.${minor} no se mueve: existe la ${major}.${minor}.${newest}, más nueva que la ${version}"
else
  current=$(manifest_digest "${repo}:${major}.${minor}")
  if [[ ${current} == "${digest}" ]]; then
    echo "${repo}:${major}.${minor} ya apunta a ${digest}: sin cambios"
  else
    put_tag "${major}.${minor}"
  fi
fi
