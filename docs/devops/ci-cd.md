# CI/CD

Estado: integración, análisis de seguridad y contrato de la API implementados (OW-010, OW-042); comprobación del paquete de despliegue implementada (OW-056) y ampliada al servidor compartido, en amd64 y arm64 (OW-063); el despliegue por tag (`release.yml`) escrito y probado en partes, sin ejecutarse de punta a punta hasta que exista el servidor (OW-059, OW-060) · Última revisión: 2026-12-28

## Estrategia de ramas

**Trunk-based, versión ligera.** No se usa Git Flow: con una persona y despliegues frecuentes, las ramas `develop` y `release/*` solo añaden merges.

```text
main  ●───●───●───●───●───●──  (siempre desplegable, protegida)
       \     /  \       /
        ●───●    ●─────●       ramas cortas: feat/…, fix/…, docs/…, chore/…, refactor/…, test/…
```

| Regla | Detalle |
|---|---|
| `main` protegida | Sin push directo. Merge solo por PR con CI en verde |
| Ramas cortas | Duran de horas a pocos días. Se nombran por tipo y tema: `feat/monitor-crud`, `fix/refresh-reuse-race` |
| Commits | [Conventional Commits](https://www.conventionalcommits.org/): `feat(monitoring): add pause and resume endpoints` |
| Merge | **Squash**: un commit por PR en `main`, con el título del PR como mensaje |
| PR | Plantilla con qué, por qué, cómo se probó, impacto en seguridad y checklist de la [Definition of Done](../roadmap/definition-of-done.md) |
| Releases | Tag `vX.Y.Z` sobre `main` ([versionado](../development/versioning.md)) |
| Funcionalidad a medias | Si una fase no cabe en una rama corta, se integra en partes detrás de un feature flag de configuración (por ejemplo, `opswatch.monitoring.engine.enabled`) en lugar de mantener una rama larga |

Configuración de GitHub, activa desde OW-010 (2026-09-28):

- Protección de `main` con los checks obligatorios `build`, `secrets-scan` e `image` (desde OW-010); desde OW-042, `CodeQL` y `openapi-diff`, y desde OW-052, `e2e`. Cada uno está ligado a la app que lo publica: GitHub Actions (`app_id` 15368) en todos menos `CodeQL`, que lo publica code scanning (GitHub Advanced Security, `app_id` 57789). Todos exigen la rama al día con `main` antes del merge. `image` es el job que reúne las imágenes de las dos arquitecturas y corre siempre, también si una construcción falla ([Imagen](#imagen)). ZAP no es obligatorio: no corre en los PR.
- Sin force-push ni borrado, historial lineal y conversaciones del PR resueltas antes del merge. Todo se aplica también a los administradores.
- Squash merge como única opción y borrado automático de la rama tras el merge.
- Secret scanning, push protection, alertas de Dependabot y sus actualizaciones de seguridad.
- `dependabot.yml` vigila Maven, npm (`frontend/`, con Angular agrupado, y `e2e/`, con Playwright y axe agrupados), las imágenes del Dockerfile y de Compose, las de las herramientas de CI (`.github/tools/oasdiff` y `.github/tools/zap`) y GitHub Actions.

## Pipeline de integración (Sprint 0)

Se dispara con cada `pull_request` y cada `push` a `main`.

```mermaid
flowchart LR
    A["checkout"] --> C["formato<br/>spotless:check"]
    C --> B["compile<br/>javac -Xlint:all -Werror"]
    B --> D["unit + architecture tests<br/>surefire, Modulith verify"]
    D --> E["integration tests<br/>failsafe, Testcontainers"]
    E --> G["docker build<br/>amd64 y arm64, cada una en su runner"]
    G --> H["Trivy<br/>imagen y dependencias"]
    H --> U["UID 10001 y<br/>tamaño < 200 MB"]
    A --> S["gitleaks<br/>secretos"]
    U --> I["image: índice<br/>linux/amd64 y linux/arm64"]
    I --> P{"¿push a main?"}
    P -->|sí| R["publish: GHCR<br/>:sha-abc1234 y :main"]
    P -->|no| X["fin"]
```

| Etapa | Herramienta | Falla si |
|---|---|---|
| Compilación | `./mvnw -B compile` con `-Xlint:all -Werror` | Hay errores o warnings. Empezar sin warnings es barato, y mantenerlo también |
| Formato | Spotless (`spotless:check`) | El código no sigue el formato |
| Tests unitarios y de arquitectura | Surefire (`*Test`, y `*Tests`: `ModularityTests` y `ArchitectureRulesTests`) | Falla un test o se viola un límite de módulo |
| Integración | Failsafe (`*IT`) con Testcontainers | Falla un test |
| Imagen | `docker/build-push-action` con cache de GitHub Actions, una por arquitectura | Falla el build de cualquiera de las dos |
| Vulnerabilidades | Trivy sobre el OCI de cada arquitectura (incluye las dependencias Java y los secretos en las capas) | `CRITICAL` o `HIGH` con corrección disponible, en cualquiera de las dos |
| Usuario y tamaño | `docker run --entrypoint id` y `docker save \| gzip`, en cada arquitectura | El UID no es 10001 o la imagen comprimida pesa 200 MB o más |
| Índice | [`publish-image.sh`](../../.github/scripts/publish-image.sh) | Falta una arquitectura, el índice no tiene exactamente `linux/amd64` y `linux/arm64`, o un tag no lleva el digest del índice |
| E2E de la interfaz | Job `e2e` (OW-052): el jar con el perfil `local`, PostgreSQL y Mailpit, y Playwright en Chromium, WebKit (iPhone 15, tras un proxy HTTPS de prueba) y `ng serve` | Falla un caso, una violación de CSP, un error de consola o una violación `serious` o `critical` de axe. Detalle: [estrategia de testing](../testing/testing-strategy.md#e2e-de-la-interfaz) |
| Secretos | gitleaks | Aparece un secreto en el diff o el historial |

El workflow es [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) (OW-010). Tiene seis jobs. `build`, `e2e`, `secrets-scan` e `image` son checks obligatorios de `main` (los de CodeQL y de la comparación del OpenAPI están en [Otros workflows](#otros-workflows)); `image-build` y `publish` no:

| Job | Qué hace | Permisos |
|---|---|---|
| `build` | `spotless:check` primero, porque un fallo de formato no debe esperar a los tests. Después `npm audit --audit-level=high` sobre `frontend/` (falla con una vulnerabilidad alta o crítica conocida; `actions/setup-node` instala el Node de `frontend/.node-version` y cachea `~/.npm`, que reutiliza el `npm ci` del plugin de Maven) y `./mvnw verify`: compilación sin warnings, unitarios, integración con Testcontainers, `verify()` de Modulith y el frontend (`npm ci`, `api:check`, lint, build y Vitest, con el Node que instala `frontend-maven-plugin`). Sube los informes de tests si falla, y la cobertura y la documentación de módulos siempre | `contents: read` |
| `e2e` | En paralelo con `build` (OW-052). Claves de desarrollo de la ejecución (`scripts/dev-keys.sh`), PostgreSQL y Mailpit con Compose, el jar con la interfaz y la aplicación con el perfil `local`; después Playwright en Chromium, WebKit y `ng serve` (`npm run test:all`). Si falla, sube el informe y las trazas, e imprime el log de la aplicación. Detalle: [estrategia de testing](../testing/testing-strategy.md#e2e-de-la-interfaz) | `contents: read` |
| `secrets-scan` | gitleaks sobre los commits del PR o del push | `contents: read`, `pull-requests: read` (la acción lista los commits del PR) |
| `image-build` | Solo si `build` pasa. Una ejecución por arquitectura (`amd64` en `ubuntu-latest`, `arm64` en `ubuntu-24.04-arm`), cada una en su runner y sin QEMU. Construye la imagen con su caché de GitHub Actions (`scope=image-amd64` e `image-arm64`), salvo la etapa de ejecución, que se construye siempre para que el `apk upgrade` corra en cada build ([docker](docker.md#dockerfile-multi-stage)). Exporta el mismo build al daemon y a un OCI, pasa el OCI por Trivy, comprueba el UID 10001 y el tamaño (menos de 200 MB comprimida) y sube el OCI como artefacto de un día | `contents: read` |
| `image` | El check obligatorio. Corre **siempre**: si `build` o una construcción falló o se canceló, el job termina en rojo. Si no, baja los dos OCI, los reúne en un índice contra un registro local del propio job y comprueba que lleva exactamente `linux/amd64` y `linux/arm64`. Es lo que prueba el índice en cada PR | `contents: read` |
| `publish` | Solo en los push a `main`, después de `image`. Inicia sesión en GHCR y publica el mismo índice con `sha-<7>` y `main`, y comprueba que su digest es el que ya obtuvo `image` | `contents: read`, `packages: write` (el único que puede publicar) |

Decisiones:

| Decisión | Motivo |
|---|---|
| Acciones fijadas por SHA, con la versión en un comentario | Una etiqueta se puede mover a otro commit, un SHA no (T-61). Dependabot actualiza SHA y comentario |
| `persist-credentials: false` en los checkouts | El token no queda en `.git/config`, al alcance de los pasos siguientes |
| Permisos por job, `contents: read` por defecto | Cada job tiene solo lo que usa |
| `cancel-in-progress` solo en los PR | En un PR, un push nuevo cancela la ejecución anterior. En `main` no se cancela: cada merge publica su imagen |
| Solo `build` guarda la caché de Maven; `e2e` y CodeQL la leen (`cache-read-only`) | La guarda el primer job que termina, y nadie la completa después. CodeQL solo compila y acababa antes: la dejaba sin Surefire, cada job lo volvía a pedir a Maven Central y a veces caía con un `429` |
| Si cambió el `pom.xml`, los tres jobs parten de la última caché de Maven (`actions/cache/restore` con `restore-keys`) | `setup-java` empieza de cero a propósito cuando cambia la clave, y bajarlo todo es lo que provoca el `429`. A cambio, la caché acumula versiones viejas: si crece demasiado, se borran las `setup-java-Linux-x64-maven-*` con `gh cache delete` y `build` guarda una limpia |
| Maven reintenta 8 veces un `429` o un `503` (`.mvn/maven.config`; 3 por defecto) | La espera crece en cada intento, hasta unos 3 minutos en total. Vale también dentro del `Dockerfile`, que no usa la caché de los demás jobs. No cubre la descarga del propio Maven, que hace `mvnw` |
| Los paquetes de Ubuntu de los navegadores van en la caché y su descarga tiene un tope ([`install-browsers.sh`](../../e2e/scripts/install-browsers.sh)) | Son 140 MB en cada `e2e`, y el espejo del runner a veces va a 150 kB/s: el paso pasaba de 40 s a 15 minutos, o agotaba el límite del job. Si la descarga no termina a tiempo, sigue con `archive.ubuntu.com` |
| Comentarios de gitleaks desactivados | Pedirían `pull-requests: write`. El resultado se ve en el check |
| Etiquetas OCI `source` y `revision` | Enlazan el paquete de GHCR con el repositorio y con el commit |
| Los jobs no tienen `name:` | El id del job es el nombre del check obligatorio. Cambiarlo rompería la protección de `main` |
| `image` corre con `if: always()` y comprueba `needs.*.result` | GitHub da por bueno un check obligatorio que queda `skipped`. Sin esto, una construcción que falla dejaría `image` saltado, y el PR se podría mergear sin imagen |
| La imagen pasa de un job a otro como un OCI, no se reconstruye | Se publica exactamente lo que escaneó Trivy. `publish-image.sh` sube sus blobs y su manifiesto tal cual y el digest del manifiesto de cada arquitectura es el que exportó buildx |
| `packages: write` y el login en GHCR, solo en `publish`, y solo en los push a `main` | Ni `image-build` ni `image`, que corren con el código de un PR, pueden escribir en el registro |
| `provenance: false` y `sbom: false` en el build | Las atestaciones añaden manifiestos `unknown/unknown` al índice, y el índice tiene que llevar solo las dos arquitecturas |
| Checks ligados a la app que los publica: GitHub Actions (`app_id` 15368) y, para `CodeQL`, GitHub Advanced Security (`app_id` 57789) | Otra app o un token con permiso de estados no puede marcar un check como correcto |
| Rama al día antes del merge (`strict`) | Lo que se mergea es lo que se probó contra el `main` actual |

Validado con actionlint y con zizmor en modo pedantic. zizmor solo deja avisos informativos: jobs sin `name:`, a propósito, y permisos sin comentario.

**Tiempos** (OW-010, 2026-09-28, runners `ubuntu-latest`, con una sola arquitectura; con dos (OW-062) no están medidos):

| | `build` | `secrets-scan` | `image` | Total (reloj) |
|---|---|---|---|---|
| Primera ejecución, sin caches | 1 min 36 s | 10 s | 3 min 19 s | ~5 min |
| Con las caches de Maven y de Docker | 39 s | 10 s | 57 s | 1 min 39 s |

**Casos de fallo comprobados** en el PR de prueba #58, cerrado sin mergear:

- `build` falla con un fichero mal formateado (`spotless:check`).
- `secrets-scan` falla con una clave privada falsa (regla `private-key`).
- El PR queda `BLOCKED`: no se puede mergear.

Push protection de GitHub **no** bloqueó el push de esa clave genérica: gitleaks es la barrera para los secretos sin un patrón de proveedor.

Las construcciones de `image-build` compilan de nuevo dentro de Docker. Con la cache tardan menos de un minuto, así que de momento no compensa pasar el jar del job `build` como artefacto.

### Imagen

Desde OW-062 la imagen es un **índice OCI con `linux/amd64` y `linux/arm64`**: el mismo digest arranca en un servidor x86 y en uno ARM, y `sha-<7>`, `main`, `X.Y.Z` y `X.Y` apuntan a él. El digest que se despliega es el del índice.

```mermaid
flowchart LR
    B["image-build amd64<br/>ubuntu-latest"] --> O1["OCI + Trivy + UID y tamaño"]
    C["image-build arm64<br/>ubuntu-24.04-arm"] --> O2["OCI + Trivy + UID y tamaño"]
    O1 --> A["artefactos image-amd64 e image-arm64<br/>(1 día)"]
    O2 --> A
    A --> I["image<br/>índice en un registro local"]
    I -->|"push a main"| P["publish<br/>índice en GHCR"]
```

- **Cada arquitectura se construye en su runner**, nativo y sin QEMU, con su propia caché de buildx (`scope=image-amd64` e `image-arm64`). Los dos pasan por el mismo Trivy (`CRITICAL`, `HIGH`, `ignore-unfixed`, `exit-code: 1`) y las mismas comprobaciones: una vulnerabilidad alta en cualquiera deja `image` en rojo.
- **El mismo build sale por dos salidas** (`type=docker` y `type=oci`): el daemon sirve para `docker run` y el tamaño, y el OCI es lo que se escanea y se publica. Trivy no lee el `.tar` de un OCI, así que `image-build` lo desempaqueta y le pasa el directorio.
- **`image` nunca se salta.** Corre siempre y falla si `build` o `image-build` no salieron en `success`. GitHub trata un check obligatorio `skipped` como bueno, y sin esto una arquitectura caída no bloquearía el merge.
- **El índice se prueba en cada PR.** [`publish-image.sh`](../../.github/scripts/publish-image.sh) levanta un registro local con la misma imagen (`registry:3.1.4` por digest) que [`deploy/test/registry/compose.yml`](../../deploy/test/registry/compose.yml), de donde lee la referencia, y sube a él cada OCI **tal cual**, blob a blob por la API del registro: no hay `docker load` ni `docker push` que vuelva a comprimir las capas, así que el digest del manifiesto de cada arquitectura es el que exportó buildx. `docker buildx imagetools create` junta los dos en un índice y lo copia al destino con todos sus tags; en GHCR no quedan tags intermedios. Al final comprueba que el índice tiene **exactamente** `linux/amd64` y `linux/arm64` (con los manifiestos subidos, sin atestaciones) y que cada tag lleva el mismo digest. Falla si falta un archivo, si el de `arm64` contiene una imagen `amd64` o si el digest no es el esperado.
- **`publish` sube lo mismo, no lo vuelve a hacer.** Baja los mismos artefactos y ejecuta el mismo script contra `ghcr.io/ricardoord/opswatch`, con `EXPECTED_DIGEST` igual al digest que obtuvo `image`: el índice es determinista, y un digest distinto sería otro contenido.
- **Las etiquetas OCI** `source` y `revision` van en cada imagen. `resolve.sh image` exige que el digest de `sha-<7>` sea un índice con las dos arquitecturas y que `revision` sea el commit en las dos: una imagen anterior a OW-062 (una sola arquitectura) no se promociona ni se despliega.
- **`promote.sh` copia el índice** con `--prefer-index=false`, y el digest no cambia. `release.yml` genera un SBOM CycloneDX por arquitectura (`opswatch-X.Y.Z-amd64.cdx.json` y `opswatch-X.Y.Z-arm64.cdx.json`).
- **Acoplamiento:** `publish-image.sh` lee la imagen del registro de `deploy/test/registry/compose.yml` para que Dependabot la mantenga en un solo sitio. Si ese fichero se mueve o cambia de formato, `image` falla con un mensaje que lo dice.
- **Sin probar hasta que `ci` corra:** que el build de la imagen salga en un runner ARM y que arranque. El arranque en ARM lo cubre `deploy-check` con el servidor compartido (OW-063).

### Otros workflows

| Workflow | Job | Disparador | Check obligatorio | Fase |
|---|---|---|---|---|
| Dependabot (Maven, npm, Docker, Compose, GitHub Actions) | — | Semanal | No | 0 |
| [`codeql.yml`](../../.github/workflows/codeql.yml): CodeQL | `analyze` | PR, push a `main` y los lunes a las 05:30 UTC | Sí (el check `CodeQL` de code scanning) | 5 (OW-042) |
| [`api-contract.yml`](../../.github/workflows/api-contract.yml): comparación del OpenAPI | `openapi-diff` | PR (también al poner o quitar etiquetas) | Sí | 5 (OW-042) |
| [`zap.yml`](../../.github/workflows/zap.yml): API scan de ZAP | `zap` | Push a `main`, los lunes a las 05:17 UTC y a mano | No: no corre en los PR | 5 (OW-042) |
| [`deploy-check.yml`](../../.github/workflows/deploy-check.yml): paquete de despliegue | `shellcheck` y `stack` | PR y push a `main` que cambian `deploy/**`, `.github/scripts/**`, `e2e/smoke/**`, `e2e/support/**`, el `Dockerfile`, `application*.yml`, `DeploymentGuardrails.java`, `IpRangeClassifier.java` (el firewall de salida usa su lista de rangos) o los workflows `deploy-check.yml` y `release.yml` | No, de momento | 6 (OW-056, OW-063) |
| [`release.yml`](../../.github/workflows/release.yml): release y despliegue | `resolve`, `promote`, `staging` y `production` | Push de un tag `vX.Y.Z` y, a mano, `workflow_dispatch` con el `sha` de un commit de `main` (solo llega a staging) | No | 6 (OW-059) |

#### `deploy-check`

`contents: read`, sin secretos del repositorio. Dos jobs que corren a la vez:

- `shellcheck`: `shellcheck -x` sobre todos los `deploy/**/*.sh`, con los de `deploy/test`, y los de `.github/scripts`.
- `stack`, **dos arquitecturas y dos partes en cada una** (OW-063): `amd64` en `ubuntu-latest` y `arm64` en `ubuntu-22.04-arm`, que es la arquitectura y el sistema del servidor. Con `fail-fast: false`: saber si pasa en las dos es lo que dice si un fallo es de ARM. La parte 1 corre `deploy.sh` y `supervise.sh`, los más largos, y la 2 todos los demás que haya en `deploy/test/checks/`: un check nuevo entra solo en la 2. En una sola máquina tardaban más de media hora. Cada ejecución construye la imagen con `docker/build-push-action` (lee la caché de `ci` de su arquitectura, `scope=image-amd64` o `image-arm64`, y no guarda otra) y la pasa a `deploy/test/run.sh` ya hecha. `run.sh` instala `deploy/` como en un servidor, instala un **Caddy en el sistema** (binario oficial, usuario `caddy` y unidad de systemd, con un `Caddyfile` propio y un sitio vecino) al que `caddy-site.sh` añade los dos sitios de OpsWatch, levanta staging y producción con un Mailpit con STARTTLS y autenticación, y ejecuta los checks de su parte. Si algo falla, sube como artefacto (`deploy-check-out-<arquitectura>-<parte>`) la salida de cada check y los logs de los servicios. Detalle: [Docker, prueba en un runner](docker.md#prueba-en-un-runner).
- **El smoke** (`npm run smoke` de `e2e/`) usa el Google Chrome del runner en amd64. Chrome no existe para Linux ARM: en arm64 usa el Chromium de Playwright (`SMOKE_BROWSER=chromium`), instalado en un directorio que también lee root, que es quien corre la pila.

Los checks de hoy son `secrets.sh`, `proxy.sh`, `mail.sh`, `backup.sh`, `egress.sh`, `gate.sh`, `deploy.sh`, `promote.sh`, `smoke.sh` y, desde OW-063, `neighbour.sh`, `supervise.sh` y `limits.sh`. Corren solos, uno detrás de otro, `backup.sh`, `egress.sh`, `gate.sh`, `deploy.sh`, `smoke.sh`, `neighbour.sh`, `supervise.sh` y `limits.sh`: cambian cosas de toda la pila (reinician Docker, paran contenedores, cambian la imagen de un entorno) o gastan el límite de inicios de sesión. `run.sh` usa `sudo`: los secretos son `0400` del UID 10001, y el Caddy del sistema escucha en el 80 y el 443. Con `run.sh checks <nombre>…` se corren solo los que se pidan.

Los tres de OW-063, la regla que manda del [plan del servidor compartido](../../PLAN_SERVIDOR-COMPARTIDO_2026-12-28.md) («OpsWatch no puede tumbar a sus vecinos»):

- [`neighbour.sh`](../../deploy/test/checks/neighbour.sh): un vecino de verdad (un contenedor con `unless-stopped`, un sitio suyo en el mismo Caddy, y otras versiones de `age` y `rclone` en `/usr/local/bin`) tiene que seguir igual durante la instalación, un firewall roto con Docker reiniciado, un sitio de Caddy no válido, un `stop` y la retirada completa de OpsWatch. Un escáner estático comprueba que ningún script hace lo que ninguno hace nunca (reiniciar o parar Docker o Caddy, escribir en `/usr/local/bin`, cambiar `sshd`, borrar imágenes, volúmenes o redes ajenos, `prune`). Cada control, también en rojo: una copia del script sin ese control hace lo que no debe, y la comprobación lo ve.
- [`supervise.sh`](../../deploy/test/checks/supervise.sh): el vigilante. Caída de la aplicación, reinicio de Docker, marca de parado, despliegue en curso y firewall que no se puede aplicar.
- [`limits.sh`](../../deploy/test/checks/limits.sh): los topes de CPU, procesos, memoria y `oom_score_adj` están en el Compose y en los contenedores; tras tres despliegues buenos de staging quedan dos imágenes.

Los cuatro de OW-059:

- [`gate.sh`](../../deploy/test/checks/gate.sh): un `sshd` real, propio, en `127.0.0.1` y otro puerto, con un usuario `opswatch-deploy` temporal y el `sudoers` y las líneas de `authorized_keys` de [`deploy/ssh/`](../../deploy/ssh) (solo cambia el prefijo de la ruta de `gate.sh`). Sesión sin comando, shell, `scp` y `sftp`, inyección (`;`, `&&`, `$( )`, comillas, saltos de línea, espacios de más), versión, digest y hash mal formados, el nombre del otro entorno, reenvío de puertos local y remoto, de agente, variables mandadas con `SendEnv` y `sudo` a otra cosa: todo rechazado y, sobre todo, sin llegar a ejecutar `deploy.sh` (un sustituto anota cada ejecución). Con una clave de control sin `restrict` demuestra que detectaría un reenvío. Comprueba la traducción de cada código de salida con el cliente de `release.yml` y un `status` de punta a punta con el `deploy.sh` de verdad, y que `gate.sh` pone `/opt/opswatch/tools` en el `PATH` de `deploy.sh`. Instala `openssh-server` si falta. Se niega a empezar si el usuario o el `sudoers` ya existen: no es para un servidor.
- [`deploy.sh`](../../deploy/test/checks/deploy.sh): el `deploy.sh` instalado en la pila, con una aplicación falsa (`deploy/test/fake-app`) y las imágenes de verdad. Versión buena, versión que no arranca o no queda sana o dice otra versión (20), sin a qué volver (21), `deploy/` distinto (11), copia previa fallida (12), firewall, imagen, candado ocupado o entorno parado a propósito (13), el primer despliegue de producción sin base de datos, dos despliegues a la vez, `rollback`, un corte de la conexión (`HUP` y tubería cerrada), un `kill -9` a medias y el rollback a la v0.5.0, también con una migración futura en el historial de Flyway. **El rollback a la v0.5.0 solo existe para amd64** (las imágenes anteriores a OW-062 no existen para ARM): se prueba en `ubuntu-latest`, y en arm64 se vuelve a una versión falsa.
- [`promote.sh`](../../deploy/test/checks/promote.sh): contra el registro local de la pila, con índices de `linux/amd64` y `linux/arm64` como los de `ci`, el digest de `X.Y.Z` y de `X.Y` es el de origen, con los mismos manifiestos; un índice con una sola arquitectura y una imagen suelta se detectan (y `resolve.sh image` las rechaza); `X.Y.Z` con otro digest falla y no se mueve; relanzar no cambia nada; `X.Y` no retrocede ante un patch mayor. También los cuatro pasos de `resolve.sh`: el commit está en `main` y el `pom.xml` lleva la versión del tag (`git`, en un repositorio temporal), `ci` pasó en ese commit (`ci`, con un `gh` sustituto), la imagen se construyó desde él (`image`) y el hash de `deploy/` es el que calcula el servidor (`hash`).
- [`smoke.sh`](../../deploy/test/checks/smoke.sh): lanza `npm run smoke` contra staging y producción a través del Caddy del sistema. Debe pasar con lo que hay y fallar cuando algo de lo que vigila no se cumple.

`run.sh up` levanta además un registro local (`registry:3.1.4`, por digest, en `127.0.0.1:15000`) y exporta `TEST_REGISTRY`: las imágenes de prueba tienen ahí un digest, y no sirve a nada más. `stack` instala el Node de `e2e/.node-version` y las dependencias de `e2e/` antes de levantar la pila.

**CodeQL** (`security-events: write` solo en `analyze`; `contents: read` en el resto):

- Un análisis por lenguaje (matriz del job `analyze`, cada uno con su categoría `/language:<lenguaje>`), porque `build-mode` es de toda la llamada a `init`.
- JavaScript y TypeScript (`javascript-typescript`, OW-051) con `build-mode: none`: analiza `frontend/` sin instalar nada.
- Java (`java-kotlin`) con las consultas `security-extended` y `build-mode: manual`: compila con `./mvnw -B compile -Dfrontend.skip` (sin Node: la interfaz no hace falta para compilar Java) y Java 25. Usa el bundle 2.27.7, con la acción `github/codeql-action` 4.39.7 fijada por SHA. CodeQL soporta Java 25 desde la 2.23.1.
- **CodeQL no trae un modelo de `JdbcClient`** (Spring 6.1 en adelante), que es lo que usa el repositorio para el SQL propio. Sin él, `JdbcClient.sql(String)` no cuenta como destino de una inyección SQL y la consulta `java/sql-injection` no vería nada. El repositorio lleva su propio modelo en `.github/codeql/extensions/opswatch-java-models/`, que la acción carga: no se borra. Detalle: [trampas del código](../../CLAUDE.md#trampas-del-código).
- Una alerta falsa se descarta en GitHub con su motivo.

**Comparación del OpenAPI** (`contents: read`):

- Compara `docs/api/openapi.json` del PR con el de su **rama base**, no siempre con `main`: saca el de `origin/<base_ref>` y corre `oasdiff breaking --fail-on ERR`. Corre en todos los PR, sin filtro de rutas, porque es un check obligatorio. Si la rama base aún no tiene el fichero (el PR que lo introdujo), pasa y lo dice.
- Con la etiqueta `breaking-change`, informa y no falla. El workflow escucha `labeled` y `unlabeled` para volver a evaluar. Antes de la 1.0.0 un cambio incompatible se admite así, con su nota en la release ([guía de API](../api/api-guidelines.md#12-openapi)).
- `.github/tools/oasdiff/severity-levels.txt` sube a `ERR` dos cambios que oasdiff trata como informativos: quitar una propiedad opcional de una respuesta (`response-optional-property-removed`) y volverla de solo escritura (`response-optional-property-became-write-only`). springdoc no marca como obligatorios los campos de las respuestas, así que sin esto quitar uno no hacía fallar la comparación.
- oasdiff corre en local, en una imagen sin red (`--network none`). No sube nada a oasdiff.com.
- Como todo check de un `pull_request`, el workflow, el Dockerfile y `severity-levels.txt` se leen del propio PR: un PR que los cambia puede debilitar su propia comparación. Se ve en el diff de la revisión, igual que un cambio en `ci.yml`.

**ZAP** (`contents: read`, sin secretos del repositorio):

- Levanta la aplicación, PostgreSQL y Mailpit con Compose y [`compose.zap.yml`](../../compose.zap.yml), con el perfil `staging`: el más parecido a producción que sigue publicando la especificación. Las claves son las de `scripts/dev-keys.sh`, generadas en el job y montadas en `/run/secrets`.
- `compose.zap.yml` sube el access token a 60 minutos, los rate limits a valores altos (con los de serie, ZAP recibe `429` en el registro y en el login) y apaga el motor y el worker de entregas: lo que el escaneo crea (monitores, canales de webhook) no genera tráfico saliente. Solo vale para una base desechable.
- [`scripts/zap-auth.sh`](../../scripts/zap-auth.sh) registra un usuario con un email único, lee el email de verificación en la API de Mailpit, lo verifica e inicia sesión. El token se enmascara (`::add-mask::`) y solo vive en el paso que lo usa.
- `zap-api-scan.py` recorre `/v3/api-docs`, la especificación que sirve la aplicación levantada, con las reglas de [`.zap/rules.tsv`](../../.zap/rules.tsv) y `-I` (los avisos no hacen fallar al propio script). Es la misma que `docs/api/openapi.json`, porque `OpenApiSpecIT` lo garantiza, y así el escaneo no depende de que el fichero esté al día.
- El job falla si ZAP importa menos URLs que rutas tiene la especificación (un fallo al leerla deja el escaneo casi vacío y en verde), si al terminar el token del escaneo ya no vale (`GET /api/v1/me` distinto de `200`: el escaneo habría seguido sin sesión) o si hay alertas de riesgo alto (`riskcode` 3). Los medios y bajos se revisan en el informe. Sube los informes y `zap.log` como artefacto.
- **Primer escaneo (2026-12-14):** 61 URLs importadas para 42 rutas, reglas activas, 0 altos y 0 medios. Tres avisos de riesgo bajo, corregidos en OW-042: un `500` con un parámetro de query sin nombre, un `500` al pedir `/error` directamente y la falta de `Cross-Origin-Resource-Policy`.

**Imágenes de ZAP y oasdiff por digest, no sus acciones de GitHub.** Decisión de Ricardo del 2026-12-14, que cambia lo que pedía el backlog (`zaproxy/action-api-scan`):

- `zaproxy/action-api-scan` solo envuelve un `docker run`. Con `fail_action: true` falla con cualquier aviso, también los bajos; con `false` no falla nunca. Además abre issues por defecto, lo que pide `issues: write`.
- `oasdiff/oasdiff-action` sube por defecto las dos especificaciones a oasdiff.com, y su Dockerfile usa `tufin/oasdiff` por etiqueta y no por digest.
- Con la imagen, ZAP corre con `-I` y un paso propio falla solo con los altos, y oasdiff corre en local sin subir nada.
- Cada imagen vive en un Dockerfile de una línea (`.github/tools/zap/Dockerfile` y `.github/tools/oasdiff/Dockerfile`) para que Dependabot (`docker`) las mantenga: un `docker run` con el digest dentro del workflow quedaría fuera de Dependabot.
- Versiones: ZAP 2.17.1 y oasdiff 1.44.0, cada una con su digest.
- No hay ADR: son herramientas de CI. Ninguna entra en el jar, en la imagen ni en el runtime, y su elección ya estaba prevista en [seguridad §11](../security/security-architecture.md#11-cadena-de-suministro-y-secretos-en-git) y en el [ADR-004](../adr/ADR-004-security-strategy.md).

## Pipeline de despliegue (Fase 6)

Estado: el código y las pruebas existen desde OW-059; el servidor, los environments de GitHub y una release real no existen hasta OW-060. Ningún tag se ha empujado todavía, así que `release.yml` **no se ha ejecutado de punta a punta**. Lo que sí se ha probado, y dónde, está en [Qué está probado](#qué-está-probado). Decisiones: [ADR-015](../adr/ADR-015-deployment.md).

```mermaid
flowchart LR
    T["push del tag vX.Y.Z"] --> R["resolve<br/>commit en main, pom, ci en verde,<br/>digest de sha-abc1234"]
    D["workflow_dispatch<br/>sha de un commit de main"] --> R
    R --> P["promote (solo tags)<br/>X.Y.Z y X.Y sobre el mismo digest<br/>SBOM y release en borrador"]
    R -->|"solo dispatch"| S
    P --> S["staging<br/>deploy + smoke"]
    S -->|"tag"| A{"aprobación<br/>environment production"}
    A --> PR["production<br/>deploy + smoke"]
    PR -->|"el smoke falla"| RB["rollback<br/>a la versión anterior"]
```

**La imagen se promociona, no se reconstruye.** La etapa de ejecución del `Dockerfile` corre `apk upgrade`: reconstruir en el tag daría una imagen distinta de la que pasaron `e2e` y Trivy. `ci` ya publicó `sha-<7>` al hacer merge a `main`, un índice con amd64 y arm64 ([Imagen](#imagen)); el tag solo le pone nombres nuevos al mismo digest, y el despliegue pide siempre un digest, nunca una etiqueta.

### Los jobs de `release.yml`

[`release.yml`](../../.github/workflows/release.yml) arranca con `permissions: {}` y cada job pide solo lo suyo. Toda entrada pasa por `env`, nunca por `${{ }}` dentro de `run`, y las acciones van fijadas por SHA, las mismas que ya usan los demás workflows. La lógica está en [`.github/scripts/`](../../.github/scripts), no en el YAML, para poder probarla.

| Job | Cuándo | Qué hace | Permisos |
|---|---|---|---|
| `resolve` | Siempre | Comprueba el commit y la versión, que `ci` pasó entero y qué digest tiene su imagen, y calcula el hash de `deploy/` de ese commit (`resolve.sh`) | `contents: read`, `actions: read` |
| `promote` | Solo tags | Pone `X.Y.Z` y `X.Y` sobre el digest del índice, genera un SBOM CycloneDX con Trivy por arquitectura y deja la release en borrador (`promote.sh`) | `contents: write`, `packages: write` |
| `staging` | Siempre que `resolve` salga bien y `promote` salga bien o no corra | Despliega en staging y lanza el smoke. **Sin rollback**: si falla, staging se queda como está para mirarlo | `contents: read` |
| `production` | Solo tags, y solo si `staging` salió bien | Despliega en producción, lanza el smoke y, si el despliegue fue bien y el smoke falla, hace `rollback`. El job queda en rojo igualmente | `contents: read` |

- `workflow_dispatch` pide un `sha` (de 7 a 40 caracteres hexadecimales) y despliega esa imagen **solo en staging**: `production` exige un push de tag. El workflow tiene que lanzarse desde `main`.
- `staging` y `production` usan los environments del mismo nombre y un grupo de `concurrency` por entorno (`deploy-staging`, `deploy-production`) sin cancelar el que está en marcha. Si ya hay uno esperando, GitHub cancela el pendiente más viejo: dos tags seguidos pueden perder el primero, y se relanza.
- Antes de desplegar, cada job instala las dependencias del smoke (`npm ci` en `e2e/`, con el Node de `e2e/.node-version`): si fallan, no se despliega nada. El smoke de cada job tiene un tope de 5 minutos por paso. Un smoke colgado es un fallo del paso y no la cancelación del job, y por eso el rollback de producción sí corre.
- La `promote` se puede relanzar: lo que ya está puesto no se vuelve a poner, y si la release ya existe solo se reemplazan los SBOM.

### Lo que `resolve` comprueba

Con [`resolve.sh`](../../.github/scripts/resolve.sh), en este orden. Si algo falla, no se despliega nada y el mensaje dice qué hacer.

1. **`git`.** En un tag, el evento es el push de `vX.Y.Z` y el commit es el del tag; en `workflow_dispatch`, el workflow corre desde `main` y el commit es el `sha`. En los dos casos el commit tiene que estar en `origin/main`: un tag sobre otra rama no se despliega. En un tag, el `pom.xml` de ese commit lleva exactamente esa versión (la del proyecto, no la de su `parent`); en `workflow_dispatch`, la versión es la del `pom.xml` (`X.Y.Z-SNAPSHOT` mientras no se publique).
2. **`ci`.** La ejecución de `ci.yml` por push a `main` para ese commit terminó bien. Si sigue en curso o no hay ninguna, falla y dice que se vuelva a lanzar cuando termine.
3. **`image`.** Existe `ghcr.io/ricardoord/opswatch:sha-<7>`, es un índice con exactamente `linux/amd64` y `linux/arm64`, y la etiqueta `org.opencontainers.image.revision` de las dos es el commit completo. El digest del índice es el que se promociona y se despliega.
4. **`hash`.** El hash de `deploy/` en ese commit ([`deploy-hash.sh`](../../deploy/bin/deploy-hash.sh), sin `test/`). Es el que `deploy.sh` compara con el instalado en el servidor.

### Los tags de imagen

Con [`promote.sh`](../../.github/scripts/promote.sh):

- `X.Y.Z` y `X.Y` salen sobre el **mismo digest** que `sha-<7>`: el del índice, con sus dos manifiestos. `docker buildx imagetools create` convierte un manifiesto suelto en un índice, y eso cambia el digest: se usa con `--prefer-index=false` (una copia exacta; con un índice de origen también lo es) y después de cada tag se comprueba que el digest del registro es el de origen.
- Si `X.Y.Z` ya existe con otro digest, falla y no mueve nada: un tag de versión no cambia nunca. Con el mismo digest, sigue.
- `X.Y` solo se mueve si no hay un tag de git `vX.Y.Z` con un patch mayor: un parche de una versión vieja no le quita `X.Y` a la más nueva.
- La release de GitHub sale **en borrador**, con las notas generadas y un SBOM por arquitectura, `opswatch-X.Y.Z-amd64.cdx.json` y `opswatch-X.Y.Z-arm64.cdx.json`. La publica una persona.

### Por SSH, con un comando forzado

El pipeline no puede cambiar el servidor. Compose, la plantilla de Caddy y los scripts los instala una persona con `install.sh` (y los sitios en el Caddy del servidor, con `caddy-site.sh`); la clave de CI solo pide desplegar una versión, volver a la anterior o ver el estado, y en un único entorno.

- **Una clave por entorno** en `authorized_keys` del usuario `opswatch-deploy` (sin contraseña ni más permisos): `restrict,command="sudo -n /opt/opswatch/bin/gate.sh staging"` (y la de `prod`). `restrict` quita la shell interactiva, el pty y los reenvíos de puertos, de agente y de X11. [`deploy/ssh/authorized_keys.example`](../../deploy/ssh/authorized_keys.example) es la plantilla.
- **`sudo` solo ejecuta esas dos líneas**, sin comodines ni argumentos de más, y de todo el entorno del cliente solo deja pasar `SSH_ORIGINAL_COMMAND` ([`deploy/ssh/sudoers`](../../deploy/ssh/sudoers)). Es `sudo` y no la clave directa a root: `gate.sh` y `deploy.sh` necesitan root para Docker y el firewall, y así lo único que corre como root es un script corto que valida antes de ejecutar nada.
- **[`gate.sh`](../../deploy/bin/gate.sh)** compara la petición **entera** con una expresión regular, sin `eval` ni partirla con el shell. Acepta solo `deploy <X.Y.Z[-SNAPSHOT]> <sha256:64 hex> <64 hex>`, `rollback` y `status`, con un solo espacio entre palabras. Lo demás, también una sesión sin comando, `scp`, `sftp` o una shell, sale con 10 y no ejecuta nada. Pasa a `deploy.sh` los argumentos ya separados, el entorno de su propio argumento (el de la clave) y un entorno de procesos mínimo (`env -i`): nada de lo que mande el cliente llega a `deploy.sh`.
- **[`deploy-ssh.sh`](../../.github/scripts/deploy-ssh.sh)** es el cliente que usan el workflow y las pruebas. Escribe la clave en un fichero temporal `0600` que borra siempre, verifica la huella del servidor (`StrictHostKeyChecking=yes`, sin leer configuración ni agente de quien lo ejecuta), sale con el código del servidor y lo explica en un `::error::`. 255 es que no se pudo ni conectar.

### `deploy.sh`

[`deploy.sh`](../../deploy/bin/deploy.sh) corre como root, vuelve a validar sus argumentos (no se fía de `gate.sh`) y sale con:

| Salida | Significado |
|---|---|
| 0 | Hecho |
| 10 | Petición no válida (también una `-SNAPSHOT` en producción) |
| 11 | El `deploy/` instalado en el servidor no es el del tag. No cambió nada |
| 12 | Falló la copia previa (solo producción). No cambió nada |
| 13 | Falló otra comprobación previa: firewall, imagen que no se descarga, candado, Docker o `rollback` sin versión anterior; o el entorno está parado a propósito (`supervise.sh stop`, la marca `/etc/opswatch/<entorno>/stopped`). No cambió nada |
| 20 | La versión pedida no quedó lista (o no es la que se pidió) y ya se volvió a la que había |
| 21 | No quedó lista y tampoco hay a qué volver, o la anterior no volvió: el entorno puede estar caído. Hace falta una persona |

Los códigos 13 y 21 no estaban en el contrato del plan y se añadieron al implementarlo.

**Orden de `deploy`:** validar, tomar el candado, comparar el hash con `/opt/opswatch/deploy.sha256` (11), bajar el digest si no está en local (13), aplicar y comprobar el [firewall de salida](docker.md#firewall-de-salida) (13), la copia previa en producción con `backup.sh prod predeploy` (12; si PostgreSQL está parado, antes lo levanta, porque ya no lo hace Docker) y cambiar. Con el entorno parado a propósito, `deploy` y `rollback` salen con 13 al empezar, también tras esperar el candado, y antes de cada `compose up`: un `stop` que llega a mitad de un despliegue gana.

- **Cambiar** es: guardar la versión que está bien, escribir `image.env` (fichero nuevo y `mv`), `docker compose up -d --wait` y comprobar **dentro del contenedor** que la aplicación en marcha usa ese digest, que la readiness responde y que `/actuator/info` (puerto 8081, con `docker exec` y `wget`) publica `build.version` igual a la versión pedida. Así `/actuator/info` no sale del servidor. Si algo falla, guarda las últimas líneas del contenedor en el detalle, restaura el `image.env` de antes, vuelve a levantar y sale con 20 (o 21).
- **Tras un despliegue bueno** borra las imágenes de OpsWatch (solo del repositorio `OPSWATCH_IMAGE_REPO`) que no son la actual ni la anterior de ningún entorno, una a una y sin `-f`; un fallo al borrar no hace fallar el despliegue.
- **El mismo digest, ya sano:** no hace copia ni reinicia nada, y `previous.env` no cambia.
- **La copia previa se salta solo si no hay datos que copiar,** y lo dice («no hay datos que copiar»). Es seguro que no los hay si el volumen `opswatch-prod_postgres-data` no existe (el primer despliegue), o si PostgreSQL está en marcha y contesta que la base `opswatch` no tiene ninguna tabla (la aplicación cayó antes de migrar, por un secreto o el SMTP mal puestos, y el volumen ya existe: sin esto, `backup.sh` moriría en el historial de Flyway y cada reintento daría 12). Con cualquier duda (Docker no contesta, PostgreSQL parado o sin respuesta, alguna tabla) la copia es obligatoria (12).
- **`rollback`:** vuelve al digest de `previous.env`. No hace copia ni mira el hash (no hay tag), pero sí el firewall. Comprueba readiness y digest; la versión solo se compara si la imagen la publica (la v0.5.0 no trae `build.version`). Al acabar bien borra `previous.env`: un segundo `rollback` sale con 13 en vez de volver a la versión mala. Si el rollback falla, vuelve a la versión que había (20).
- **`status`:** una línea `entorno=… version=… digest=… salud=… anterior=…`, sin candado y sin cambiar nada. `version` es `desconocida` si el servidor no la tiene anotada, y `anterior` es `ninguna` si no hay `previous.env`.
- **Un despliegue por entorno a la vez.** `flock` en `/var/backups/opswatch/<entorno>/.deploy.lock`, con una espera de hasta 15 minutos (si se agota, 13: «otro despliegue o una restauración sigue en curso»). `restore.sh` toma el mismo candado antes que el de `backup.sh`, para que un despliegue no arranque la aplicación mientras se renombra la base. El orden es único: primero el despliegue y después la copia.

**Estado en el servidor**, en `/opt/opswatch/<entorno>/` (`install.sh` lo conserva):

| Fichero | Contenido |
|---|---|
| `image.env` | `OPSWATCH_IMAGE=<repositorio>@<digest>` y `OPSWATCH_VERSION=<versión>` (esta puede faltar en una instalación a mano) |
| `previous.env` | La última versión buena anterior, con el mismo formato. Solo cambia si un despliegue sale bien: volver a desplegar el digest que ya corre no la toca |
| `deploying.env` | Fichero de trabajo: la versión que estaba bien, guardada antes de cambiar nada, con `OPSWATCH_OPERATION=deploy` o `rollback`. Se quita al terminar |

**Si el despliegue se corta** (un `kill -9`, un apagón): `deploying.env` sigue ahí. La versión buena se decide con una sola regla (`resolve_good`, para `deploy` y para `rollback`): sin fichero de trabajo, la de `image.env`; con él, la que guardó. Si lo cortado era un `rollback`, el fichero guarda la versión mala y `image.env` ya tenía la buena: vale la de `image.env` si es distinta de la del fichero de trabajo y, si es la misma (el corte llegó antes), la de `previous.env`. Un `rollback` posterior toma esa misma versión, o da 13 si no hay a cuál volver. Un corte de la conexión SSH no corta nada: `deploy.sh` ignora `HUP` y `PIPE`, un mensaje que no se puede escribir no lo mata, y la salida de Docker, de `backup.sh` y de Compose va a un fichero, no a la tubería de SSH. Con el demonio de Docker colgado no se queda esperando con el candado: cada consulta a Docker lleva un tope de 30 segundos y, si no contesta, sale con 13. Si un `deploy` falla y no hay versión anterior, `image.env` se quita, para que nadie tome por buena una versión que nunca funcionó.

**Rollback y estado a mano**, en el servidor y como root: `/opt/opswatch/bin/deploy.sh prod status` y `/opt/opswatch/bin/deploy.sh prod rollback`. No hay un workflow de rollback: la clave de CI solo existe en GitHub, y por eso lo que se hace a mano se hace en el servidor.

**Qué se ve en los registros públicos.** El repositorio es público, así que la salida de `deploy.sh` por SSH, que acaba en los registros de Actions, es solo de mensajes propios: ni líneas de la aplicación, ni salida de Docker o de `backup.sh`, ni IP. El detalle va a `/var/log/opswatch/deploy-<entorno>-<fecha>.log` (`0600`, de root, 20 por entorno) y el mensaje de error dice qué fichero mirar. Cada petición, también las rechazadas, queda en el journal: `journalctl -t opswatch-deploy`.

**Variables solo para las pruebas** (sshd y `sudo` no dejan pasarlas): `OPSWATCH_PREFIX`, `OPSWATCH_ETC`, `OPSWATCH_BACKUPS`, `OPSWATCH_LOGS`, `OPSWATCH_IMAGE_REPO`, `OPSWATCH_DEPLOY_TIMEOUT` (180 s por defecto), `OPSWATCH_LOCK_WAIT` (900 s), `OPSWATCH_EXTRA_COMPOSE_FILE` y `OPSWATCH_EXTRA_ENV_FILE`.

### El smoke

`npm run smoke` en `e2e/`, con [`e2e/smoke/`](../../e2e/smoke) y su propia configuración de Playwright. Solo lecturas, con el Google Chrome del runner (no se instala ningún navegador):

- la interfaz carga sin violaciones de CSP ni errores de consola;
- entra por la interfaz, lee una organización y cierra sesión;
- HSTS y una CSP con nonce, y HTTP redirige a HTTPS;
- `/actuator/info`, `/actuator/prometheus` y `/actuator/health` dan `404` desde fuera, y la readiness responde `UP`;
- en staging (si hay `STAGING_KEY`), sin la clave responde `403`, con ella `200`, las dos con `noindex`, y la readiness sigue abierta sin clave, porque la necesita el despliegue.

**No guarda trazas, capturas, vídeos ni informe, y el workflow no sube artefactos**: el repositorio es público y llevarían la contraseña y la clave. Falla al empezar, sin imprimir valores, si falta una variable obligatoria.

Lleva **un reintento** (`retries: 1`), a diferencia del E2E de la interfaz, que no reintenta nunca: el smoke va por internet y, en producción, un fallo hace volver a la versión anterior; un corte de red de un segundo no debe tirar una versión buena. Un fallo real falla las dos veces.

### Secretos y variables

| Dónde | Secretos | Variables |
|---|---|---|
| Environment `staging` | `DEPLOY_SSH_KEY`, `SMOKE_EMAIL`, `SMOKE_PASSWORD`, `STAGING_KEY` | `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS`, `SMOKE_URL` |
| Environment `production` | `DEPLOY_SSH_KEY`, `SMOKE_EMAIL`, `SMOKE_PASSWORD` | `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS`, `SMOKE_URL` |
| Automático | `GITHUB_TOKEN`, con permisos mínimos por job (`packages: write` solo en `publish` de `ci.yml` y en `promote`; `contents: write` solo en `promote`) | |

- `DEPLOY_HOST` es un **nombre de DNS, no una IP**: las variables de un environment salen en los registros públicos de Actions (a diferencia de los secretos, que GitHub enmascara). `DEPLOY_KNOWN_HOSTS` también es una variable: lleva solo claves públicas del servidor.
- `DEPLOY_SSH_KEY` es la clave privada de ese entorno, y cada clave solo sirve para el suyo. El workflow no pasa `DEPLOY_PORT` ni `DEPLOY_USER`: valen 22 y `opswatch-deploy`.
- `SMOKE_EMAIL` y `SMOKE_PASSWORD` son los de una cuenta de pruebas con una organización, en cada entorno.
- Los secretos de la aplicación (JWT, cifrado, base de datos, SMTP) **no pasan por el pipeline**: el pipeline despliega imágenes, y el servidor ya tiene sus secretos.
- **Los environments se crean antes de empujar el primer tag.** Un job que nombra un environment que no existe lo crea GitHub solo y sin protección: sin aprobación ni restricción de ramas, y sin los secretos. `staging` admite `main` y los tags `v*`; `production`, solo los tags `v*` y la aprobación obligatoria de Ricardo. Un ruleset impide mover o borrar los tags `v*`. Los environments y el ruleset existen desde el 2026-12-28; sus secretos y variables, cuando haya servidor (OW-060, [runbook](runbook.md#210-github-environments-secretos-y-variables)).

### Qué está probado

| Qué | Cómo | Dónde |
|---|---|---|
| `gate.sh`, el `sudoers`, `authorized_keys` y `deploy-ssh.sh` | `checks/gate.sh`, con un `sshd` real, también rompiendo a propósito cada regla que vigila. Probado con `sudo` y con `sudo-rs` (Ubuntu 26.04) | `deploy-check` |
| `deploy.sh`: 0, 10, 11, 12, 13, 20 y 21, el primer despliegue de producción, el candado, el rollback (también a la v0.5.0), el corte de la conexión (`HUP` y tubería cerrada) y `kill -9`, y dos despliegues a la vez | `checks/deploy.sh` | `deploy-check` |
| `deploy.sh`: la base vacía en producción, los topes de 30 s con Docker colgado y la regla de la versión buena tras dos cortes seguidos | Solo en un laboratorio (un contenedor con su propio Docker), no en el repositorio | Sin automatizar |
| `promote.sh` y `resolve.sh` | `checks/promote.sh`, contra un registro local, un repositorio temporal y un `gh` sustituto, con índices de dos arquitecturas | `deploy-check` |
| `publish-image.sh`: el índice de `linux/amd64` y `linux/arm64`, sin reconstruir | En local, contra registros propios: publica el índice (con el digest de cada manifiesto igual al exportado por buildx y el mismo digest en todos los tags) y falla si falta una arquitectura, si una está mal etiquetada o si el digest no es el esperado. En CI lo ejecuta `image` en cada PR, con imágenes reales | `ci` |
| La imagen de verdad, en un runner ARM, y la publicación en GHCR | **Sin probar** hasta que `ci` corra en un PR y en `main` (OW-062). El arranque en ARM lo cubre `deploy-check` (OW-063): la matriz `arm64` | — |
| El smoke | `checks/smoke.sh`, contra la pila del runner (Chrome en amd64, el Chromium de Playwright en arm64) | `deploy-check` |
| El servidor compartido: que OpsWatch no tumba a un vecino con el firewall roto, Docker reiniciado, un sitio de Caddy no válido, un `stop` o su retirada; el vigilante; los topes y la limpieza de imágenes; staging cerrado sin clave | `checks/neighbour.sh`, `checks/supervise.sh`, `checks/limits.sh` y `checks/proxy.sh`, cada control también en rojo, en amd64 y en arm64 (`ubuntu-22.04-arm`, la arquitectura y el sistema del servidor) | `deploy-check` |
| `release.yml` de punta a punta, con sus environments y los SBOM por arquitectura (`TRIVY_PLATFORM`) | **Sin probar.** Necesita un tag y los environments (OW-060). `actionlint` valida el YAML | — |
| El servidor real: el usuario, el `sudoers` y las claves, la huella en `known_hosts`; el Caddy y el firewall con los demás servicios; un reinicio del servidor entero | **Sin probar** (OW-060) | — |

- Tras un despliegue bueno, `deploy.sh` borra las imágenes de OpsWatch que no son la actual ni la anterior de ningún entorno (`rollback` necesita la anterior), una a una y sin `-f`: nunca un `docker image prune` ni nada de otros repositorios. El disco lo vigila `disk-check.sh`.
- Con una sola instancia hay unos segundos de corte mientras arranca la versión nueva. Es aceptable en V1. Un despliegue sin corte (dos instancias detrás de Caddy) es trabajo de la Fase 9, si hace falta.
- **Migraciones:** Flyway las aplica al arrancar la versión nueva. Por las reglas de [expand / contract](../database/migrations.md#cambios-compatibles-hacia-atrás-expand--contract), la versión anterior sigue funcionando con el esquema nuevo, así que **el rollback es redesplegar el digest anterior**, sin tocar la base de datos.
- Staging y producción comparten servidor, con proyectos de Compose, bases de datos y subdominios separados, para mantener bajo el costo ([costos](costs.md)); y el servidor es de más servicios ([ADR-016](../adr/ADR-016-hosting.md)).
- Un despliegue sale con 13 si el entorno está parado a propósito (`supervise.sh stop`): ni el pipeline lo levanta.
