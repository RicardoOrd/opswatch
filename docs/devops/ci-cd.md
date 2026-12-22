# CI/CD

Estado: integración, análisis de seguridad y contrato de la API implementados (OW-010, OW-042); comprobación del paquete de despliegue implementada (OW-056); el resto del despliegue, en diseño (Fase 6) · Última revisión: 2026-12-21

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

- Protección de `main` con los checks obligatorios `build`, `secrets-scan` e `image` (desde OW-010); desde OW-042, `CodeQL` y `openapi-diff`, y desde OW-052, `e2e`. Cada uno está ligado a la app que lo publica: GitHub Actions (`app_id` 15368) en todos menos `CodeQL`, que lo publica code scanning (GitHub Advanced Security, `app_id` 57789). Todos exigen la rama al día con `main` antes del merge. ZAP no es obligatorio: no corre en los PR.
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
    E --> G["docker build"]
    G --> H["Trivy<br/>imagen y dependencias"]
    H --> U["UID 10001 y<br/>tamaño < 200 MB"]
    A --> S["gitleaks<br/>secretos"]
    U --> P{"¿push a main?"}
    P -->|sí| R["push a GHCR<br/>:sha-abc1234 y :main"]
    P -->|no| X["fin"]
```

| Etapa | Herramienta | Falla si |
|---|---|---|
| Compilación | `./mvnw -B compile` con `-Xlint:all -Werror` | Hay errores o warnings. Empezar sin warnings es barato, y mantenerlo también |
| Formato | Spotless (`spotless:check`) | El código no sigue el formato |
| Tests unitarios y de arquitectura | Surefire (`*Test`, y `*Tests`: `ModularityTests` y `ArchitectureRulesTests`) | Falla un test o se viola un límite de módulo |
| Integración | Failsafe (`*IT`) con Testcontainers | Falla un test |
| Imagen | `docker/build-push-action` con cache de GitHub Actions | Falla el build |
| Vulnerabilidades | Trivy (imagen, que incluye las dependencias Java y los secretos en las capas) | `CRITICAL` o `HIGH` con corrección disponible |
| Usuario y tamaño | `docker run --entrypoint id` y `docker save \| gzip` | El UID no es 10001 o la imagen comprimida pesa 200 MB o más |
| E2E de la interfaz | Job `e2e` (OW-052): el jar con el perfil `local`, PostgreSQL y Mailpit, y Playwright en Chromium, WebKit (iPhone 15, tras un proxy HTTPS de prueba) y `ng serve` | Falla un caso, una violación de CSP, un error de consola o una violación `serious` o `critical` de axe. Detalle: [estrategia de testing](../testing/testing-strategy.md#e2e-de-la-interfaz) |
| Secretos | gitleaks | Aparece un secreto en el diff o el historial |

El workflow es [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) (OW-010). Tiene cuatro jobs, y cada uno es un check obligatorio de `main` (los de CodeQL y de la comparación del OpenAPI están en [Otros workflows](#otros-workflows)):

| Job | Qué hace | Permisos |
|---|---|---|
| `build` | `spotless:check` primero, porque un fallo de formato no debe esperar a los tests. Después `npm audit --audit-level=high` sobre `frontend/` (falla con una vulnerabilidad alta o crítica conocida; `actions/setup-node` instala el Node de `frontend/.node-version` y cachea `~/.npm`, que reutiliza el `npm ci` del plugin de Maven) y `./mvnw verify`: compilación sin warnings, unitarios, integración con Testcontainers, `verify()` de Modulith y el frontend (`npm ci`, `api:check`, lint, build y Vitest, con el Node que instala `frontend-maven-plugin`). Sube los informes de tests si falla, y la cobertura y la documentación de módulos siempre | `contents: read` |
| `e2e` | En paralelo con `build` (OW-052). Claves de desarrollo de la ejecución (`scripts/dev-keys.sh`), PostgreSQL y Mailpit con Compose, el jar con la interfaz y la aplicación con el perfil `local`; después Playwright en Chromium, WebKit y `ng serve` (`npm run test:all`). Si falla, sube el informe y las trazas, e imprime el log de la aplicación. Detalle: [estrategia de testing](../testing/testing-strategy.md#e2e-de-la-interfaz) | `contents: read` |
| `secrets-scan` | gitleaks sobre los commits del PR o del push | `contents: read`, `pull-requests: read` (la acción lista los commits del PR) |
| `image` | Solo si `build` pasa. Construye la imagen con la cache de GitHub Actions, salvo la etapa de ejecución, que se construye siempre para que el `apk upgrade` corra en cada build ([docker](docker.md#dockerfile-multi-stage)), y la pasa por Trivy. Comprueba el UID 10001 y el tamaño (menos de 200 MB comprimida). En los push a `main`, publica `ghcr.io/ricardoord/opswatch:sha-<7>` y `:main` | `contents: read`, `packages: write` (el único que puede publicar) |

Decisiones:

| Decisión | Motivo |
|---|---|
| Acciones fijadas por SHA, con la versión en un comentario | Una etiqueta se puede mover a otro commit, un SHA no (T-61). Dependabot actualiza SHA y comentario |
| `persist-credentials: false` en los checkouts | El token no queda en `.git/config`, al alcance de los pasos siguientes |
| Permisos por job, `contents: read` por defecto | Cada job tiene solo lo que usa |
| `cancel-in-progress` solo en los PR | En un PR, un push nuevo cancela la ejecución anterior. En `main` no se cancela: cada merge publica su imagen |
| Solo `build` guarda la caché de Maven; `e2e` y CodeQL la leen (`cache-read-only`) | La guarda el primer job que termina, y nadie la completa después. CodeQL solo compila y acababa antes: la dejaba sin Surefire, cada job lo volvía a pedir a Maven Central y a veces caía con un `429` |
| Comentarios de gitleaks desactivados | Pedirían `pull-requests: write`. El resultado se ve en el check |
| Etiquetas OCI `source` y `revision` | Enlazan el paquete de GHCR con el repositorio y con el commit |
| Los jobs no tienen `name:` | El id del job es el nombre del check obligatorio. Cambiarlo rompería la protección de `main` |
| Checks ligados a la app que los publica: GitHub Actions (`app_id` 15368) y, para `CodeQL`, GitHub Advanced Security (`app_id` 57789) | Otra app o un token con permiso de estados no puede marcar un check como correcto |
| Rama al día antes del merge (`strict`) | Lo que se mergea es lo que se probó contra el `main` actual |

Validado con actionlint y con zizmor en modo pedantic. zizmor solo deja avisos informativos: jobs sin `name:`, a propósito, y permisos sin comentario.

**Tiempos** (OW-010, 2026-09-28, runners `ubuntu-latest`):

| | `build` | `secrets-scan` | `image` | Total (reloj) |
|---|---|---|---|---|
| Primera ejecución, sin caches | 1 min 36 s | 10 s | 3 min 19 s | ~5 min |
| Con las caches de Maven y de Docker | 39 s | 10 s | 57 s | 1 min 39 s |

**Casos de fallo comprobados** en el PR de prueba #58, cerrado sin mergear:

- `build` falla con un fichero mal formateado (`spotless:check`).
- `secrets-scan` falla con una clave privada falsa (regla `private-key`).
- El PR queda `BLOCKED`: no se puede mergear.

Push protection de GitHub **no** bloqueó el push de esa clave genérica: gitleaks es la barrera para los secretos sin un patrón de proveedor.

El job `image` compila de nuevo dentro de Docker. Con la cache tarda menos de un minuto, así que de momento no compensa pasar el jar del job `build` como artefacto.

### Otros workflows

| Workflow | Job | Disparador | Check obligatorio | Fase |
|---|---|---|---|---|
| Dependabot (Maven, npm, Docker, Compose, GitHub Actions) | — | Semanal | No | 0 |
| [`codeql.yml`](../../.github/workflows/codeql.yml): CodeQL | `analyze` | PR, push a `main` y los lunes a las 05:30 UTC | Sí (el check `CodeQL` de code scanning) | 5 (OW-042) |
| [`api-contract.yml`](../../.github/workflows/api-contract.yml): comparación del OpenAPI | `openapi-diff` | PR (también al poner o quitar etiquetas) | Sí | 5 (OW-042) |
| [`zap.yml`](../../.github/workflows/zap.yml): API scan de ZAP | `zap` | Push a `main`, los lunes a las 05:17 UTC y a mano | No: no corre en los PR | 5 (OW-042) |
| [`deploy-check.yml`](../../.github/workflows/deploy-check.yml): paquete de despliegue | `shellcheck` y `stack` | PR y push a `main` que cambian `deploy/**`, el `Dockerfile`, `application*.yml`, `DeploymentGuardrails.java`, `IpRangeClassifier.java` (el firewall de salida usa su lista de rangos) o el propio workflow | No, de momento | 6 (OW-056) |
| Release (`release.yml`) | — | Tag `v*` | — | 6 |

**`deploy-check`** (`contents: read`, sin secretos del repositorio). Son dos jobs que corren a la vez:

- `shellcheck`: `shellcheck -x` sobre todos los `deploy/**/*.sh`, con los de `deploy/test`.
- `stack`: construye la imagen con `docker/build-push-action` (lee la caché de `ci` y no guarda otra) y la pasa a `deploy/test/run.sh` ya hecha. `run.sh` instala `deploy/` como en un servidor, levanta staging y producción detrás de Caddy con certificado interno y un Mailpit con STARTTLS y autenticación, y ejecuta los checks de `deploy/test/checks/` a la vez. Si algo falla, sube como artefacto (`deploy-check-out`) la salida de cada check y los logs de los servicios. Detalle: [Docker, prueba en un runner](docker.md#prueba-en-un-runner).

Los checks de hoy son `secrets.sh`, `proxy.sh`, `mail.sh`, `backup.sh` y `egress.sh`; los dos últimos corren solos, uno detrás de otro. Los de OW-059 (`gate.sh`, `deploy.sh`) serán ficheros nuevos en esa carpeta. `run.sh` usa `sudo`: los secretos son `0400` del UID 10001 y Caddy escucha en el 80 y el 443.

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

```mermaid
flowchart LR
    T["tag vX.Y.Z"] --> B["build + tests<br/>(mismo pipeline)"]
    B --> I["imagen :X.Y.Z<br/>+ SBOM CycloneDX"]
    I --> S["deploy a staging<br/>automático"]
    S --> SM["smoke tests<br/>contra staging"]
    SM --> A{"aprobación manual<br/>GitHub Environment: production"}
    A --> P["deploy a producción"]
    P --> PS["smoke tests<br/>contra producción"]
    PS -->|fallo| RB["rollback<br/>a la versión anterior"]
```

- **Despliegue:** por SSH con una clave dedicada y restringida, guardada como secreto del GitHub Environment. En el servidor: `docker compose pull && docker compose up -d` con la etiqueta de la versión.
- **Migraciones:** Flyway las aplica al arrancar la versión nueva. Por las reglas de [expand / contract](../database/migrations.md#cambios-compatibles-hacia-atrás-expand--contract), la versión anterior sigue funcionando con el esquema nuevo, así que **el rollback es redesplegar la etiqueta anterior**, sin tocar la base de datos.
- **Copia de seguridad antes de desplegar en producción:** `pg_dump` automático como paso del workflow.
- **Smoke tests:** `readiness` en `UP`, login con un usuario de pruebas, lectura de una organización y comparación de la versión en `/actuator/info`.
- **Disponibilidad durante el despliegue:** con una sola instancia hay unos segundos de corte mientras arranca la nueva. Es aceptable en V1. Un despliegue sin corte (dos instancias detrás de Caddy) es trabajo de la Fase 9, si hace falta.
- **Staging y producción en el mismo VPS**, con proyectos de Compose, bases de datos y subdominios separados, para mantener bajo el costo ([costos](costs.md)).

### Secretos del pipeline

| Secreto | Dónde | Quién lo usa |
|---|---|---|
| `GITHUB_TOKEN` | Automático, con permisos mínimos por job | Publicar en GHCR |
| Clave SSH de despliegue | GitHub Environments `staging` y `production` | Solo los jobs de despliegue |
| Host y usuario del servidor | Ídem | Ídem |
| Secretos de la aplicación (JWT, cifrado, base de datos) | **En el servidor**, no en GitHub | La aplicación, a través de Docker secrets |

Los secretos de la aplicación no pasan por el pipeline: el pipeline despliega imágenes y el servidor ya tiene sus secretos.
