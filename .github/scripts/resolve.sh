#!/usr/bin/env bash
# Las comprobaciones del job `resolve` de release.yml (OW-059): qué commit y qué versión se van a desplegar, y que la imagen
# de ese commit es la que pasó la CI. Cada subcomando escribe sus resultados como `clave=valor` en $GITHUB_OUTPUT (o en la
# salida estándar si no está) y falla con un ::error:: que dice qué hacer.
#
#   resolve.sh git    EVENT_NAME, REF, SHA, INPUT_SHA          → version, commit
#   resolve.sh ci     REPO, COMMIT                             → (nada; GH_TOKEN con actions: read)
#   resolve.sh image  IMAGE_REPO, COMMIT                       → digest
#   resolve.sh hash   COMMIT                                   → hash
#
# git: en un tag (push de vX.Y.Z) el commit es el del tag; en workflow_dispatch es INPUT_SHA (7 a 40 hex) y el workflow tiene que
# correr desde main. En los dos casos el commit debe estar en origin/main (MAIN_REF, origin/main por defecto); en un tag, el
# pom.xml de ese commit lleva exactamente esa versión; en workflow_dispatch la versión es la del pom.xml (X.Y.Z-SNAPSHOT
# mientras no se publique, y deploy.sh la comprueba contra /actuator/info).
# ci: la ejecución de ci.yml para ese commit, por push a main, terminó bien. Si sigue en curso o falló, no hay nada que desplegar.
# image: el digest de sha-<7> en el registro: un índice con exactamente linux/amd64 y linux/arm64, y la etiqueta
# org.opencontainers.image.revision de las dos igual al commit completo.
# hash: el de deploy/ en ese commit (deploy/bin/deploy-hash.sh), el que deploy.sh compara con el instalado en el servidor.
set -euo pipefail

fail() {
  echo "::error::$*"
  exit 1
}

emit() {
  printf '%s=%s\n' "$1" "$2" >> "${GITHUB_OUTPUT:-/dev/stdout}"
}

# La versión del proyecto en el pom.xml de un commit: el primer <version> que no es el del <parent>
pom_version() {
  git show "$1:pom.xml" | awk '
    /<parent>/ { skip = 1 }
    skip { if (/<\/parent>/) skip = 0; next }
    /<version>/ { sub(/.*<version>/, ""); sub(/<\/version>.*/, ""); print; exit }'
}

resolve_git() {
  local event=${EVENT_NAME:-} ref=${REF:-} sha=${SHA:-} input=${INPUT_SHA:-} main=${MAIN_REF:-origin/main} commit version
  case ${event} in
    push)
      [[ ${ref} =~ ^refs/tags/v((0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))$ ]] \
        || fail "solo se despliega un tag vX.Y.Z (el evento es un push a ${ref:-?})"
      version=${BASH_REMATCH[1]}
      commit=$(git rev-parse --verify --quiet "${sha}^{commit}") || fail "el commit ${sha:-?} del tag no está en este checkout"
      ;;
    workflow_dispatch)
      [[ ${ref} == refs/heads/main ]] || fail "este workflow solo se lanza desde main (se lanzó desde ${ref:-?})"
      [[ ${input} =~ ^[0-9a-f]{7,40}$ ]] || fail "sha debe tener de 7 a 40 caracteres hexadecimales"
      commit=$(git rev-parse --verify --quiet "${input}^{commit}") || fail "el commit ${input} no existe en este repositorio"
      version=""
      ;;
    *) fail "evento no previsto: ${event:-vacío}" ;;
  esac
  git merge-base --is-ancestor "${commit}" "${main}" 2> /dev/null \
    || fail "el commit ${commit:0:7} no está en main: solo se despliega lo que ya pasó por el flujo de PR"
  local pom
  pom=$(pom_version "${commit}")
  [[ -n ${pom} ]] || fail "no se pudo leer la versión del pom.xml de ${commit:0:7}"
  if [[ -n ${version} ]]; then
    [[ ${pom} == "${version}" ]] || fail "el pom.xml de ${commit:0:7} dice ${pom} y el tag dice ${version}: sube la versión en main y vuelve a etiquetar"
  else
    version=${pom}
  fi
  emit version "${version}"
  emit commit "${commit}"
}

resolve_ci() {
  local repo=${REPO:?} commit=${COMMIT:?} runs bad
  runs=$(gh run list --repo "${repo}" --workflow ci.yml --commit "${commit}" --event push --limit 10 --json status,conclusion,url) \
    || fail "no se pudo consultar las ejecuciones de ci"
  if jq -e 'any(.[]; .status == "completed" and .conclusion == "success")' <<< "${runs}" > /dev/null; then
    echo "ci pasó entero en ${commit:0:7}"
    return 0
  fi
  if jq -e 'any(.[]; .status != "completed")' <<< "${runs}" > /dev/null; then
    fail "ci sigue en curso en ${commit:0:7}: vuelve a lanzar este workflow cuando termine"
  fi
  bad=$(jq -r '.[0] | "\(.conclusion) (\(.url))"' <<< "${runs}")
  [[ ${bad} != "null (null)" ]] || fail "no hay ninguna ejecución de ci por push a main en ${commit:0:7}: espera a que corra y vuelve a lanzar este workflow"
  fail "ci no pasó en ${commit:0:7}: ${bad}"
}

resolve_image() {
  local repo=${IMAGE_REPO:?} commit=${COMMIT:?} ref digest platforms revision
  ref=${repo}:sha-${commit:0:7}
  digest=$(docker buildx imagetools inspect "${ref}" --format '{{json .Manifest}}' 2> /dev/null | jq -r '.digest // empty') || digest=""
  [[ ${digest} =~ ^sha256:[0-9a-f]{64}$ ]] || fail "no existe ${ref}: ¿ci publicó la imagen de ${commit:0:7}?"
  # Una imagen de una sola plataforma devuelve su configuración; un índice, un objeto por plataforma (linux/arm64 o
  # linux/arm64/v8, según la configuración). Se promociona y se despliega el digest del índice, y tiene que ser el de OW-062
  platforms=$(docker buildx imagetools inspect "${ref}" --format '{{json .Image}}' \
    | jq -r 'if has("config") then "una sola plataforma" else (keys | map(sub("/v8$"; "")) | join(" ")) end') || platforms=""
  [[ ${platforms} == "linux/amd64 linux/arm64" ]] \
    || fail "${ref} no es un índice con linux/amd64 y linux/arm64 (tiene: ${platforms:-nada}): ¿se publicó antes de OW-062?"
  # La etiqueta de cada plataforma: las dos tienen que decir el mismo commit
  revision=$(docker buildx imagetools inspect "${ref}" --format '{{json .Image}}' \
    | jq -r '[.[] | .config.Labels["org.opencontainers.image.revision"] // ""] | unique | join(" ")') \
    || revision=""
  [[ ${revision} == "${commit}" ]] || fail "${ref} dice haberse construido desde «${revision:-nada}» y no desde ${commit}"
  emit digest "${digest}"
}

resolve_hash() {
  local commit=${COMMIT:?}
  # Sin `local`: el trap de EXIT corre cuando la función ya terminó, y con `set -u` una variable local haría fallar el script
  dir=$(mktemp -d)
  trap 'rm -rf -- "${dir}"' EXIT
  git archive "${commit}" deploy | tar -x -C "${dir}"
  emit hash "$(bash "${dir}/deploy/bin/deploy-hash.sh" "${dir}/deploy")"
}

case ${1:-} in
  git) resolve_git ;;
  ci) resolve_ci ;;
  image) resolve_image ;;
  hash) resolve_hash ;;
  *)
    echo "Uso: $0 <git|ci|image|hash>" >&2
    exit 2
    ;;
esac
