# Backlog

Estado: sincronizado con GitHub Issues · Última revisión: 2026-10-02

Este fichero es la **fuente única** de las issues. Cada issue de GitHub se genera a partir de su entrada aquí: si una issue cambia, se cambia aquí y se vuelve a sincronizar con [`scripts/sync-issues.mjs`](../../scripts/sync-issues.mjs) (Node 22 y `gh` autenticado):

```bash
node scripts/sync-issues.mjs         # simulación: muestra qué cambiaría
node scripts/sync-issues.mjs --run   # aplica los cambios
```

El script crea las issues que faltan, actualiza título, cuerpo, etiquetas de tipo y prioridad y milestone, y cierra las entradas marcadas como **Cerrada**. Es idempotente: si GitHub ya coincide, no hace nada. No toca las etiquetas que no gestiona (por ejemplo `bug`). De OW-001 a OW-044, número de issue = número OW + 1 (OW-001 es la #2, porque la #1 es el PR de documentación). Las issues futuras (releases, Fase 6 en adelante) no siguen esa regla: se enlazan por su número real.

**Project de GitHub:** [OpsWatch](https://github.com/users/RicardoOrd/projects/3), público y enlazado al repositorio. Tiene un solo campo propio, `Status`: Backlog, Ready, In Progress, Review y Done. La prioridad y el tipo van en etiquetas y la fase en el milestone, que el Project muestra como campos nativos. `Status` no lo gestiona `sync-issues.mjs`: se mueve a mano al empezar una issue. Los workflows del Project (**Item closed** → Done, **Pull request merged** → Done, **Item added** → Backlog y **Auto-add** para las issues nuevas del repositorio) se activan desde la configuración del Project, porque la API de GitHub no permite activarlos.

**Foco actual: el despliegue de la v1.0.0 — V1 desplegada**, según el [plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md): OW-056 a OW-060. OW-061 (cuentas suspendidas y cierre del registro, [plan](../../PLAN_OW-061_2026-12-28.md)) está **Hecha** y iba antes de abrir el registro en producción. Sigue el [plan del servidor compartido](../../PLAN_SERVIDOR-COMPARTIDO_2026-12-28.md): OW-062 y OW-063, y después OW-060. Antes fue el frontend, según el [plan del frontend](../../PLAN_FRONTEND_2026-12-18.md), sobre lo que dejó construido la v0.5.0 (publicada el 2026-12-17, release #156). La F0 (el [sistema de diseño](../design/README.md) en `docs/design/`, un PR de documentación sin issue, #170) está hecha, OW-051 (la base del frontend), OW-052 (la sesión y la navegación), OW-053 (las pantallas de organizaciones, proyectos y monitores), OW-054 (las de incidentes y canales) y OW-055 (las de miembros e invitaciones, audit log y cuenta) también: la interfaz está completa. La v0.5.0 (OW-037 a OW-042 y OW-046 a OW-050; OW-046 y OW-047 nacieron en su refinamiento, OW-048 en la revisión de OW-037, OW-049 en el plan de OW-046 y OW-050 en la revisión de OW-040), la v0.4.0 (OW-032, OW-033, OW-035, OW-036 y OW-043), la v0.3.0 (OW-024 a OW-030; OW-031 se fusionó en OW-026 y OW-027), la v0.2.0 (OW-019 a OW-022, OW-034 y OW-044), la v0.1.0 (OW-012 a OW-018 y OW-045) y el Sprint 0 están **Hechas**.

## Convenciones

### Estado de una issue

| Estado | Significado | Dónde se ve |
|---|---|---|
| **Ready** | Refinada, en el milestone actual y cumple la [Definition of Ready](definition-of-done.md#definition-of-ready-antes-de-empezar-una-issue). Se puede empezar | Línea de metadatos de la issue. Columna `Ready` del Project |
| **Planned** | Refinada, pero en un milestone futuro. Se revisa al empezar su milestone, porque el trabajo anterior puede cambiarla | Ídem. Columna `Backlog` |
| **Por detallar** | Existe el objetivo, no el detalle. No se empieza hasta refinarla | Ídem. Columna `Backlog` |
| **Hecha** | Implementada y mergeada. La entrada conserva su detalle como registro | Issue cerrada en GitHub. Columna `Done` |
| **Cerrada** | Cerrada sin implementarse como tal: fusionada en otra issue o resuelta fuera del código | Issue cerrada en GitHub |

El trabajo de las Etapas 2 a 5 (Redis, broker, microservicios, analytics) **no tiene issues**: vive en el [roadmap](roadmap.md), en las [decisiones abiertas](../architecture/open-decisions.md) y en los ADR propuestos 009 a 013. Se convierte en issues solo cuando su disparador se cumpla.

### Prioridad (etiquetas `P0` a `P3`)

| Prioridad | Cuándo | Ejemplo |
|---|---|---|
| **P0 · Crítica** | Bloquea todo el trabajo actual, o es un fallo de seguridad o de datos en `main`. Se atiende antes que cualquier otra cosa | OW-002 (sin esqueleto no se puede hacer nada) |
| **P1 · Alta** | Control de seguridad o de correctitud del que dependen otras piezas: autenticación, aislamiento entre organizaciones, SSRF, scheduler, invariante de incidentes, CI y tests | OW-020 (`TargetPolicy`) |
| **P2 · Normal** | Funcionalidad o mejora planificada sin ser crítica para la seguridad | OW-028 (estadísticas) |
| **P3 · Baja** | Mejora deseable que puede posponerse sin riesgo | OW-039 (lista de contraseñas comunes) |

La prioridad indica **importancia**. El **cuándo** lo indica el milestone. Una issue P1 de la v0.3.0 no se empieza antes que una P2 del Sprint 0.

El número `OW-NNN` es un identificador, no un orden: se asigna al crear la issue y no cambia, porque de él sale el número de la issue de GitHub. Una issue que se adelanta a un milestone anterior (OW-034) o que nace al partir otra (OW-044) conserva su número. Dentro de un milestone, el orden lo fijan las dependencias y se escribe al principio de su sección.

### Etiquetas

- **Tipo:** `feature`, `architecture`, `security`, `testing`, `devops`, `documentation`, `performance`, `refactor`, `bug`. Una issue puede tener más de un tipo.
- **Prioridad:** `P0`, `P1`, `P2`, `P3`. Exactamente una por issue.
- No hay etiquetas de fase: la fase la indica el milestone.

### Milestones

Cada fase del roadmap es un milestone. Cerrar un milestone de versión = publicar su release con el [proceso de release](../development/versioning.md#proceso-de-release). **Ninguna issue funcional exige crear un tag.**

| Milestone | Issues | Resultado demostrable |
|---|---|---|
| Sprint 0 — Fundaciones | OW-001 a OW-010 | Esqueleto que arranca con PostgreSQL, rechaza todo con `401` en formato Problem Details y tiene CI en verde |
| v0.1.0 — Identity y organizaciones | OW-012 a OW-018, OW-045 | Registro, login, organizaciones y roles, con el aislamiento entre organizaciones probado |
| v0.2.0 — Proyectos y monitores | OW-019 a OW-022, OW-034, OW-044 | Configurar monitores con la política SSRF aplicada al guardar |
| v0.3.0 — Motor de monitoreo | OW-024 a OW-030 | Checks reales, historial, uptime y métricas, sin duplicados con varias instancias |
| v0.4.0 — Incidentes y notificaciones | OW-032, OW-033, OW-035, OW-036, OW-043 | Una caída = un incidente, un aviso de apertura y uno de resolución |
| v0.5.0 — Endurecimiento de seguridad | OW-037 a OW-042 y OW-046 a OW-050 | Riesgos aceptados de forma temporal cerrados |
| v1.0.0 — V1 desplegada | OW-051 a OW-055 (frontend) y OW-056 a OW-063 (despliegue) | V1 con interfaz web, pública, recuperable y con CD |

La descripción de cada milestone en GitHub repite su objetivo y criterio de cierre del [roadmap](roadmap.md#milestones).

### Formato de cada entrada

Línea de metadatos: `tipos` · prioridad · milestone · estado. Después: Context, Objective, Tasks, Acceptance Criteria, Testing (clasificado por tipo), Security considerations, Dependencies y Definition of Done. La Definition of Done de cada issue solo añade lo específico a la [DoD global](definition-of-done.md).

---

## Sprint 0 — Fundaciones

### OW-001 · Completar la configuración del repositorio
`devops` · P1 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** el repositorio ya existe (2026-09-28) con `main` protegida, merge solo con squash y etiquetas. Faltan las convenciones que ayudan en cada PR.
- **Objective:** repositorio con plantillas, Dependabot y protección de secretos.
- **Tasks:**
  - [x] Repositorio público `RicardoOrd/opswatch`, `.gitignore` y `.gitattributes`.
  - [x] Protección de `main`: PR obligatorio (0 aprobaciones), aplicada también a admins, historial lineal, sin force-push ni borrado, conversaciones resueltas.
  - [x] Merge solo con squash y borrado automático de la rama.
  - [x] Etiquetas de tipo y prioridad.
  - [x] `.editorconfig`.
  - [x] Plantilla de PR con la checklist de la DoD. Plantillas de issue: feature, bug y release (con la checklist del [proceso de release](../development/versioning.md#proceso-de-release)).
  - [x] `dependabot.yml` para Maven y GitHub Actions. El ecosistema Docker se añade en OW-009, cuando exista el Dockerfile.
  - [x] Secret scanning y push protection activos (comprobado con la API). Alertas y actualizaciones de seguridad de Dependabot activadas.
- **Acceptance Criteria:** un PR nuevo muestra la plantilla; la pestaña de issues ofrece las tres plantillas; Dependabot aparece configurado; push protection está activo.
- **Testing:**
  - Manual: la configuración de seguridad del repositorio se comprueba con `gh api repos/RicardoOrd/opswatch --jq .security_and_analysis`. No se hace un push de prueba con un token falso: GitHub solo bloquea los tokens con formato reconocido, y ensuciaría el historial de alertas.
- **Security considerations:** push protection es la primera barrera contra la exposición de secretos (riesgo R-07). Dependabot empieza a vigilar la cadena de suministro desde el primer `pom.xml`.
- **Dependencies:** ninguna.
- **Definition of Done:** estado real de la configuración anotado en [CI/CD](../devops/ci-cd.md).

### OW-002 · Generar el proyecto Spring Boot con las dependencias base
`architecture` · P0 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** hace falta el esqueleto con versiones fijadas y solo las dependencias justificadas para el Sprint 0.
- **Objective:** proyecto Maven que compila, con el wrapper, sin warnings y con las verificaciones abiertas del Sprint 0 resueltas.
- **Tasks:**
  - [ ] Spring Initializr con las capacidades de la [tabla del Sprint 0](sprint-0.md#2-proyecto-spring-boot-ow-002).
  - [ ] Fijar versiones: Java 25, Spring Boot 4.x, Spring Modulith, springdoc, Testcontainers.
  - [ ] Plugins: Spotless (palantir), Surefire y Failsafe, JaCoCo (solo informe), Enforcer, compilador con `-Xlint:all -Werror`.
  - [ ] Resolver las [verificaciones abiertas](sprint-0.md#2-proyecto-spring-boot-ow-002) y anotarlas en los ADR correspondientes.
- **Acceptance Criteria:** `./mvnw verify` y `./mvnw spotless:check` en verde; `./mvnw dependency:tree` no muestra dependencias de fases futuras (OAuth2 Resource Server, HttpClient, Bucket4j, Mail).
- **Testing:**
  - Integración: `ApplicationStartupIT` (se completa en OW-007).
- **Security considerations:** cadena de suministro. Versiones fijadas, sin dependencias `SNAPSHOT` y sin dependencias que todavía no se usan (menos superficie de vulnerabilidades).
- **Dependencies:** ninguna.
- **Definition of Done:** versiones anotadas en el README y en los ADR afectados.

### OW-003 · Declarar los módulos y verificarlos con Spring Modulith
`architecture` `testing` · P1 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** los límites de módulo tienen que romper el build desde el principio ([ADR-003](../adr/ADR-003-spring-modulith.md)).
- **Objective:** los siete módulos declarados con sus dependencias permitidas y verificados en CI.
- **Tasks:**
  - [ ] `package-info.java` por módulo con `allowedDependencies` según [modules.md](../architecture/modules.md#4-reglas-de-dependencia) y `@NullMarked`.
  - [ ] `shared` como módulo `OPEN`.
  - [ ] `ModularityTests` (`verify()` y `Documenter`).
  - [ ] Reglas ArchUnit: sin inyección por campo, sin `Instant.now()`, sin `@Transactional` en `web`.
- **Acceptance Criteria:** una dependencia `monitoring → incident` introducida a propósito en una rama de prueba rompe el build.
- **Testing:**
  - Arquitectura: `ModularityTests` y reglas ArchUnit.
  - Manual: la prueba negativa de los criterios de aceptación.
- **Security considerations:** los límites de módulo son la base de un control de seguridad posterior: la regla "solo `egress` construye clientes HTTP" (OW-024) depende de que los límites se verifiquen en el build.
- **Dependencies:** OW-002.
- **Definition of Done:** la documentación generada por `Documenter` se publica como artefacto de CI (cuando exista OW-010).

### OW-004 · PostgreSQL, Flyway y Docker Compose para desarrollo local
`devops` · P1 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** la aplicación necesita PostgreSQL real desde el primer día. Hibernate nunca toca el esquema.
- **Objective:** `docker compose up -d postgres` y la aplicación conectada con Flyway activo.
- **Tasks:**
  - [x] `docker-compose.yml` con PostgreSQL 18 fijado por digest, healthcheck por TCP y puerto solo en `127.0.0.1`. Dependabot vigila el digest.
  - [x] `application.yml`: `ddl-auto=validate`, `open-in-view=false`, `clean-disabled=true`, UTC.
  - [x] Flyway con `db/migration` (sin migraciones todavía).
  - [x] `.env.example` y `scripts/dev-keys.sh`, que crea `.env` con una contraseña aleatoria y las claves de desarrollo en `secrets/`. El perfil `local` importa `.env`.
- **Acceptance Criteria:** la aplicación arranca con el perfil `local` contra el Compose; borrar el volumen y volver a arrancar funciona; `clean` de Flyway está desactivado incluso en `local`.
- **Testing:**
  - Integración: `ApplicationStartupIT` con Testcontainers: PostgreSQL 18, Flyway sin migraciones pendientes, `ddl-auto=validate` y `clean` rechazado. El contenedor compartido llega en OW-007.
- **Security considerations:** PostgreSQL no se publica fuera de `127.0.0.1`. Ninguna contraseña en ficheros versionados; `.env` ignorado por Git. `clean-disabled` evita borrar una base de datos por un error de configuración.
- **Dependencies:** OW-002.
- **Definition of Done:** instrucciones de arranque del README comprobadas desde un clon limpio.

### OW-005 · Manejo de errores base con Problem Details
`architecture` · P1 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** todos los errores deben tener el mismo formato ([guía de API](../api/api-guidelines.md#8-formato-de-error-problem-details-rfc-9457)).
- **Objective:** jerarquía `DomainException` y traducción uniforme a `application/problem+json`.
- **Tasks:**
  - [x] `ProblemCode` (catálogo con estado y título fijos) y la jerarquía `DomainException` en `shared.error`.
  - [x] `ProblemDetailsHandler` (`@RestControllerAdvice`) para las excepciones de dominio, la validación (`errors[]`), el JSON malformado, las propiedades desconocidas, los parámetros inválidos, el bloqueo optimista, `404`, `405`, `415` y `500`.
  - [x] `ProblemDetailsErrorController` para los errores fuera de Spring MVC (`/error`).
  - [x] `AuthenticationEntryPoint` y `AccessDeniedHandler` que delegan en el mismo handler. Se conectan al `SecurityFilterChain` en OW-008.
  - [x] `PageResponse<T>`.
  - [x] Mensajes de la API en inglés (locale fijo) y propiedades JSON desconocidas rechazadas.
- **Acceptance Criteria:** cada tipo de error devuelve el `code` del catálogo y el `requestId`; un `500` no revela ni la clase ni el mensaje de la excepción.
- **Testing:**
  - Slice (`@WebMvcTest`): `ProblemDetailsHandlerTest`, con un controlador de prueba (solo en `src/test`) que lanza cada excepción. Es un test de serialización, no de persistencia, así que no necesita PostgreSQL.
  - Seguridad: el `500` no contiene stack trace, SQL ni nombres de clase; el entry point de Spring Security produce el mismo formato.
- **Security considerations:** fuga de información por errores (T-17 del threat model). Los errores de autenticación no distinguen causas que ayuden a un atacante.
- **Dependencies:** OW-002.
- **Definition of Done:** el catálogo de códigos de la guía de API coincide con el código.

### OW-006 · Logging estructurado, request id, perfiles y salvaguardas de arranque
`devops` `security` · P2 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** hace falta trazabilidad por petición y configuración segura por entorno.
- **Objective:** logs correlacionables y perfiles que fallan si están mal configurados.
- **Tasks:**
  - [ ] `RequestIdFilter` (valida el header entrante, lo pone en el MDC y lo devuelve en la respuesta).
  - [ ] JSON ECS en `staging` y `production`; texto en `local`.
  - [ ] Ficheros por perfil ([entornos](../devops/environments.md)).
  - [ ] Validador de salvaguardas de arranque con las reglas aplicables ya (CORS, `ddl-auto`, `clean-disabled`, secretos obligatorios, Swagger).
  - [ ] Beans `Clock` y `RandomGenerator`.
- **Acceptance Criteria:** cada línea de log de una petición lleva `requestId`; un `X-Request-Id` con caracteres no permitidos o de más de 64 caracteres se sustituye; `production` con CORS `*` no arranca.
- **Testing:**
  - Unitarios: `RequestIdFilterTest`.
  - Seguridad: `ProductionGuardrailsTest`, un contexto por regla.
- **Security considerations:** el `requestId` entrante se valida para evitar la inyección en los logs (saltos de línea, secuencias de control). Las salvaguardas impiden desplegar producción con configuración de desarrollo.
- **Dependencies:** OW-002.
- **Definition of Done:** catálogo de propiedades actualizado con lo implementado.

### OW-007 · Infraestructura de tests con Testcontainers
`testing` · P1 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** sin H2. Los tests de integración usan PostgreSQL real y deben ser rápidos ([estrategia](../testing/testing-strategy.md#testcontainers)).
- **Objective:** un contenedor compartido, Surefire y Failsafe separados y convenciones claras.
- **Tasks:**
  - [x] `PostgresTestcontainer` con `@ServiceConnection`: un contenedor por JVM que sobrevive al cierre de cualquier contexto, con la imagen leída de `docker-compose.yml` (la única fuente: Dependabot actualiza el digest ahí).
  - [x] Surefire (`*Test`, `*Tests`) y Failsafe (`*IT`): los valores por defecto del `pom.xml` de Spring Boot, declarados en OW-002.
  - [x] `ApplicationStartupIT` (existe desde OW-004) usa `PostgresTestcontainer` y arranca la aplicación en puertos aleatorios reales.
  - [x] Nota en la [estrategia de testing](../testing/testing-strategy.md#rapidez) sobre la reutilización del contenedor en local.
- **Acceptance Criteria:** `./mvnw test` no arranca Docker; `./mvnw verify` sí; un solo contenedor de PostgreSQL por ejecución de la JVM. `ApplicationStartupIT` comprueba además, con la aplicación arrancada en puertos reales: `readiness` en `UP` en el puerto 8081, `/actuator/env` → `404` (heredado de OW-008) y una línea de log de una petición con su `requestId` (heredado de OW-006).
- **Testing:**
  - Integración: `ApplicationStartupIT` (PostgreSQL 18, Flyway, `ddl-auto=validate`, `clean` rechazado, readiness, `/actuator/env` → `404` y el `requestId` en el log de una petición) y `PostgresTestcontainerIT` (un solo contenedor para dos contextos distintos, vivo tras cerrarlos).
- **Security considerations:** la configuración solo para tests (`allowed-private-cidrs`, controladores de prueba, dobles de `EmailSender`) vive en `src/test` y en el perfil `test`, nunca en el código de producción; las salvaguardas de OW-006 impiden activarla en `production`. Probar contra la misma imagen de PostgreSQL que producción evita falsos verdes.
- **Dependencies:** OW-004.
- **Definition of Done:** tiempo de `./mvnw verify` anotado como baseline: 28 s en local ([estrategia de testing](../testing/testing-strategy.md#rapidez)).

### OW-008 · Seguridad base: denegar por defecto, cabeceras y CORS
`security` · P1 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** la seguridad es la base, no un añadido ([arquitectura de seguridad](../security/security-architecture.md)).
- **Objective:** todo cerrado salvo `health` y la documentación de la API en `local` y `staging`.
- **Tasks:**
  - [x] `SecurityFilterChain` sin estado: CSRF desactivado para la API con Bearer (justificado en un comentario), sin formulario de login ni HTTP Basic, y sin el usuario en memoria de Spring Boot.
  - [x] Cabeceras de seguridad de la [arquitectura de seguridad](../security/security-architecture.md#cabeceras-de-seguridad-respuestas-de-la-api). Swagger UI tiene su propia cadena, sin la CSP estricta.
  - [x] CORS desde `opswatch.security.cors.allowed-origins`.
  - [x] Actuator en el puerto 8081 con solo `health` e `info`.
- **Acceptance Criteria:** `GET /api/v1/cualquier-ruta` sin token → `401` con Problem Details; las cabeceras de seguridad están presentes; un origen no permitido no recibe cabeceras CORS. `GET :8081/actuator/env` → `404` necesita la aplicación arrancada y se comprueba en OW-007.
- **Testing:**
  - Seguridad (slice `@WebMvcTest`): `SecurityConfigurationTest`, con `401` en Problem Details, denegación por defecto, cabeceras, CORS con origen permitido y rechazado, sin form login ni HTTP Basic, y la documentación de la API fuera de la CSP estricta.
- **Security considerations:** denegar por defecto hace que un endpoint nuevo olvidado quede cerrado, no abierto. Exponer Actuator de más filtra configuración (T-53).
- **Dependencies:** OW-005.
- **Definition of Done:** la sección 6 de la arquitectura de seguridad refleja la configuración real.

### OW-009 · Dockerfile multi-stage y endurecimiento del contenedor
`devops` `security` · P2 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** imagen pequeña, no root y sin secretos ([Docker](../devops/docker.md)).
- **Objective:** imagen reproducible con healthcheck.
- **Tasks:**
  - [x] Dockerfile multi-stage con capas de Spring Boot, imágenes base fijadas por digest y healthcheck contra `liveness`.
  - [x] `.dockerignore` como lista de permitidos (`.mvn/`, `mvnw`, `pom.xml`, `src/main/`).
  - [x] Servicio `app` en Compose (`read_only`, `cap_drop`, `no-new-privileges`, límites de CPU y memoria y `stop_grace_period` para el apagado ordenado).
  - [x] Medir el tamaño de la imagen: 138 MB comprimida y 299 MB sin comprimir. `jlink` evaluado y aplazado ([Docker](../devops/docker.md#tamaño)).
  - [x] Añadir el ecosistema `docker` a `.github/dependabot.yml`, para que vigile las imágenes base fijadas por digest.
- **Acceptance Criteria:** `docker run --rm --entrypoint id opswatch:local` muestra el UID 10001; el contenedor llega a *healthy*; `docker history` no muestra secretos; la imagen pesa menos de 200 MB comprimida. El criterio inicial era menos de 250 MB sin comprimir, y se cambió en OW-009 con las mediciones de [Docker](../devops/docker.md#tamaño).
- **Testing:**
  - Manual y en CI: build de la imagen y los tres criterios de aceptación.
- **Security considerations:** proceso no root y código de la aplicación propiedad de root (un proceso comprometido no puede modificarlo); imagen base fijada por digest; sin secretos en `ARG`, `ENV` ni en las capas (T-51, T-52).
- **Dependencies:** OW-004.
- **Definition of Done:** tamaño anotado en `docker.md`.

### OW-010 · Pipeline de CI inicial
`devops` · P1 · Milestone: Sprint 0 — Fundaciones · **Hecha**

- **Context:** `main` debe estar siempre verde de forma verificable.
- **Objective:** CI con compilación, formato, tests, secretos, imagen y escaneo de vulnerabilidades.
- **Tasks:**
  - [x] `ci.yml` con los jobs `build`, `secrets-scan` e `image` ([CI/CD](../devops/ci-cd.md)).
  - [x] Acciones fijadas por SHA, `permissions` mínimos por job y `persist-credentials: false`. Validado con actionlint y zizmor.
  - [x] Trivy, que falla ante `CRITICAL` o `HIGH` con corrección disponible. En la primera pasada detectó 3 CVE críticas de Tomcat y 1 alta de jackson-databind, corregidas fijando parches por encima de Boot 4.1.1.
  - [x] Publicación en GHCR en los push a `main` (`:sha-<7>` y `:main`), además de la comprobación del UID y del tamaño de la imagen.
  - [x] `build`, `secrets-scan` e `image` como checks obligatorios en la protección de `main`, ligados a la app GitHub Actions y con la rama al día.
- **Acceptance Criteria:** un PR mal formateado falla; un PR con una clave privada falsa falla en gitleaks; un merge a `main` publica `ghcr.io/ricardoord/opswatch:sha-…`; un PR con los checks en rojo no se puede mergear.
- **Testing:**
  - Manual: PR de prueba #58, que falló por formato y por la clave falsa y quedó bloqueado. `verify()` de Modulith, comprobado en local con una dependencia prohibida.
- **Security considerations:** `packages: write` solo en el job `image`; acciones fijadas por SHA contra la manipulación de acciones de terceros (T-61); ningún secreto de la aplicación en el pipeline.
- **Dependencies:** OW-003, OW-007, OW-009.
- **Definition of Done:** tiempo total del pipeline anotado (unos 5 min en frío y 1 min 39 s con caches); la [configuración de GitHub](../devops/ci-cd.md) refleja los checks obligatorios.

### OW-011 · Publicar la documentación de diseño
`documentation` · P1 · Milestone: Sprint 0 — Fundaciones · **Cerrada**

Hecha el 2026-09-28: documentación publicada en el PR #1, issues creadas desde este backlog y enlaces internos verificados con un script.

---

## v0.1.0 — Identity y organizaciones

### OW-012 · Registro de usuarios
`feature` `security` · P2 · Milestone: v0.1.0 — Identity y organizaciones · **Hecha**

- **Context:** primer caso de uso real. Fija el patrón que seguirán los demás: DTO, servicio, dominio, migración y tests de API. Del Sprint 0 ya existen la cadena de seguridad que deja pasar `/api/v1/auth/**` sin autenticación, el rechazo de propiedades desconocidas en Jackson y los errores en Problem Details.
- **Objective:** `POST /api/v1/auth/register` según el [catálogo](../api/endpoints-v1.md#autenticación-identity).
- **Tasks:**
  - [x] Migración `V1__identity_create_users` con el [DDL](../database/database-design.md#9-ddl-preliminar).
  - [x] `IdGenerator` en `shared`: UUIDv7 (RFC 9562) con el `Clock` inyectado y `SecureRandom`. El id se asigna al construir la entidad, no al guardarla ([decisión](../database/database-design.md#3-uuid-o-bigint)).
  - [x] Entidad `User` con sus invariantes: email normalizado a minúsculas, solo ASCII imprimible y de hasta 254 caracteres; nombre de 1 a 100 caracteres sin caracteres de control ni de formato bidireccional. `version` es un `Long` nulo hasta el primer guardado, para que Spring Data inserte sin un `SELECT` previo.
  - [x] `RegistrationService` con `DelegatingPasswordEncoder`: bcrypt con el coste de `opswatch.security.password.bcrypt-strength` (12, y 4 en el perfil `test`). Hashea fuera de una transacción, para no retener una conexión durante los 250 ms de bcrypt.
  - [x] Validación de la contraseña: de 12 caracteres a 72 bytes UTF-8 (`PasswordRules` y la restricción `@PasswordPolicy`).
  - [x] Email duplicado → `409 conflict`, también cuando dos registros con el mismo email llegan a la vez: la violación de `ux_users_email` se traduce al mismo error.
  - [x] `RegisterUserRequest.toString()` oculta la contraseña ([logs y datos sensibles](../security/security-architecture.md#9-logs-y-datos-sensibles)). El nombre sigue la [convención de DTOs](../api/api-guidelines.md#6-dtos).
  - [x] Primer builder de test (`aUser()`), según la [convención](../testing/testing-strategy.md#convenciones); aplazado desde OW-007, que no tenía entidades.
  - [x] `DeploymentGuardrails`: `staging` y `production` no arrancan con un coste de bcrypt menor que 12, para que el 4 de los tests nunca llegue a un despliegue. Añadido durante la implementación.
- **Acceptance Criteria:** `201` con el usuario sin hash y `Location: /api/v1/me`; un email duplicado, sin distinguir mayúsculas, da `409`; una contraseña de 73 bytes da `400`; el hash guardado empieza por `{bcrypt}`; `RegisterUserRequest.toString()` no contiene la contraseña.
- **Testing:**
  - Unitarios: invariantes de `User`, validación de la contraseña (límites de 12 caracteres y 72 bytes con caracteres multibyte), `IdGenerator` (versión 7, variante RFC y orden por instante con un `Clock` fijo) y `toString()` de `RegisterUserRequest`.
  - Integración: `UserRepositoryIT` (índice único de email, inserción sin `merge`) y `RegistrationServiceIT` (dos registros simultáneos con el mismo email, 20 repeticiones: siempre una cuenta y un `409`).
  - API: `RegistrationApiIT` (`201`, `400` con `errors[]`, `409`, propiedad desconocida → `400`, log sin la contraseña ni el hash, documentación OpenAPI).
- **Security considerations:** el hash nunca sale en respuestas ni en logs; las propiedades desconocidas se rechazan (mass assignment). La contraseña se mide en bytes antes de hashear, porque bcrypt ignora lo que pasa de 72. El email solo admite ASCII imprimible: así pasarlo a minúsculas da lo mismo en Java y en PostgreSQL, y no caben caracteres parecidos a otros. El nombre rechaza los caracteres de formato bidireccional, que permitirían disfrazarlo ante otros miembros. Enumeración de emails aceptada hasta la Fase 5 (T-06), mitigada por el rate limit de OW-015.
- **Dependencies:** Sprint 0 (cerrado).
- **Definition of Done:** endpoint documentado en OpenAPI con sus errores; el [diseño de base de datos](../database/database-design.md#3-uuid-o-bigint), el [modelo de dominio](../architecture/domain-model.md) y los [estándares de código](../development/code-standards.md) describen igual la generación de ids.

### OW-013 · Login con access token JWT
`feature` `security` · P1 · Milestone: v0.1.0 — Identity y organizaciones · **Hecha**

- **Context:** [ADR-004](../adr/ADR-004-security-strategy.md): JWT RS256 de 15 minutos validado por el Resource Server de Spring Security. `GET /api/v1/me` devuelve solo los datos del usuario: `identity` no puede depender de `organization` ([módulos](../architecture/modules.md)), y las organizaciones del usuario con su rol ya salen en `GET /api/v1/organizations` (OW-016).
- **Objective:** `POST /api/v1/auth/login` que emite el access token, y validación del JWT en toda la API.
- **Tasks:**
  - [x] Dependencia del Resource Server (versión gestionada por Boot). En Boot 4 el starter es `spring-boot-starter-security-oauth2-resource-server`; `spring-boot-starter-oauth2-resource-server` está deprecado.
  - [x] `JwtEncoder` y `JwtDecoder` con las propiedades `opswatch.security.jwt.*` del [catálogo](../devops/environments.md#seguridad): `kid`, `iss`, `aud`, RS256 fijado y 30 s de tolerancia de reloj. El decoder solo acepta RS256 con las claves propias y valida `exp`, `iss`, `aud` y que `sub` sea un UUID con el `Clock` inyectado. Cambio respecto al plan: el `kid` es la huella RFC 7638 de la clave y la clave pública se deriva de la privada, así que no se configuran y no pueden contradecirse. Para rotar basta `previous-public-key`.
  - [x] Los rechazos del Resource Server (token ausente, inválido o caducado) salen como `401` en Problem Details, con el `AuthenticationEntryPoint` de OW-008. Un token rechazado lleva `WWW-Authenticate: Bearer error="invalid_token"` (RFC 6750), sin el motivo.
  - [x] `AuthenticationService` con hash señuelo para emails inexistentes, generado al arrancar con el mismo coste que los hashes reales. Un usuario `DISABLED` recibe el mismo `401 invalid-credentials`. Cada intento cuesta exactamente una comprobación de bcrypt; una contraseña de más de 72 bytes no la hace en ningún caso. Los fallos se registran como evento de seguridad `auth.login.failed`, con el email solo como hash.
  - [x] `CurrentUser` en `shared.security`, como parámetro de los controladores.
  - [x] `GET /api/v1/me` (id, email, nombre y fecha de alta).
  - [x] Claves: el perfil `local` lee las de `secrets/` con `configtree` (`scripts/dev-keys.sh` ya las genera; el servicio `app` de Compose monta la carpeta); los tests generan su propio par al arrancar (`TestJwtKeys`). Los despliegues leen los Docker secrets de `/run/secrets/`.
  - [x] Arranque sin claves: sin clave privada o `issuer`, o con una clave RSA de menos de 2048 bits, la aplicación no arranca **en ningún entorno** (validación de `JwtProperties` y `JwtKeys`), no solo en `staging` y `production`. `DeploymentGuardrails` añade que el `issuer` de un despliegue sea `https`.
- **Acceptance Criteria:** un login correcto da un token que sirve en `GET /api/v1/me`; unas credenciales erróneas o un usuario deshabilitado dan `401 invalid-credentials`, con el mismo cuerpo exista o no el email y una diferencia de tiempo mediana inferior a 50 ms entre los dos casos; un token inválido da `401` en Problem Details; un despliegue sin claves no arranca.
- **Testing:**
  - Seguridad: `JwtSecurityIT` con firma alterada, payload cambiado bajo una firma válida, `alg: none`, HS256 firmado con la clave pública, token caducado y sin `exp`, `iss` o `aud` incorrectos, `sub` que no es un UUID, `kid` desconocido y clave ajena con el `kid` propio (todos → `401`), más la tolerancia de 30 s.
  - API: `LoginApiIT` con login correcto, incorrecto, de un email inexistente y de un usuario deshabilitado (mismo cuerpo), la diferencia de tiempo mediana, `GET /api/v1/me`, el log sin email ni contraseña y la documentación OpenAPI.
  - Unitarios: `AuthenticationServiceTest` (una comprobación de bcrypt por intento, señuelo con el coste real), `JwtKeysTest`, `JwtConfigurationTest` (arranque sin claves o con una clave débil), `CurrentUserArgumentResolverTest` y la regla nueva de `DeploymentGuardrails`.
- **Security considerations:** algoritmo fijado contra la confusión de algoritmos (T-04); el token no lleva roles, así que la autorización nunca se basa en datos del token; la clave privada solo se lee de un secreto. El hash señuelo con el coste real evita que el tiempo de respuesta revele qué emails existen. Un access token emitido antes de deshabilitar al usuario vale hasta caducar (15 minutos como máximo): es el compromiso aceptado en ADR-004; el refresh sí se corta (OW-014).
- **Dependencies:** OW-012.
- **Definition of Done:** el flujo de autenticación de la arquitectura de seguridad coincide con lo implementado.

### OW-014 · Refresh token con rotación, detección de reutilización y logout
`feature` `security` · P1 · Milestone: v0.1.0 — Identity y organizaciones · **Hecha**

- **Context:** refresh token opaco en una cookie `HttpOnly`, que rota en cada uso y detecta la reutilización.
- **Objective:** `POST /api/v1/auth/refresh` y `POST /api/v1/auth/logout`, más la revocación de todas las sesiones de un usuario que usa el cambio de contraseña (OW-045).
- **Tasks:**
  - [x] Migración `identity_create_refresh_tokens`, igual al DDL del [diseño de base de datos](../database/database-design.md#9-ddl-preliminar).
  - [x] El login de OW-013 abre una familia y emite el primer refresh token.
  - [x] `RefreshTokenService`: emitir, rotar con `SELECT … FOR UPDATE`, detectar la reutilización, revocar la familia y revocar todas las familias de un usuario (`revokeAllOf`, para OW-045). Las reglas de rotación y de familia viven en la entidad `RefreshToken`. La revocación por reutilización se confirma aunque la petición termine en `401`, y se registra como evento de seguridad `auth.refresh.reuse_detected`.
  - [x] Cookie con `HttpOnly`, `Secure`, `SameSite=Strict` y `Path=/api/v1/auth`. Su `Max-Age` es lo que le queda al token; el logout la borra con `Max-Age=0`.
  - [x] Comprobación del header `Origin` en refresh y logout (`TrustedOrigins`): solo se aceptan el origen de `opswatch.security.jwt.issuer` y los de `opswatch.security.cors.allowed-origins`. Una petición sin `Origin`, o con `Origin: null`, se rechaza. Además, los dos endpoints solo aceptan `Content-Type: application/json` (la tercera capa de la [arquitectura de seguridad](../security/security-architecture.md#csrf)); el cuerpo se ignora.
  - [x] Un usuario `DISABLED` no refresca: `401` y su familia revocada (`USER_DISABLED`).
  - [x] Job de purga de tokens vencidos (`RefreshTokenPurgeJob`), diario con `opswatch.retention.cron`, en lotes de `batch-size` y con `refresh-tokens-grace` de gracia. Un token rotado se conserva hasta caducar, para seguir detectando su reutilización. Sin lock entre instancias: borrar es idempotente.
- **Acceptance Criteria:**
  - Refresh → token nuevo, y el anterior deja de servir.
  - Reutilizar el anterior → `401` y la familia entera revocada.
  - Logout → cookie borrada y familia revocada.
  - Refresh de un usuario deshabilitado → `401`.
  - `Origin` ajeno o ausente → `403`.
  - Dos refresh concurrentes con el mismo token (50 repeticiones): exactamente uno recibe `200`, el otro `401`, y la familia queda revocada en todos los casos. Es el comportamiento estricto elegido: dos pestañas que refrescan a la vez cierran la sesión (compromiso documentado en ADR-004).
- **Testing:**
  - Unitarios: lógica de rotación y de familias (`RefreshTokenTest`) y orígenes permitidos (`TrustedOriginsTest`).
  - Integración (concurrencia): `RefreshTokenIT` con PostgreSQL real: la carrera de dos refresh (50 repeticiones), la revocación de todas las sesiones de un usuario y la purga.
  - Seguridad y API: `RefreshApiIT` con los atributos de la cookie, rotación, reutilización, logout, usuario deshabilitado, `Origin` ajeno, ausente o `null` → `403` sin gastar el token, formulario → `415`, el token en claro nunca se guarda ni aparece en el log, y la documentación OpenAPI.
- **Security considerations:** solo se guarda el SHA-256 del token; la reutilización genera un evento de seguridad; `FOR UPDATE` evita que una carrera emita dos tokens válidos de la misma familia (T-03, T-09). La comprobación de `Origin` es defensa en profundidad sobre `SameSite=Strict`: los navegadores siempre envían `Origin` en un `POST`, así que rechazar su ausencia solo afecta a clientes que no son navegadores, que pueden añadirlo.
- **Dependencies:** OW-013.
- **Definition of Done:** cubiertos T-03 y T-09 del threat model.

### OW-015 · Rate limiting de los endpoints de autenticación
`security` · P1 · Milestone: v0.1.0 — Identity y organizaciones · **Hecha**

- **Context:** protección contra fuerza bruta y credential stuffing, sin bloquear cuentas. `application-deployed.yml` usaba `server.forward-headers-strategy=framework`, que acepta `X-Forwarded-For` de cualquier cliente que llegue a la aplicación: solo la red impedía falsear la IP.
- **Objective:** los límites de autenticación de la [tabla de rate limiting](../security/security-architecture.md#8-rate-limiting) con Bucket4j en memoria: login por IP y por email, registro por IP y refresh por IP.
- **Tasks:**
  - [x] Dependencia `com.bucket4j:bucket4j_jdk17-core` 8.20.0, confirmada con Ricardo. Caffeine, gestionado por Boot, para la cache.
  - [x] `AuthRateLimiter` con los límites `opswatch.security.rate-limit.*` del [catálogo](../devops/environments.md#seguridad) (`RateLimitProperties`, formato `10/1m`), llamado por `AuthController` antes de cualquier otro trabajo. La clave por email usa el email normalizado; la clave por IP agrupa las IPv6 por /64. Un intento que rechaza el límite por IP no cuenta contra el email.
  - [x] Buckets en una cache acotada de Caffeine: 10 000 claves por límite y expiración tras un periodo sin uso, cuando el bucket ya está lleno. Sin límite, millones de IP o de emails distintos agotarían la memoria.
  - [x] `429 rate-limited` con `Retry-After` en segundos redondeados hacia arriba y Problem Details (`RateLimitExceededException`). Un evento de seguridad `auth.rate_limited` por ráfaga, no por petición.
  - [x] IP real: `server.forward-headers-strategy=native` con `server.tomcat.remoteip.internal-proxies` limitado a Caddy, en notación CIDR y desde el entorno, porque la IP de Caddy cambia con la red de cada entorno. `DeploymentGuardrails` exige las dos. Corregidas la [arquitectura de seguridad](../security/security-architecture.md#5-transporte), el [catálogo](../devops/environments.md) y [Docker](../devops/docker.md#producción) (Caddy con IP fija).
- **Acceptance Criteria:** el undécimo login por minuto desde una IP → `429`; el sexto intento por minuto contra un mismo email desde IPs distintas, aunque cambien las mayúsculas → `429`; el sexto registro en una hora desde una IP → `429`; el refresh número 31 en un minuto desde una IP → `429`; un `X-Forwarded-For` que no llega desde el proxy de confianza no cambia la IP usada.
- **Testing:**
  - Unitarios: `AuthRateLimiterTest` (límites, relleno, IPv6, expiración, un evento por ráfaga) y `RateLimitTest` (formato y valores por defecto del catálogo).
  - Integración: `AuthRateLimitIT` con `MutableClock`, contra el servidor real y no MockMvc, porque la IP la resuelve el `RemoteIpValve` de Tomcat. Tiene su propio contexto: el perfil `test` sube los límites porque todas las peticiones de MockMvc llegan desde 127.0.0.1.
  - Seguridad: suplantación de IP con `X-Forwarded-For`, con la configuración de servidor de `application-deployed.yml` y no la de los tests. 127.0.0.2 hace de Caddy y 127.0.0.1 de cualquier otro host.
- **Security considerations:** sin bloqueo de cuentas, para que un atacante no pueda dejar fuera a la víctima; `X-Forwarded-For` solo desde proxies de confianza; la cache acotada evita que el propio limitador sea una vía de agotamiento de memoria. Límite conocido: con varias instancias, los límites en memoria se multiplican (ADR-009).
- **Dependencies:** OW-013 y OW-014 (el límite de refresh necesita su endpoint).
- **Definition of Done:** la arquitectura de seguridad y el catálogo de propiedades describen la configuración de proxies que existe.

### OW-016 · Organizaciones y `AccessControl`
`feature` `security` · P1 · Milestone: v0.1.0 — Identity y organizaciones · **Hecha**

- **Context:** la organización es el tenant raíz y quien la crea queda como `OWNER`. Sus propios endpoints ya necesitan comprobar la membresía, así que `AccessControl` nace aquí. `requireForProject` espera a que existan los proyectos (OW-019). En la v0.1.0 nadie escucha `OrganizationDeleted`: sus listeners llegan en la v0.2.0, después del registro de publicaciones de eventos (OW-034).
- **Objective:** endpoints de organizaciones del catálogo y la API pública `AccessControl` del módulo `organization`.
- **Tasks:**
  - [x] Migración `V3__organization_create_organizations_and_memberships`, igual al DDL del [diseño de base de datos](../database/database-design.md#9-ddl-preliminar).
  - [x] Entidades `Organization` y `Membership` (clave compuesta con `@IdClass`; la organización y el usuario se referencian por id).
  - [x] `Role` → `Permission` como mapa inmutable, según la [matriz](../security/authorization-model.md#matriz-rbac).
  - [x] `AccessControl.require`: `404` a quien no es miembro, `403` al miembro sin permiso (con el evento `authz.denied`). Una organización borrada da `404` a todos, también a sus miembros. Devuelve el rol, para el `myRole` de las respuestas.
  - [x] `OrganizationService`: creación con membresía `OWNER` en la misma transacción, borrado lógico y evento `OrganizationDeleted`.
  - [x] Cuota `opswatch.limits.organizations-per-user`: cuenta las organizaciones no borradas de las que el usuario es `OWNER`. Se serializa por usuario (`pg_advisory_xact_lock` de dos claves, con el espacio `1` para las cuotas), para que dos creaciones simultáneas no la superen.
  - [x] `ETag` e `If-Match` en `PATCH`, también en `GET` y `PATCH /api/v1/me` (`ETags`, en `shared.web`).
  - [x] Paginación por offset con lista blanca de `sort` (`PageQuery` y su resolver, en `shared.web`): es el primer listado. `size` > 100, `page` negativa o un `sort` no permitido dan `400 invalid-parameter`, sin corregirlos en silencio.
  - [x] La regex de nombres visibles pasa de `User` a `shared.text.VisibleText`, para validar también el nombre de la organización.
- **Acceptance Criteria:** una organización nueva aparece en `GET /api/v1/organizations` con `myRole: OWNER`; un no miembro recibe `404` en `GET /api/v1/organizations/{orgId}`; un `VIEWER` recibe `403` en `PATCH`; la sexta organización de un usuario → `422 quota-exceeded`, también con creaciones simultáneas; un `If-Match` obsoleto → `412`; después de borrarla, sus miembros reciben `404` y deja de aparecer en su listado.
- **Testing:**
  - Unitarios: mapa `Role` → `Permission` contra una tabla de datos (`RoleTest`); `OrganizationTest`, `ETagsTest` y `PageQueryArgumentResolverTest`.
  - Integración (concurrencia): creaciones simultáneas en el límite de la cuota (`OrganizationQuotaIT`, 6 hilos y 5 repeticiones). Sin el lock entran varias: comprobado quitándolo.
  - API: endpoints por rol, `412` y organización borrada (`OrganizationApiIT`; los roles distintos de `OWNER` se insertan en la tabla hasta que OW-017 los gestione). `ETag` e `If-Match` de `/me` en `MeApiIT`.
  - Seguridad: IDOR (usuario de la organización B contra la A → `404` sin efectos, igual que un id inexistente).
- **Security considerations:** es el control del que dependen T-10 y T-11. La organización se obtiene del recurso, nunca de datos del cliente; los listados solo devuelven las organizaciones de las que el usuario es miembro. Una cuota que se comprueba sin serializar se supera con peticiones en paralelo.
- **Dependencies:** OW-013.
- **Definition of Done:** eventos documentados en `events.md`; la matriz del modelo de autorización coincide con el código.

### OW-017 · Miembros y roles con la invariante del último `OWNER`
`feature` `security` · P1 · Milestone: v0.1.0 — Identity y organizaciones · **Hecha**

- **Context:** las reglas de gestión de roles del [modelo de autorización](../security/authorization-model.md#reglas-que-la-matriz-no-expresa).
- **Objective:** endpoints de miembros con todas las reglas.
- **Tasks:**
  - [x] `MembershipService` con `SELECT … FOR UPDATE` sobre la organización. Se autoriza con el bloqueo tomado, y la regla del último `OWNER` va antes que el permiso: el perdedor de la carrera recibe `409`.
  - [x] Reglas `ADMIN` frente a `OWNER` (`MembershipPolicy.toManage`), sin autopromoción, abandonar la organización. Bajarse el propio rol no necesita permiso, igual que abandonar: se añadió al modelo de autorización.
  - [x] `UserDirectory` (API pública de `identity`) para buscar usuarios por id y por email.
  - [x] Cuota de miembros (`opswatch.limits.members-per-organization`, 50), comprobada con el bloqueo tomado.
  - [x] `ETag` e `If-Match` en el `PATCH` de miembros, y `sort` por `joinedAt` en el listado (`PageQuery` admite ahora nombres de la API distintos de los de la entidad y otro desempate que `id`).
- **Acceptance Criteria:**
  - Un `ADMIN` no puede asignar `ADMIN` → `403`.
  - Un `ADMIN` no puede subirse a sí mismo a `OWNER` → `403`.
  - El último `OWNER` no puede abandonar → `409`.
  - Dos `OWNER` que se degradan el uno al otro a la vez (50 repeticiones): siempre queda al menos un `OWNER` y una de las dos peticiones recibe `409`.
- **Testing:**
  - Unitarios: reglas de cambio de rol (`MembershipPolicyTest`).
  - Integración (concurrencia): la carrera de los dos `OWNER` contra PostgreSQL real (`MembershipRaceIT`, 50 repeticiones). Sin el `FOR UPDATE`, los dos cambios entran y la organización se queda sin `OWNER`: comprobado quitándolo.
  - API y seguridad: endpoints por rol e IDOR (`MemberApiIT`).
- **Security considerations:** escalada de privilegios dentro de la organización (T-11) y carrera que deja una organización sin dueño (T-16). La enumeración de emails al añadir miembros fue un riesgo aceptado hasta las invitaciones de OW-038 (T-06), que retiró el alta.
- **Dependencies:** OW-016.
- **Definition of Done:** las reglas de la sección 3 del modelo de autorización coinciden con el código.

### OW-018 · Matriz de autorización probada
`security` `testing` · P1 · Milestone: v0.1.0 — Identity y organizaciones · **Hecha**

- **Context:** la autorización por recurso es la defensa principal contra el IDOR. Tiene que ser imposible añadir un endpoint sin probar su autorización.
- **Objective:** la tabla endpoint × rol como test, con un test de completitud que la mantiene al día.
- **Tasks:**
  - [x] Tabla de datos endpoint × {`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`, no miembro, anónimo} → código esperado: los 16 endpoints de la v0.1.0, como texto legible en `EndpointAuthorizationMatrixIT`.
  - [x] Test parametrizado que recorre la tabla contra la aplicación real: 96 casos, cada uno con su organización nueva (SQL y tokens emitidos directamente) y una petición válida por endpoint.
  - [x] Test de completitud: todo endpoint registrado en Spring MVC bajo `/api/` tiene fila y petición, toda fila corresponde a un endpoint y todo endpoint declara su método HTTP.
- **Acceptance Criteria:** los endpoints de la v0.1.0 están en la tabla; añadir un endpoint sin fila hace fallar el build; cambiar un permiso sin actualizar la tabla hace fallar el build.
- **Testing:**
  - Seguridad: `EndpointAuthorizationMatrixIT` y el test de completitud. Comprobado que fallan al quitar `ORGANIZATION_UPDATE` a `ADMIN` y al borrar una fila.
- **Security considerations:** convierte T-10 y T-11 en una comprobación automática en cada PR, en lugar de depender de la revisión.
- **Dependencies:** OW-016, OW-017.
- **Definition of Done:** la [estrategia de testing](../testing/testing-strategy.md#pruebas-de-seguridad) describe cómo añadir filas.

### OW-045 · Perfil del usuario: editar el nombre y cambiar la contraseña
`feature` `security` · P2 · Milestone: v0.1.0 — Identity y organizaciones · **Hecha**

- **Context:** el [catálogo](../api/endpoints-v1.md#autenticación-identity) y la [Fase 1 del roadmap](roadmap.md#fase-1-identity-y-organizaciones--010) incluyen `PATCH /api/v1/me` y `POST /api/v1/me/password`, pero ninguna issue los implementaba. Detectado al refinar la v0.1.0 (2026-09-29).
- **Objective:** `PATCH /api/v1/me` y `POST /api/v1/me/password`.
- **Tasks:**
  - [x] `PATCH /api/v1/me` con `displayName` como único campo editable. El email no cambia en V1: cambiarlo exige verificarlo (OW-037). Un `displayName: null` explícito da `400` en lugar de tomarse por ausente (`NotNullIfPresent`, en `shared.web`). `ETag` e `If-Match` pasan a OW-016, que crea el mecanismo.
  - [x] `POST /api/v1/me/password` con `currentPassword` y `newPassword`: comprueba la actual, valida la nueva con las reglas de OW-012 y revoca todas las familias de refresh tokens del usuario (`PASSWORD_CHANGED`) en la misma transacción. Los dos bcrypt van fuera de la transacción; dentro se comprueba que el hash sigue siendo el verificado (si otro cambio se adelantó, `409`). La contraseña actual incorrecta es un `InvalidFieldException`: `400 validation-error` con `incorrect-password` en `currentPassword`. Eventos `auth.password.changed` y `auth.password.change_failed`.
  - [x] Límite `opswatch.security.rate-limit.password-change-per-user` (`5/15m`) con el limitador de OW-015, por usuario y desde cualquier IP.
  - [x] `toString()` de los DTOs con contraseñas oculta sus valores.
- **Acceptance Criteria:** `PATCH` con `displayName` → `200`; con `email` → `400` (propiedad desconocida); cambio con la contraseña actual correcta → `204`, y el refresh token de antes da `401`; con la actual incorrecta → `400` con el error en `currentPassword`; el sexto intento en 15 minutos → `429`.
- **Testing:**
  - API: `MeApiIT` y `PasswordChangeApiIT`. El límite de cambio de contraseña se prueba con su valor real en el contexto compartido: va por usuario y cada test crea el suyo.
  - Integración: el cambio revoca todas las familias del usuario, y solo las suyas.
  - Seguridad: `toString()` de los DTOs y log del cambio sin contraseñas.
  - Unitarios: `ProfileServiceTest` (contraseña incorrecta, cambio adelantado por otro), `UserTest`, `NotNullIfPresentTest` y `AuthRateLimiterTest`.
- **Security considerations:** pedir la contraseña actual impide que un access token robado sirva para quedarse la cuenta, y el límite por usuario impide usarlo para adivinarla. Revocar todas las sesiones echa a quien tuviera un refresh token robado; los access tokens ya emitidos valen hasta caducar (ADR-004). La contraseña actual incorrecta da `400` y no `401`: el access token es válido, y un `401` haría que el cliente intentara refrescarlo.
- **Dependencies:** OW-014 y OW-015.
- **Definition of Done:** endpoints documentados en OpenAPI con sus errores; el límite nuevo en el catálogo de propiedades y en la tabla de rate limiting.

---

## v0.2.0 — Proyectos y monitores

Orden: OW-034 → OW-019 → OW-020 → OW-021 → OW-022 → OW-044. OW-034 va primero porque OW-044 lo necesita y no depende de nada; OW-022 va después de OW-021 porque cifra una columna de la entidad `Monitor`, que OW-021 crea.

### OW-034 · Event Publication Registry de Spring Modulith
`architecture` · P2 · Milestone: v0.2.0 — Proyectos y monitores · **Hecha**

- **Context:** el primer listener asíncrono entre módulos (`ProjectDeleted` → `monitoring`, en OW-044) necesita un registro persistente para no perder eventos ([eventos](../architecture/events.md)). Antes estaba en la Fase 4, pero OW-044 lo necesita en la v0.2.0. Hasta esta issue solo estaba `spring-modulith-starter-core`: no había registro, y `OrganizationDeleted` se publicaba sin que nadie lo escuchara.
- **Objective:** registro JDBC activo, con reenvío al reiniciar, publicaciones completadas archivadas y una purga del archivo que nunca toca una publicación pendiente.
- **Tasks:**
  - [x] Dependencia `spring-modulith-starter-jdbc` (la versión la fija el BOM 2.1.1). JDBC y no JPA: el registro no necesita entidades, y así no depende del contexto de persistencia de cada caso de uso.
  - [x] Migración `V4__modulith_create_event_publication` con las tablas `event_publication` y `event_publication_archive`: las columnas del esquema **v2** de Spring Modulith 2.1.1 (`status`, `completion_attempts`, `last_resubmission_date`), con los índices nombrados según el diseño de base de datos. Flyway es el dueño del esquema: `spring.modulith.events.jdbc.schema-initialization.enabled=false`.
  - [x] `spring.modulith.events.republish-outstanding-events-on-restart=true` y `spring.modulith.events.completion-mode=archive`: una publicación completada pasa al archivo, no se borra. Nombres comprobados en el código de la versión fijada.
  - [x] `EventPublicationPurgeJob` (`shared.events`, con el cron de retención): borra del **archivo** las publicaciones completadas hace más de `opswatch.retention.event-publications` (7 días), con `CompletedEventPublications.deletePublicationsOlderThan`, sin SQL a mano. Comprobado en el código de Spring Modulith 2.1.1: en modo `archive` esa llamada solo ejecuta `DELETE` sobre `event_publication_archive` y solo de filas completadas. Nunca borra de `event_publication`.
  - [x] Gauge `opswatch_event_publications_incomplete`, recalculado cada 30 s por `IncompleteEventPublicationsMonitor` (nunca en el scrape), y un `WARN` mientras alguna publicación lleve pendiente más de 15 minutos (`opswatch.events.*`).
  - [x] Propiedades en el [catálogo de entornos](../devops/environments.md) y retención en [data-retention](../database/data-retention.md).
  - [x] Awaitility declarada como dependencia de test (antes llegaba solo de forma transitiva), para esperar a los listeners asíncronos sin `sleep` fijos. Añadido durante la implementación.
- **Acceptance Criteria:**
  - Si el contexto se para después del commit y antes de que el listener termine, al reiniciar el listener se ejecuta y la publicación acaba en el archivo.
  - Una publicación completada no queda en `event_publication`, sino en `event_publication_archive`.
  - La purga borra las archivadas de más de 7 días y deja las más recientes. Una publicación **pendiente** de más de 7 días sigue intacta después de la purga.
- **Testing:**
  - Integración: `EventPublicationRegistryIT` con dos contextos sobre el mismo PostgreSQL, uno detrás de otro: en el primero el listener no termina y la publicación queda pendiente (y un publicador que hace rollback no deja ninguna); el primero se cierra y el segundo la reenvía al arrancar, la ejecuta una vez y la archiva. Con `republish-outstanding-events-on-restart=false` o `completion-mode=update`, el test falla (comprobado).
  - Integración: `EventPublicationPurgeJobIT` (archivadas justo antes y justo después del límite de 7 días; una pendiente y una completada sin archivar de hace un año, en `event_publication`, que sobreviven) e `IncompleteEventPublicationsMonitorIT` (gauge, recuento de atrasadas y `WARN`). Los tiempos se fijan respecto al `Clock` del contexto, sin `MutableClock`: el registro usa el mismo bean.
- **Security considerations:** el payload de los eventos se guarda en claro en las dos tablas, durante 7 días en el archivo, así que ningún evento puede llevar secretos ni datos personales más allá de ids (se revisa en cada evento nuevo). Entrega at-least-once: los listeners tienen que ser idempotentes para que un duplicado no cause efectos dobles (T-33, R-13). El reenvío al reiniciar también reenvía lo que otra instancia tenga en vuelo, por la misma razón. La purga es la única operación que borra, y solo borra lo archivado: una publicación pendiente es trabajo sin hacer y no caduca.
- **Dependencies:** Sprint 0.
- **Definition of Done:** sección 4 de [eventos](../architecture/events.md) actualizada con las propiedades reales.

### OW-019 · Proyectos
`feature` · P2 · Milestone: v0.2.0 — Proyectos y monitores · **Hecha**

- **Context:** agrupación de monitores dentro de una organización. De la v0.1.0 ya existen `AccessControl.require`, `PageQuery`, `ETags`, `NotNullIfPresent`, `VisibleText`, la cuota serializada con advisory lock y la matriz de autorización. `OrganizationDeleted` se publica desde OW-016, pero sus proyectos todavía no se borran porque no existen.
- **Objective:** endpoints de proyectos del [catálogo](../api/endpoints-v1.md#proyectos), la API pública que `monitoring` necesita (`AccessControl.requireForProject` y `ProjectDirectory`) y el borrado de los proyectos con su organización.
- **Tasks:**
  - [x] Migración `V5__organization_create_projects` con el [DDL](../database/database-design.md#9-ddl-preliminar): índice único parcial `(organization_id, lower(name))` y `UNIQUE (id, organization_id)` para la FK compuesta de los monitores.
  - [x] Entidad `Project` (nombre con `VisibleText`, de 1 a 100 caracteres; descripción opcional de hasta 500, también sin caracteres de control ni de formato bidireccional). El accesor de la versión es `savedVersion()`, como en `Organization`.
  - [x] `ProjectService`: crear, listar, consultar, editar y borrar. Nombre duplicado en la organización → `409 conflict`, también con dos creaciones simultáneas: la violación del índice único se traduce al mismo error. Borrado lógico y evento `ProjectDeleted(projectId, organizationId, occurredAt, deletedBy)`.
  - [x] Cuota `opswatch.limits.projects-per-organization` (20) serializada por organización. **Cambiado durante la implementación:** en lugar de un advisory lock, crear un proyecto bloquea la fila de la organización (`findActiveByIdForUpdate`, el bloqueo que ya usan los cambios de miembros), y borrar la organización toma el mismo bloqueo. Serializa la cuota y la comprobación del nombre, y además cierra una carrera que el advisory lock dejaba abierta: un proyecto creado mientras se borra su organización quedaba vivo en una organización borrada. Mover los espacios de los advisory locks a `shared` pasa a OW-021, el primero que necesita uno nuevo.
  - [x] Borrar una organización borra sus proyectos en la misma transacción: `OrganizationService.delete` llama a `ProjectService`, que publica un `ProjectDeleted` por proyecto. Es una llamada dentro del módulo y no un listener de `OrganizationDeleted`: dentro de un módulo, un evento solo añadiría indirección. Se actualiza el Javadoc de `OrganizationDeleted`.
  - [x] `AccessControl.requireForProject(userId, projectId, permission)`: carga el proyecto no borrado y comprueba el permiso en su organización. Devuelve `ProjectRef(projectId, organizationId)`. Un proyecto inexistente, borrado o de otra organización da el mismo `404`, con un detalle sobre el proyecto (`project <id> was not found`): el de `require` nombraría la organización y revelaría a quién pertenece el proyecto.
  - [x] `ProjectDirectory.lockActive(projectId)`: `SELECT … FOR SHARE` sobre el proyecto no borrado, dentro de la transacción de quien llama (`Propagation.MANDATORY`: sin transacción, falla en vez de devolver un bloqueo que ya terminó). Lo usa OW-021 para que un monitor no se cree en un proyecto que se está borrando.
  - [x] `PATCH` con `description: null` borra la descripción y sin `description` la conserva. `NotNullIfPresent` no distingue esos dos casos: nace `shared.web.PatchField<T>` (ausente, `null` o valor) con su deserializador (`getAbsentValue` y `getNullValue`, igual que `NotNullIfPresent`) y un `ValueExtractor` de Bean Validation registrado en `META-INF/services`, para validar el valor de dentro con restricciones en el argumento de tipo (`PatchField<@Size(max = 500) String>`). Lo reutilizará OW-021 para `degradedThresholdMs`. `name: null` → `400`.
  - [x] `ETag` en `POST`, `GET` y `PATCH`, e `If-Match` opcional en `PATCH`, igual que en organizaciones.
  - [x] Listado paginado con `sort` por `name` (por defecto) o `createdAt`.
  - [x] Filas nuevas en la matriz de autorización (OW-018), con un proyecto en su `Fixture`.
- **Acceptance Criteria:**
  - Un `ADMIN` crea un proyecto; un `MEMBER` recibe `403`; un no miembro, `404` en todos los endpoints con id.
  - Un nombre duplicado en la misma organización, sin distinguir mayúsculas → `409`, también con dos creaciones simultáneas. Se puede repetir en otra organización o después de borrar el proyecto.
  - El proyecto 21 de una organización → `422 quota-exceeded`, también con creaciones simultáneas.
  - `PATCH {"description": null}` borra la descripción, `PATCH {}` no cambia nada y `PATCH {"name": null}` → `400`.
  - Un `If-Match` obsoleto → `412`.
  - Al borrar la organización, sus proyectos quedan borrados y se publica un `ProjectDeleted` por cada uno.
- **Testing:**
  - Unitarios: `ProjectTest` (invariantes, longitudes en caracteres y no en unidades UTF-16, formato bidireccional) y `PatchFieldTest` (deserializador y validación del valor de dentro).
  - Integración (concurrencia): `ProjectConcurrencyIT`. Creaciones simultáneas en el límite de la cuota y con el mismo nombre en mayúsculas distintas (6 hilos, 5 repeticiones). Dos esperas deterministas: un borrado espera a la transacción que hizo `lockActive`, y una creación espera a la que bloqueó la organización. Quitando cualquiera de los dos bloqueos, los tests de cuota y de espera fallan (comprobado). Y alguien ajeno recibe su `404` sin esperar al bloqueo de la organización (sin la autorización previa, el test falla: comprobado).
  - API y seguridad: `ProjectApiIT` (endpoints por rol, IDOR con el detalle del `404` que no nombra la organización, `organizationId` en el cuerpo → `400`, nombre único sin distinguir mayúsculas, cuota, `PATCH` parcial, `412`, borrado y borrado de la organización con un `ProjectDeleted` por proyecto, capturado con `@RecordApplicationEvents`, y OpenAPI) y la matriz de autorización. Los eventos se comprueban en la aplicación completa, como en `OrganizationApiIT`, y no con `@ApplicationModuleTest`.
- **Security considerations:** la creación se autoriza sobre la organización de la ruta con `AccessControl`, nunca con un `organizationId` del cuerpo (mass assignment, T-12). `requireForProject` es la puerta de todos los recursos que cuelgan de un proyecto: un fallo aquí rompe el aislamiento de monitores, incidentes y canales (T-10, T-11). La descripción la ven todos los miembros: se le aplican las mismas reglas de caracteres que al nombre, para que no pueda disfrazar contenido. Crear un proyecto y borrar una organización autorizan antes de bloquear la fila de la organización, y otra vez con el bloqueo tomado: alguien ajeno no puede retener ese bloqueo para frenar a los miembros.
- **Dependencies:** OW-018.
- **Definition of Done:** `ProjectDeleted` documentado en [eventos](../architecture/events.md) con su listener de OW-044; la firma de `requireForProject` del [modelo de autorización](../security/authorization-model.md#4-cómo-se-decide-en-cada-petición) coincide con el código.

### OW-020 · `TargetPolicy`: validación de las URL de destino
`security` · P1 · Milestone: v0.2.0 — Proyectos y monitores · **Hecha**

- **Context:** capa 1 de la [protección SSRF](../security/ssrf-protection.md#capa-1-validación-al-guardar). El módulo `egress` existe desde OW-003, vacío; aquí recibe su primer código, por el que pasará todo el HTTP saliente. `TargetNotAllowedException` (`422 target-not-allowed`) ya existe en `shared.error`.
- **Objective:** `TargetPolicy` e `IpRangeClassifier` en `egress`, deterministas en los tests.
- **Tasks:**
  - [x] `IpRangeClassifier` con todos los rangos IPv4 e IPv6 de la [tabla](../security/ssrf-protection.md#rangos-bloqueados), incluidas las IPv4 incrustadas (mapeada, NAT64, 6to4), en un único sitio. Lo reutiliza `GuardedDnsResolver` en OW-024. **Más estricto que la tabla original:** IPv6 se decide por exclusión (fuera de `2000::/3`, bloqueado), y se bloquean enteros `2001::/23`, `3fff::/20` y el NAT64 de uso local `64:ff9b:1::/48`.
  - [x] Parser estricto (`TargetUrlParser`): solo `http` y `https`, sin `userinfo`, puertos permitidos, formas de IP no canónicas rechazadas, hostnames prohibidos (`localhost`, `*.internal`, una sola etiqueta), IDN a punycode y fragmento descartado. `InetAddress.ofLiteral` no basta para las IPv4: acepta `127.1` y `01.2.3.4`, así que las literales pasan antes por un patrón estricto (`IpLiterals`). El punto final del host se quita antes de las reglas (`localhost.`).
  - [x] `TargetPolicy.validate(url, kind)` devuelve la URL **normalizada** (esquema y host en minúsculas, host en punycode, sin fragmento). Es la que se guarda y la que devuelve la API.
  - [x] Resolución DNS al guardar, con todas las IP resueltas clasificadas, a través de una interfaz propia de `egress` (no `InetAddress` directamente), para que los tests usen un resolver falso y ningún test dependa del DNS real.
  - [x] Plazo máximo de la resolución (`opswatch.egress.save-resolution-timeout`, 2 s). Un nombre que no resuelve, o que no responde a tiempo, se admite sin aviso en la respuesta: la capa 2 decide en cada check, y el primer check mostrará `DNS_FAILURE`. Las resoluciones corren en virtual threads, **32 a la vez como mucho**: una que no responde conserva su permiso hasta que el resolver del sistema se rinde, así que los nombres lentos no se acumulan sin límite (añadido durante la implementación).
  - [x] Propiedad `opswatch.egress.allowed-private-cidrs` con sus salvaguardas: vacía por defecto, solo literales en notación CIDR (un bloque inválido impide arrancar), nunca abre la metadata cloud y `DeploymentGuardrails` no arranca con ella en `production` (ya estaba desde el Sprint 0).
- **Acceptance Criteria:** los casos 1 a 15, 24, 25 y 26 de la [tabla de SSRF](../security/ssrf-protection.md#5-casos-de-prueba-obligatorios) dan el resultado esperado; `HTTP://Ejemplo.COM/x#frag` se normaliza a `http://ejemplo.com/x`; un resolver que tarda más que el plazo no retiene la petición más de 2 s. Los casos 20 y 21 son de headers y pasaron a OW-022 con su validación.
- **Testing:**
  - Unitarios: `IpRangeClassifierTest` (primera y última IP de cada rango, más una IP pública vecina que debe pasar, IPv4 mapeada con sus dieciséis bytes) y `DefaultTargetPolicyTest` con los casos de la tabla y un resolver falso: IP mixtas pública y privada, NAT64 de la metadata, nombre que no resuelve, resolver lento (responde en menos de 1 s con un plazo de 200 ms), límite de 32 resoluciones a la vez, y que el detalle del `422` nunca incluye una dirección. `CidrTest` y `EgressPropertiesTest` (un bloque inválido o un plazo de cero impiden arrancar).
  - Seguridad: metadata siempre bloqueada aunque `allowed-private-cidrs` abra `0.0.0.0/0` y `::/0` (caso 25), en el clasificador y en la política. El caso 24 (prohibida en `production`) ya lo cubre `DeploymentGuardrailsTest`.
- **Security considerations:** código crítico (T-20). Requiere revisión explícita contra el threat model. La validación al guardar da retroalimentación, pero **no es la barrera definitiva**: la definitiva es la resolución con IP fijada de OW-024. El detalle del `422` dice qué regla falla (esquema, puerto, credenciales, host no permitido) pero nunca las IP resueltas: no se convierte en un oráculo del DNS interno del servidor. Resolver un nombre es I/O externo: quien llama a `TargetPolicy` lo hace fuera de una transacción (OW-021).
- **Dependencies:** Sprint 0.
- **Definition of Done:** cada caso de la tabla de SSRF que se decide al guardar tiene su test; la capa 1 del documento de SSRF describe la normalización, el plazo y el nombre que no resuelve.

### OW-021 · Monitores: crear, consultar, editar y cuotas
`feature` · P2 · Milestone: v0.2.0 — Proyectos y monitores · **Hecha**

- **Context:** la configuración de qué vigilar ([modelo de dominio](../architecture/domain-model.md#monitor)). Primer código del módulo `monitoring`. Los headers cifrados llegan en OW-022, y la pausa, la reanudación y el borrado en OW-044. No hay motor todavía: `monitor_state` se crea con cada monitor, pero nadie lo ejecuta hasta la v0.3.0.
- **Objective:** `POST /api/v1/projects/{projectId}/monitors`, `GET /api/v1/projects/{projectId}/monitors`, `GET /api/v1/projects/{projectId}/monitors/summary`, `GET /api/v1/monitors/{monitorId}` y `PATCH /api/v1/monitors/{monitorId}`, con `monitor_state` inicializado.
- **Tasks:**
  - [x] Migración `V6__monitoring_create_monitors_and_state` con el [DDL](../database/database-design.md#9-ddl-preliminar), sin `request_headers` (OW-022) ni `monitor_checks` (OW-027). No hay columna `enabled`: un monitor está pausado cuando su estado es `PAUSED`. La entidad `MonitorState` solo mapea las columnas que se leen o escriben hoy; las del último resultado llegan con el motor.
  - [x] Entidad `Monitor` con sus invariantes (rangos, timeout menor que el intervalo, umbral de degradación hasta `timeoutMs`), comprobadas sobre el estado **resultante** de cada cambio: un `PATCH` que solo baja `intervalSeconds` por debajo de `timeoutMs` → `400`. El accesor de la versión es `savedVersion()`. Las invariantes viven en el record `MonitorSettings`, que se construye entero con cada cambio (`SettingsChanges.applyTo`) y da un `400 validation-error` sobre el campo que las rompe, con los códigos `not-below-interval`, `above-timeout` y `min-above-max`.
  - [x] `MonitorService.create`: autoriza con `requireForProject` (`MONITOR_WRITE`), valida la URL con `TargetPolicy` **fuera de una transacción** y después, en una transacción corta, vuelve a autorizar, bloquea el proyecto con `ProjectDirectory.lockActive`, comprueba la cuota e inserta el monitor y su estado (`PENDING`, `next_check_at` con jitter inicial, `InitialJitter` con un `RandomGenerator` inyectable).
  - [x] `MonitorService.update`: el mismo patrón (autorizar, validar fuera de la transacción, y en la transacción volver a autorizar y comprobar `If-Match`). Cambiar el intervalo reprograma `next_check_at = min(next_check_at, now + intervalo)` con la fila de `monitor_state` bloqueada (`FOR UPDATE`), salvo si el monitor está pausado, que sigue sin programar. Sin el bloqueo, una pausa concurrente acabaría en `PAUSED` con `next_check_at` programado, que `ck_monitor_state_paused` rechaza con un `500`. **Cambiado durante la implementación:** la URL se valida siempre que el `PATCH` la trae, no solo si cambia; comparar con la guardada fuera de la transacción dejaba una carrera con otro `PATCH`. La fila de `monitor_state` se bloquea antes de escribir la de `monitors`, el orden que seguirán la pausa y el borrado de OW-044, para que no haya interbloqueos.
  - [x] Cuota `opswatch.limits.monitors-per-organization` (50) con su propio espacio de advisory lock y sus propias propiedades en `monitoring` (`MonitorLimits`). Los espacios de los advisory locks pasan a un único sitio en `shared`: `shared.lock.LockSpace` (`ORGANIZATIONS_OWNED_BY_USER = 1`, `MONITORS_OF_ORGANIZATION = 2`) y `AdvisoryLocks.lock(space, key)`, con `Propagation.MANDATORY`. Sustituye a `OrganizationRepository.lockQuotaOf` y su `QUOTA_LOCK_NAMESPACE`; el hash de la clave no cambia.
  - [x] `degradedThresholdMs: null` en `PATCH` lo desactiva, con el tipo de tres estados de OW-019. Los demás campos no admiten `null` (`NotNullIfPresent`), tampoco los extremos de `expectedStatus`, que se cambian por separado.
  - [x] Listado con filtros `status` y `q` (nombre, sin distinguir mayúsculas, con `%`, `_` y `\` escapados y de 100 caracteres como máximo) y `sort` por `name` (por defecto), `status` o `createdAt`. La consulta une `monitors` y `monitor_state` y devuelve `MonitorWithState`; `sort=status` ordena por el código del estado, en orden alfabético.
  - [x] `GET /api/v1/projects/{projectId}/monitors/summary` (`MONITOR_READ`): monitores no borrados del proyecto por estado, con todos los estados aunque valgan 0. Sustituye al `monitorCounts` que el catálogo ponía en el proyecto, que obligaba a `organization` a depender de `monitoring`.
  - [x] `ETag` en `POST`, `GET` y `PATCH`, e `If-Match` opcional en `PATCH`.
  - [x] Filas nuevas en la matriz de autorización, con un monitor en su `Fixture` y la URL resuelta por el resolver falso de OW-020. **Cambiado durante la implementación:** ese resolver era una clase anidada de `DefaultTargetPolicyTest`; pasa a `FakeHostResolver` (test, `egress.internal`) y `@IntegrationTest` lo pone en lugar del DNS del sistema con `TestHostResolver`, así que ningún test de integración depende del DNS real.
  - [x] Añadido durante la implementación: un monitor se autoriza sobre su proyecto (`requireForProject`), no con `require` sobre su organización. Un monitor de un proyecto borrado da `404` aunque la limpieza de OW-044 todavía no lo haya borrado, y el `404` habla del monitor, nunca del proyecto ni de la organización.
- **Acceptance Criteria:**
  - Un `MEMBER` crea `GET https://api.example.com/health` cada 60 s; un `VIEWER` recibe `403`; un no miembro, `404`.
  - Una URL de la tabla de SSRF → `422 target-not-allowed`, también en `PATCH`.
  - El monitor 51 de una organización → `422 quota-exceeded`, también con creaciones simultáneas.
  - Un nombre duplicado en el mismo proyecto → `409`.
  - `timeoutMs` mayor o igual que el intervalo → `400`, tanto al crear como al cambiar uno solo de los dos en `PATCH`.
  - `sort=url` (fuera de la lista blanca) → `400 invalid-parameter`.
  - Un monitor creado mientras se borra su proyecto: o la creación da `404`, o el monitor existe antes de que se publique `ProjectDeleted` (nunca queda un monitor vivo en un proyecto borrado).
- **Testing:**
  - Unitarios: invariantes de `Monitor` (también tras cada cambio parcial) y cálculo del jitter con `RandomGenerator` fijo. Están en `MonitorSettingsTest`, `SettingsChangesTest`, `MonitorTest`, `MonitorStateTest`, `InitialJitterTest` y `NamePatternTest`.
  - Integración (concurrencia): creaciones simultáneas en el límite de la cuota; creación de un monitor contra el borrado concurrente de su proyecto (20 repeticiones). Están en `MonitorConcurrencyIT`, y `AdvisoryLocksIT` prueba los locks por separado. Quitando `lockActive`, la carrera con el borrado falla; quitando el advisory lock, fallan la cuota y la espera; quitando la autorización previa a la resolución, falla el test del DNS de `MonitorApiIT` (comprobado).
  - API y seguridad: endpoints por rol, IDOR, `projectId` u `organizationId` en el cuerpo → `400`, `q` con `%` y `_` busca esos caracteres literalmente. Están en `MonitorApiIT`, que además comprueba con el resolver falso que ni un `VIEWER` ni un no miembro hacen resolver una URL, y crea el ejemplo de CharityLink.
- **Security considerations:** URL validada con `TargetPolicy` (T-20); la ordenación por lista blanca y el `q` parametrizado y escapado evitan inyecciones en la consulta (T-13); la cuota limita el uso del motor contra terceros (T-26). El `projectId` sale de la ruta y el `organizationId` del proyecto cargado, nunca del cuerpo (T-12). La resolución DNS fuera de la transacción evita que un DNS lento, que el usuario puede controlar, retenga conexiones del pool. Se autoriza antes de resolver, para que alguien sin permiso no pueda hacer que el servidor resuelva nombres.
- **Dependencies:** OW-019, OW-020.
- **Definition of Done:** el ejemplo de CharityLink del README, sin headers, se puede crear entero por la API.

### OW-022 · `SecretCipher` y headers cifrados en los monitores
`security` · P1 · Milestone: v0.2.0 — Proyectos y monitores · **Hecha**

- **Context:** los headers de los monitores pueden llevar credenciales de terceros (activo A4). `SecretCipher` estaba en el Sprint 0, pero su primer uso es este. Va después de OW-021 porque cifra una columna de `Monitor`. `scripts/dev-keys.sh` ya genera `secrets/encryption-dev-key` y `DeploymentGuardrails` deja sus reglas para esta issue.
- **Objective:** `SecretCipher` (AES-256-GCM) en `shared.crypto` y headers de monitor cifrados y de solo escritura.
- **Tasks:**
  - [x] `SecretCipher` con `keyId` de 1 byte, nonce aleatorio de 12 bytes (`SecureRandom`) y dato asociado. Formato `keyId ‖ nonce ‖ ciphertext ‖ tag`. Un texto cifrado que no se descifra lanza `DecryptionFailedException` (`500`, sin datos en el mensaje).
  - [x] Claves en `opswatch.security.encryption.keys.<id>` (id de 0 a 255, AES-256 en Base64) y `active-key-id`. La aplicación no arranca en ningún perfil sin la clave activa, ni con una clave que no mida 32 bytes. En `local`, desde `secrets/` con `configtree`, como las claves JWT; en los tests, una clave generada por JVM, como `TestJwtKeys` (`TestEncryptionKeys`). **Cambiado durante la implementación:** las claves se comprueban al construir `SecretCipher` y no al enlazar `EncryptionProperties`, porque Spring Boot informa un fallo de enlace con el valor de la última propiedad enlazada (`BindFailureAnalyzer`), que sería una clave.
  - [x] Migración `V7__monitoring_add_monitor_request_headers` (`request_headers bytea`, nula).
  - [x] Cifrado explícito en `monitoring`, sin `AttributeConverter`: un converter solo recibe la columna y al leer no conoce el id del monitor, que es el dato asociado. La entidad guarda los bytes cifrados y el servicio los cifra y descifra con el dato asociado `monitors.request_headers:<monitorId>` (`MonitorHeaders`, JSON con su propio `JsonMapper`). Una lista vacía es `NULL`. Un `PATCH` solo vuelve a cifrar si la lista descifrada cambia: un texto cifrado distinto en cada cifrado subiría la versión sin motivo.
  - [x] Validación de headers en `egress` (capa 4 de SSRF, para que OW-024 la vuelva a aplicar al enviar): lista de prohibidos (incluidos los de metadata cloud y `Authorization: Bearer Oracle`), sin CR ni LF, gramática de *token* en el nombre, 10 headers y 1024 bytes por valor como máximo. Es `HeaderPolicy.check`, una función pura que devuelve la primera `HeaderViolation`. **Añadido durante la implementación:** nombres de 256 caracteres como máximo y sin repetir; valores solo con ASCII imprimible y tabulador (cubre CR, LF y el resto de caracteres de control, y evita que dos clientes HTTP lean distinto un valor fuera de ASCII); `Bearer Oracle` sin distinguir mayúsculas ni espacios.
  - [x] `headers` en `POST` y `PATCH` (la lista se reemplaza entera; `[]` los quita; `null` → `400`). Respuesta con `value: null` y `hasValue: true`; `toString()` de los DTOs y del tipo de headers sin valores. Un header rechazado da `400 validation-error` sobre su campo (`headers[1].value`), nunca `422`: es un campo del cuerpo, no el destino. Los espacios alrededor de un valor se quitan.
- **Acceptance Criteria:** en la base de datos solo hay texto cifrado; ninguna respuesta ni línea de log contiene el valor; un texto cifrado copiado a otro monitor no se descifra; la aplicación no arranca sin clave; un texto cifrado con una clave antigua que sigue configurada se descifra después de cambiar `active-key-id`; los casos 20 y 21 de la [tabla de SSRF](../security/ssrf-protection.md#5-casos-de-prueba-obligatorios) (headers de metadata y `\r\n`) se rechazan al guardar.
- **Testing:**
  - Unitarios: `SecretCipherTest` (ida y vuelta, tag alterado, dato asociado distinto, `keyId` desconocido, dos cifrados del mismo texto distintos) y validación de headers. Además: rotación de claves, id 255, texto truncado; `HeaderPolicyTest` (casos 20 y 21) y `HeaderInputTest`.
  - Seguridad: forma de la respuesta, captura de logs con un valor centinela y texto cifrado copiado entre dos monitores. Están en `MonitorHeadersApiIT`, con los logs de la aplicación, de Spring MVC y de Hibernate a TRACE. Quitando el id del dato asociado, falla el texto copiado; quitando la redacción de `HeaderInput`, fallan los logs (comprobado).
  - Arranque: `DeploymentGuardrailsTest` y `ApplicationStartupIT` sin clave. **Cambiado durante la implementación:** el arranque sin clave lo prueba `EncryptionPropertiesTest` con un `ApplicationContextRunner`, como `JwtConfigurationTest` con la clave JWT; `ApplicationStartupIT` arranca con la clave de los tests. `DeploymentGuardrails` no necesita reglas nuevas: la clave se exige en todos los perfiles.
- **Security considerations:** T-14. Nunca se reutiliza un nonce con la misma clave: con nonces aleatorios de 12 bytes, el límite práctico es de unos 2³² cifrados por clave, muy lejos del volumen de V1. La rotación está prevista con `keyId`; recifrar lo guardado con una clave retirada queda fuera de V1. La clave solo se lee de un secreto. El dato asociado incluye el propósito además del id, para que un texto cifrado de otra tabla (los canales de la v0.4.0) no se pueda mover aquí.
- **Dependencies:** OW-021.
- **Definition of Done:** la sección de cifrado de la [arquitectura de seguridad](../security/security-architecture.md#cifrado-de-datos-sensibles-en-la-base-de-datos) coincide con la implementación; el ejemplo de CharityLink del README se puede crear con headers.

### OW-044 · Monitores: pausar, reanudar, borrar y limpieza por `ProjectDeleted`
`feature` · P2 · Milestone: v0.2.0 — Proyectos y monitores · **Hecha**

- **Context:** acciones de ciclo de vida del monitor, separadas de OW-021 para que ninguna de las dos issues sea demasiado grande. Es el primer listener asíncrono entre módulos, y usa el registro de OW-034.
- **Objective:** `POST /api/v1/monitors/{monitorId}/pause`, `POST /api/v1/monitors/{monitorId}/resume`, `DELETE /api/v1/monitors/{monitorId}` y el borrado de monitores cuando se borra su proyecto.
- **Tasks:**
  - [x] Pausa: `PAUSED`, `next_check_at = NULL` y contadores a cero; evento `MonitorPaused`.
  - [x] Reanudación: `PENDING`, `next_check_at` con jitter y contadores a cero.
  - [x] Borrado lógico: `deleted_at`, estado como en la pausa; evento `MonitorDeleted`.
  - [x] Las tres bloquean la fila de `monitor_state` (`FOR UPDATE`) antes de escribir. El borrado cambia la fila de `monitors`, así que su `version` sube y un `PATCH` concurrente falla con `409`. **Añadido durante la implementación:** las tres autorizan antes de bloquear (alguien ajeno no retiene el bloqueo) y vuelven a leer el monitor con el bloqueo tomado, así que una reanudación que llega justo después de un borrado da `404` en vez de programar un monitor borrado. El borrado lee además el monitor con `FOR UPDATE`, siempre después del estado: ve la versión que acaba de confirmar un `PATCH` y no falla por ella.
  - [x] Listener asíncrono de `ProjectDeleted` (`@ApplicationModuleListener`, con el registro de OW-034): borra cada monitor no borrado del proyecto por el mismo camino que `DELETE`, uno a uno. Así cada uno publica su `MonitorDeleted` (en OW-032, `incident` resolverá sus incidentes activos) y su `version` sube. **Nada de un `UPDATE` masivo**: no incrementaría `version`, y un `PATCH` concurrente reescribiría todas las columnas del monitor cargado, `deleted_at = NULL` incluido, y lo resucitaría. Es `ProjectDeletedListener` → `MonitorService.deleteAllOf`, que lista solo los ids (`findActiveIdsOfProject`) para no cargar copias que luego estarían viejas en el contexto de persistencia.
  - [x] `MonitorDeleted.deletedBy` es quien borró el monitor o, en la limpieza, el `deletedBy` de `ProjectDeleted`.
  - [x] Añadido durante la implementación: `InitialJitter` usa el bean `RandomGenerator` de `ClockConfiguration`, como pide la estrategia de tests, en lugar de crear el suyo. El bean pasa a ser `java.util.Random`: lo comparten todos los hilos, y `RandomGenerator.getDefault()` no es seguro entre hilos.
- **Acceptance Criteria:**
  - Pausar un monitor pausado → `409`; reanudar uno activo → `409`; un `VIEWER` → `403`.
  - Al borrar un proyecto, todos sus monitores quedan borrados y sin programar, también si la aplicación se reinicia entre el commit y el listener.
  - Un `ProjectDeleted` duplicado no hace nada más.
  - Un `PATCH` concurrente con la limpieza nunca resucita el monitor: o falla con `409`, o el monitor acaba borrado.
- **Testing:**
  - Unitarios: transiciones de pausa y reanudación (`MonitorStateTest`, `MonitorTest`).
  - Módulo: `@ApplicationModuleTest` con `Scenario`: `ProjectDeleted` → monitores borrados y un `MonitorDeleted` por cada uno. Es `MonitoringModuleIT`, con `extraIncludes = "shared"`, porque Spring Modulith filtra las clases de otros módulos aunque se importen una a una. También comprueba un `ProjectDeleted` repetido.
  - Integración: reinicio entre el commit y el listener (con la infraestructura de `EventPublicationRegistryIT`); `PATCH` concurrente con la limpieza (20 repeticiones). El reinicio es `ProjectCleanupRestartIT`: el primer contexto deja el proyecto borrado y su publicación como la escribe Spring Modulith al publicar, y el segundo la ejecuta al arrancar. La carrera está en `MonitorConcurrencyIT`: cambiando la limpieza por un `UPDATE` masivo, el monitor resucita y el test falla (comprobado). La carrera de crear un monitor contra el borrado de su proyecto ahora espera a la limpieza y exige que no quede ningún monitor vivo.
  - API y seguridad: endpoints por rol e IDOR (`MonitorLifecycleApiIT` y tres filas de la matriz, con un monitor pausado en el `Fixture` para `resume`).
- **Security considerations:** integridad: un monitor borrado o pausado no debe seguir haciendo peticiones (`next_check_at = NULL` y la restricción `ck_monitor_state_paused`). El listener es idempotente: solo toca monitores no borrados, así que un `ProjectDeleted` duplicado no hace nada. Entre el borrado del proyecto y la limpieza (normalmente milisegundos) sus monitores siguen en la base sin borrar, pero la API ya da `404` para ellos (desde OW-021 un monitor se autoriza sobre su proyecto) y la limpieza está garantizada por el registro.
- **Dependencies:** OW-021, OW-034.
- **Definition of Done:** los eventos `MonitorPaused` y `MonitorDeleted` están documentados; sus listeners en `incident` llegan en OW-032.

### OW-023 · Tests de aislamiento multi-tenant de la Fase 2
`testing` `security` · P2 · Milestone: v0.2.0 — Proyectos y monitores · **Cerrada**

Fusionada en OW-019, OW-021 y OW-044: los tests de IDOR de cada endpoint forman parte de la [Definition of Done](definition-of-done.md) de la issue que crea el endpoint, y OW-018 hace imposible olvidarlos.

---

## v0.3.0 — Motor de monitoreo

Orden: OW-024 → OW-025 → OW-027 → OW-026 → OW-028 → OW-029 → OW-030. OW-027 va antes que OW-026 (decisión de Ricardo del 2026-10-03): el scheduler es lo último y une el cliente con el registro de resultados, así que en `main` nunca hay un motor que haga peticiones y pierda lo que observa.

Refinada el 2026-10-03 contra lo que dejó construido la v0.2.0:
- en `egress`, `TargetPolicy` y `HeaderPolicy`, con `HostResolver` inyectable e `IpRangeClassifier`;
- `monitor_state` con su orden de bloqueos: la fila del estado antes que la del monitor;
- `MonitorHeaders` para descifrar los headers;
- el bean `RandomGenerator` del jitter y el registro de eventos;
- en los tests, `FakeHostResolver` y `TestHostResolver`.

### OW-024 · `GuardedDnsResolver` y cliente HTTP saliente endurecido
`security` · P1 · Milestone: v0.3.0 — Motor de monitoreo · **Hecha**

- **Context:** capas 2 a 5 de la protección SSRF: la defensa contra el DNS rebinding. Ya existen piezas en las que se apoya:
  - de OW-020, `HostResolver` (inyectable, con `FakeHostResolver` en los tests), `IpRangeClassifier` con `allowed-private-cidrs` y `TargetUrlParser`;
  - de OW-022, `HeaderPolicy`, que esta issue vuelve a aplicar al enviar.
- **Objective:** `EgressHttpClients` construye clientes Apache HttpClient 5 con el resolver protegido y todas las restricciones; nadie más construye clientes HTTP.
- **Tasks:**
  - [x] Dependencia `org.apache.httpcomponents.client5:httpclient5` sin versión propia: la fija el BOM de Spring Boot 4.1.1 (5.6.4). Decisión de Ricardo del 2026-10-03.
  - [x] `GuardedDnsResolver` (el `DnsResolver` de HttpClient):
    - resuelve con el `HostResolver` de OW-020 y clasifica **cada** dirección con `IpRangeClassifier`;
    - si alguna está bloqueada, lanza `BlockedTargetException`;
    - devuelve solo direcciones validadas, así que el cliente conecta exactamente a ellas;
    - sin plazo propio, porque la resolución del sistema no se puede interrumpir (sección DNS del documento del motor).
    - **Añadido durante la implementación:** una dirección literal se clasifica tal cual, sin preguntar a ningún resolver.
  - [x] Las reglas de `TargetUrlParser` sin resolver el nombre (esquema, forma del host, puerto y credenciales), antes de cada petición y en cada redirect, con `BlockedTargetException` y nunca el `422` de la API.
    - **Cambiado durante la implementación:** no hay un `TargetPolicy.validateSyntax` público que cada llamador tenga que recordar. La comprobación va dentro del cliente, en `EgressRequestGuard`, y ninguna petición se la salta, tampoco cada salto de un redirect.
    - Es el primer eslabón de la cadena de ejecución (`addExecInterceptorFirst`), antes del DNS y de conectar. Un `HttpRequestInterceptor` no servía: en httpclient5 5.x los ejecuta `MainClientExec` **después** de `ConnectExec`, así que el interceptor llegaba con la conexión ya abierta (lo destapó el test del puerto 22).
    - Un esquema que no es http ni https, o credenciales en la URL, los rechaza el propio cliente antes de la cadena, con `ClientProtocolException`. Tampoco salen ni resuelven nada.
  - [x] `HeaderPolicy.check` antes de cada petición: un header guardado antes de que existiera una regla, o escrito en la base por fuera de la API, nunca sale (`BlockedTargetException`). Va en el mismo `EgressRequestGuard`.
  - [x] Cliente sin proxy (ni el del entorno ni uno configurado), sin reintentos, sin redirects automáticos, sin cookies, sin compresión, sin cache de autenticación y sin reutilizar conexiones; límites de línea (8 KiB) y número (100) de headers de respuesta; TLS 1.2 o superior.
    - **Cambiado durante la implementación:** el timeout de conexión no se puede fijar por petición (en httpclient5 5.x ese ajuste está deprecado en `RequestConfig` y el build trata los avisos como errores). El cliente se crea con el timeout máximo (`EgressClientSettings.timeout`). Cada petición puede bajar el de la respuesta, y el plazo de cada check lo corta el deadline de OW-025.
  - [x] Regla ArchUnit: solo `egress` construye clientes HTTP (`HttpClients`, `HttpClientBuilder`, sus equivalentes asíncronos, `java.net.http.HttpClient`, `RestClient`, `RestTemplate`, `WebClient` y `URL.openConnection`).
  - [x] Evento de seguridad `egress.target_blocked` en el log, con el host y nunca la URL completa (la query puede llevar un token). La métrica `opswatch_egress_blocked_total` llega con OW-030.
- **Acceptance Criteria:**
  - Los casos 16, 17, 22 y 23 de la [tabla de SSRF](../security/ssrf-protection.md#5-casos-de-prueba-obligatorios).
    - **Matiz:** del caso 22, aquí se prueba el destino que no contesta, que se corta con el timeout de respuesta. El que gotea bytes necesita el deadline sobre la petición entera, que es de OW-025.
  - Una URL con IP literal pasa por `resolve()` (test).
  - Una clase de `monitoring` que instancia `HttpClients` hace fallar el build.
  - Un header `Metadata-Flavor` insertado en la base sin pasar por la API no sale. Aquí se prueba en el cliente; el camino desde la base lo recorrerá OW-026.
- **Testing:**
  - Unitarios: `GuardedDnsResolverTest` con `FakeHostResolver` (IP mixtas, rebinding: pública al guardar y privada al conectar, y literales sin pasar por el resolver).
  - Integración: `EgressHttpClientsTest` contra WireMock en `127.0.0.1`:
    - casos 16, 17 y 23;
    - la IP literal pasa por el resolver;
    - URL y headers comprobados otra vez antes de salir, sin DNS;
    - el proxy del entorno se ignora;
    - sin reintentos, redirects, cookies ni `Accept-Encoding`;
    - destino que no contesta;
    - `User-Agent`.
    - WireMock es `org.wiremock:wiremock-standalone` 3.13.2, solo en test: viene sombreado y no choca con Tomcat 11 (decisión de Ricardo del 2026-10-03).
    - Escucha en `127.0.0.1`, así que esos tests abren `opswatch.egress.allowed-private-cidrs=127.0.0.0/8`, el uso para el que existe la propiedad.
  - Arquitectura: la regla ArchUnit, y un test que comprueba que una clase de `monitoring` (`HandMadeHttpClient`, en los tests) la incumple.
  - Quitando `EgressRequestGuard` de la cadena, fallan los seis tests de URL y headers (comprobado).
- **Security considerations:** T-20, T-21 y T-23. Un proxy del entorno saltaría el resolver: por eso se desactivan las propiedades del sistema. Si una versión futura del cliente dejara de pasar por el resolver, el test de la IP literal lo detecta. Volver a validar al enviar lo que se validó al guardar no es redundante: las reglas cambian entre versiones, y la base se puede tocar por fuera de la API.
- **Dependencies:** OW-020, OW-022.
- **Definition of Done:** el documento de SSRF coincide con la implementación.

### OW-025 · `HttpMonitorClient` con Apache HttpClient 5
`feature` `security` · P1 · Milestone: v0.3.0 — Motor de monitoreo · **Hecha**

- **Context:** separar observar de juzgar ([motor](../architecture/monitoring-engine.md#5-httpmonitorclient)). Los headers llegan descifrados por `MonitorHeaders` (OW-022) como `RequestHeader` de `egress`. De OW-024 llega `EgressHttpClients`: el cliente ya comprueba la URL y los headers de cada petición antes de salir, y resuelve con el resolver protegido.
- **Objective:** `ApacheHttpMonitorClient` con deadline total, redirects manuales y clasificación de fallos.
- **Tasks:**
  - [x] `ProbeRequest`, con `List<RequestHeader>` y un `toString()` sin valores, y `HttpObservation` (sealed).
    - **Añadido durante la implementación:** el `toString()` tampoco imprime las credenciales ni la query de la URL, que puede llevar un token.
  - [x] `FailureReason` en el paquete raíz de `monitoring`: aparece en la firma de `MonitorWentDown` ([eventos](../architecture/events.md#2-catálogo)).
  - [x] Un cliente de `EgressHttpClients` (`TargetKind.MONITOR`, `max-concurrent-checks` conexiones, el timeout máximo de un monitor) creado una vez y cerrado al apagar.
    - `MonitoringEngineProperties` (`opswatch.monitoring.engine`) nace aquí con `max-concurrent-checks`, `max-redirects`, `deadline-grace` y `user-agent`. Las demás propiedades del motor llegan con OW-026.
  - [x] Deadline total con `cancel()` programado: `timeoutMs` más `opswatch.monitoring.engine.deadline-grace` (200 ms). También acota la conexión, cuyo timeout no se puede fijar por petición (OW-024).
    - Un hilo de plataforma (`check-deadline`) programa el corte de todos los checks. `cancel()` cierra el socket en el acto, también a mitad de un `connect`: httpclient5 5.6.4 ata el socket a la conexión antes de conectar (comprobado en su bytecode). Ese caso no tiene test: un `connect` que no termina no se simula igual en Windows y en Linux.
    - **Cambiado durante la implementación:** las peticiones no bajan el timeout de respuesta. Un `RequestConfig` por petición sustituye entero al del cliente de `egress`, y con él la espera máxima del pool. El deadline es el único plazo de cada check.
  - [x] Redirects manuales:
    - cada salto es una petición nueva del mismo cliente, así que `EgressRequestGuard` y el resolver protegido lo comprueban sin nada más;
    - cambio de método según el código. **Cambiado durante la implementación:** con `GET` y `HEAD` el método nunca cambia (`301`, `302` y `303` pasan a `GET` todo menos `HEAD`, y `307` y `308` lo conservan), así que no hay código que lo cambie;
    - headers solo al mismo origen (esquema, host y puerto) que la URL del monitor;
    - `opswatch.monitoring.engine.max-redirects` (5) como máximo y detección de bucles;
    - el `Location` se resuelve con `URIUtils.resolve` de httpclient5, que sigue la RFC 3986 (`URI.resolve` no lo hace con una referencia que solo trae query), y sin fragmento.
  - [x] Mapeo de excepción a `FailureReason`: `BlockedTargetException` → `TARGET_BLOCKED`, y también la `ClientProtocolException` con la que el cliente rechaza un esquema o unas credenciales en la URL (solo pueden venir de la base tocada por fuera de la API).
    - **Cambiado durante la implementación:** `ClientProtocolException` no basta para distinguirlas. El cliente también la usa para una respuesta que no puede leer (un header sin `:`, `HTTP/2.0` en la línea de estado). `ApacheHttpMonitorClient` reconoce antes de enviar lo que el cliente rechazaría (esquema, URL sin host, credenciales) y lo clasifica `TARGET_BLOCKED`; el resto de `ClientProtocolException` es `PROTOCOL_ERROR`. Sin ese paso, esas URL tampoco salen, pero contarían como un fallo del destino.
    - Una vez vencido el deadline, cualquier excepción del cliente es el corte: `TIMEOUT`.
  - [x] Cierre de la conexión tras recibir los headers: el cuerpo no se lee.
    - Cerrar la respuesta leería el cuerpo hasta el final, así que antes se cancela la petición, que cierra el socket.
  - [x] `User-Agent` de `opswatch.monitoring.engine.user-agent`.
    - El valor por defecto vive en `application.yml`, con la versión del pom que pone Maven al copiar los recursos: la de la release en un tag y `X.Y.0-SNAPSHOT` entre releases ([versionado](../development/versioning.md#aplicación-semantic-versioning)).
- **Acceptance Criteria:**
  - Los casos 18, 19 y 22 de la tabla de SSRF; el 22 con un destino que gotea bytes (un servidor de sockets en el test: WireMock no gotea headers).
  - Un destino que tarda más que `timeoutMs` devuelve `TIMEOUT` en menos de `timeoutMs` + 500 ms.
  - Cada fila de la [tabla de clasificación](../architecture/monitoring-engine.md#8-clasificación-de-fallos) produce su `FailureReason`.
  - `error_detail` es siempre un texto propio y genérico: las constantes de `Failures`.
- **Testing:**
  - Integración: `ApacheHttpMonitorClientTest` contra WireMock en `127.0.0.1` (códigos, retrasos, redirects, bucles, más de 5 saltos, TLS autofirmado, `Location` inválido).
    - **Cambiado durante la implementación:** se llama `*Test` y no `*IT`, como `EgressHttpClientsTest`: WireMock corre dentro del proceso y no necesita Docker.
    - Desde `monitoring`, el `EgressHttpClients` real lo da `TestEgressHttpClients` (tests, `egress.internal`).
    - El caso 22 usa un servidor de sockets propio que manda un byte de header cada 100 ms.
  - Seguridad:
    - redirect a otro origen sin `Authorization`;
    - redirect hacia `169.254.169.254`;
    - redirect a un puerto o un esquema que el cliente rechaza.
  - Unitarios: `FailuresTest` con cada fila de la tabla, también las que un destino simulado no produce de forma fiable (sin ruta, certificado caducado), y comprobando que el detalle nunca repite el mensaje de la excepción; `RedirectsTest`, `DeadlineTest`, `ProbeRequestTest` y `MonitoringEnginePropertiesTest`.
  - Comprobado que los tests detectan el fallo: sin el deadline, sin el reconocimiento de lo que rechaza el cliente o sin la regla del mismo origen, fallan.
  - `MonitoringModuleIT` (`@ApplicationModuleTest`, sin el módulo `egress`) simula `EgressHttpClients` con `@MockitoBean(answers = RETURNS_MOCKS)`: `create()` devuelve un cliente simulado, y `ApacheHttpMonitorClient` arranca y se cierra sin red.
- **Security considerations:** T-22 (redirect hacia la red interna), T-27 (credenciales reenviadas a otro host) y T-28 (el cuerpo no se guarda ni se muestra). Disponibilidad: el deadline impide que un destino hostil retenga un permiso más de `timeoutMs`.
- **Dependencies:** OW-024.
- **Definition of Done:** la tabla de clasificación del documento del motor está verificada por los tests.

### OW-027 · Registro de resultados y máquina de estados del monitor
`feature` · P1 · Milestone: v0.3.0 — Motor de monitoreo · **Hecha**

- **Context:** la [tabla de transiciones](../architecture/domain-model.md#monitorstate) es el núcleo de la correctitud. Incluye la carrera de la pausa que antes estaba en OW-031.
  - De OW-021 y OW-044 ya existen `MonitorState` (con `pause`, `resume` y `stop`), su bloqueo `findByIdForUpdate` y el orden de bloqueos: la fila del estado antes que la del monitor.
  - Va antes que OW-026 (decisión de Ricardo del 2026-10-03): se puede llamar directamente con un resultado, y el scheduler la usará.
- **Objective:** `CheckEvaluator`, `StateTransition` y `CheckResultRecorder`, con los eventos `MonitorWentDown` y `MonitorRecovered`.
- **Tasks:**
  - [x] Migración `monitoring_create_monitor_checks` (la `V8`), con PK `(monitor_id, checked_at)` y BRIN sobre `checked_at`.
  - [x] `MonitorState` mapea las columnas del último resultado que OW-021 dejó sin mapear (`last_check_status` y `last_failure_reason`).
  - [x] `CheckEvaluator` y `StateTransition` como funciones puras.
    - **Cambiado durante la implementación:** `CheckEvaluator` vive en `monitoring.engine`, junto a `HttpObservation`, y no en `domain`, que no depende del motor.
    - **Añadido durante la implementación:** una respuesta que llega después de `timeoutMs` (dentro del margen del deadline) es `DOWN` por `TIMEOUT`, con su código y su latencia: es lo que dice la definición de `TIMEOUT`.
  - [x] `CheckResultRecorder`:
    - toma `FOR UPDATE` sobre el estado y nunca sobre la fila de `monitors`: un check no cambia la configuración, ni su versión;
    - inserta el check con `JdbcClient` (`MonitorCheckRepository`), aplica la transición y publica el evento;
    - con el estado `PAUSED` (también el de un monitor borrado mientras el check estaba en vuelo), guarda el check sin transición;
    - **añadido durante la implementación:** tampoco hay transición para un check que empezó antes de `status_changed_at`. Es uno que estuvo en vuelo durante una pausa y una reanudación: pertenece al monitor de antes, y con un umbral de 1 abriría un incidente para un monitor que nadie ha comprobado desde que se reanudó;
    - el instante de una transición, `checked_at`, `last_checked_at` y el `occurredAt` de los eventos son el inicio del check, truncado a microsegundos.
    - Recibe un `MonitorSnapshot` (ids, nombre y `MonitorSettings` del monitor, leídos al reclamar el check) que construirá OW-026.
  - [x] `MonitorWentDown` y `MonitorRecovered` en el paquete raíz, con ids y sin datos personales. Nadie los escucha hasta OW-032.
  - [x] Los errores internos no cuentan como check: una `RuntimeException` propia, y también una `DecryptionFailedException` al descifrar los headers (una clave retirada antes de tiempo). Dejan un log de error con el id del monitor, sin check y sin transición.
    - Aquí, los de la transacción del resultado: la base de datos o un listener que lanza. `CheckResultRecorder.record` nunca lanza; lo revierte todo, lo registra en el log y lo cuenta en `opswatch.monitor.checks{outcome="ERROR"}`.
    - **Cambiado durante la implementación:** los errores de la petición y del descifrado ocurren antes de llegar aquí, y los trata OW-026 con el mismo contador.
    - El contador `opswatch.monitor.checks` (`opswatch_monitor_checks_total` en Prometheus) nace aquí, con `outcome` y `reason` (`NONE` si no hay `FailureReason`).
- **Acceptance Criteria:**
  - 3 fallos consecutivos → `DOWN` y un `MonitorWentDown`; 2 éxitos → `UP` y un `MonitorRecovered`.
  - Pausa concurrente con el registro de un resultado (50 repeticiones): el estado final es siempre `PAUSED` y el check queda guardado.
  - El resultado de un monitor borrado mientras su check estaba en vuelo se guarda, y el estado sigue `PAUSED` y sin programar.
  - Una `RuntimeException` propia no crea check ni cambia el estado, y cuenta en `outcome="ERROR"`.
- **Testing:**
  - Unitarios: `StateTransitionTest` con cada fila de la tabla y `CheckEvaluatorTest`; también `CheckOutcomeTest` y los casos nuevos de `MonitorStateTest`.
  - Integración (concurrencia): `CheckResultRecorderIT`, incluida la carrera de la pausa.
    - **Añadido durante la implementación:** la carrera de 50 repeticiones no detecta que falte el `FOR UPDATE` (comprobado quitándolo): la ventana de la actualización perdida es muy estrecha. Un segundo test la fuerza: una pausa retiene la fila, el resultado tiene que esperarla y no cambia nada.
    - El error interno se provoca con un listener que lanza en `MonitorWentDown`, añadido y quitado en el mismo test sobre el contexto compartido.
  - Comprobado que los tests detectan el fallo: sin el `FOR UPDATE` o sin la regla del check anterior a la reanudación, fallan.
- **Security considerations:** integridad del estado: `FOR UPDATE` serializa las transiciones de cada monitor. `error_detail` es un texto propio, nunca contenido de la respuesta (T-28).
- **Dependencies:** OW-025, OW-044.
- **Definition of Done:** cada fila de la tabla de transiciones del modelo de dominio tiene su test.

### OW-026 · Scheduler con `SKIP LOCKED` y dispatcher con virtual threads
`feature` `architecture` · P1 · Milestone: v0.3.0 — Motor de monitoreo · **Hecha**

- **Context:** [ADR-006](../adr/ADR-006-check-scheduling.md) y [ADR-007](../adr/ADR-007-http-client-and-concurrency.md). Une el cliente (OW-025) con el registro (OW-027), por eso va después de los dos. Incluye los tests de concurrencia que antes estaban en OW-031.
  - El claim toma la fila de `monitor_state` con `FOR UPDATE SKIP LOCKED`: una pausa, una reanudación o un borrado en curso la tienen bloqueada, y el claim la salta.
  - Después, una pausa o un borrado la dejan sin programar.
- **Objective:** `CheckClaimer` y `CheckDispatcher` con semáforo, sin catch-up y con apagado ordenado.
- **Tasks:**
  - [x] Consulta de claim (CTE con `FOR UPDATE SKIP LOCKED`). Exige además `monitors.deleted_at IS NULL` como defensa: un monitor borrado ya no está programado.
    - **Cambiado durante la implementación:** el CTE une `monitors` para el filtro y el intervalo, así que el bloqueo es `FOR UPDATE OF s SKIP LOCKED`, solo sobre la fila del estado. Sin el `OF s` bloquearía también la fila del monitor, y un `PATCH` esperaría al claim. La fila del monitor se lee sin bloquear: todo el que cambia su configuración bloquea antes la del estado, y el claim la salta.
  - [x] En la misma transacción corta, carga de la configuración y descifrado de los headers (`MonitorHeaders`). La petición HTTP ocurre fuera de toda transacción.
    - `MonitorHeaders` y su `unseal` pasan a ser públicos: los usa `monitoring.engine`.
  - [x] Dispatcher con `Semaphore` y executor de virtual threads; reclama como mucho los permisos libres.
    - Sin permisos libres no llama al claim. Un claim que falla (la base de datos) deja un log de error y el siguiente dispatch lo intenta de nuevo.
  - [x] Ejecución de cada check (de OW-025 y OW-027): el claim construye un `MonitorSnapshot` y el `ProbeRequest`; el hilo hace `HttpMonitorClient.probe`, `CheckEvaluator.evaluate` y `CheckResultRecorder.record`.
    - Una `RuntimeException` de la petición, o una `DecryptionFailedException` al descifrar los headers de un monitor, no es un check: log de error con el id del monitor y `opswatch.monitor.checks{outcome="ERROR"}`, el mismo contador que usa `CheckResultRecorder`. Un fallo de descifrado afecta a ese monitor, nunca al lote reclamado.
    - **Cambiado durante la implementación:** el log y el contador viven en `CheckResultRecorder.recordError`, que también usa su propio `record`. El claim trata igual cualquier `RuntimeException` al construir la petición de un monitor (no solo el descifrado), y la cuenta después del commit: un claim revertido no reclamó nada. El monitor queda reclamado, así que espera a su siguiente intervalo.
  - [x] `opswatch.monitoring.engine.enabled`, `true` por defecto y `false` en el perfil `test`.
    - Sin eso, el contexto compartido de los `@IntegrationTest` haría peticiones reales a `api.example.com` por cada monitor de los tests (el DNS falso lo resuelve a una IP pública).
    - Los tests del motor lo activan en su propio contexto.
    - Con él llegan `dispatch-interval`, `max-batch-size` y `shutdown-grace`, con los valores del catálogo. `overdue-threshold` llega con sus métricas (OW-030).
  - [x] Apagado ordenado (`SmartLifecycle`): deja de reclamar y espera como mucho `timeoutMs` más `opswatch.monitoring.engine.shutdown-grace`.
    - Lo que siga en vuelo después no se guarda. `ApacheHttpMonitorClient` cierra su cliente al apagarse (OW-025), y una petición cortada así llegaría como `CONNECTION_FAILED`: un fallo propio contado como del destino, que podría abrir un incidente falso.
    - **Concretado durante la implementación:** espera hasta el deadline más lejano de los checks en vuelo (`timeoutMs` más `deadline-grace` desde que se lanzaron) más `shutdown-grace`, en un hilo propio. Va en la fase del apagado ordenado del servidor web, así los dos esperan a la vez dentro de los 35 s de `timeout-per-shutdown-phase` y de los 40 s de `stop_grace_period`. Un check abandonado se reconoce porque su executor está cerrado; si la fase se agota antes, el `destroy` del dispatcher lo cierra, y Spring lo destruye antes que al cliente, del que depende.
- **Acceptance Criteria:**
  - 4 claimers en paralelo sobre 1 000 monitores vencidos, 20 rondas: cada monitor reclamado **exactamente una vez** por ronda (0 duplicados, 0 omitidos).
  - Un monitor atrasado más de un intervalo se ejecuta una vez y salta al siguiente intervalo (sin catch-up).
  - Con el semáforo lleno no se reclama nada.
  - Un monitor pausado o borrado durante el claim no se ejecuta.
  - El plan de la consulta de claim usa `ix_monitor_state_due`.
- **Testing:**
  - Unitarios: cálculo del siguiente `next_check_at` con `Clock` fijo.
    - **Cambiado durante la implementación:** el cálculo vive en la consulta de claim, así que se prueba en `CheckClaimerIT` con el instante del claim fijado. `CheckDispatcherTest` (unitario, con el claim simulado) prueba cuánto pide el dispatcher y cuándo no pide nada.
  - Integración (concurrencia): `CheckClaimerConcurrencyIT` con PostgreSQL real.
  - Integración: dispatcher con un `HttpMonitorClient` falso; `EXPLAIN` del claim.
    - `CheckDispatcherIT` construye cada dispatcher en el test, con el claim y el registro reales, y llama a `dispatch()`. `MonitoringEngineIT` activa el motor en su propio contexto (`@DirtiesContext`) y comprueba que un monitor vencido se ejecuta solo.
    - **Añadido durante la implementación:** los tests del motor reclaman en 2001 (`PastSchedule`). Comparten la base con todos los demás, que programan sus monitores a la hora real, y así solo ven los suyos; antes y después de cada test se desprograma todo lo anterior a 2002.
  - Comprobado que los tests detectan el fallo: sin el `FOR UPDATE` hay duplicados; sin `SKIP LOCKED` el claim espera a la pausa; con catch-up, sin el filtro de borrados o sin descartar los checks abandonados, fallan.
- **Security considerations:** una ejecución duplicada no es solo un fallo de correctitud: duplica el tráfico hacia terceros (T-26) y puede abrir incidentes falsos. El semáforo evita agotar hilos y conexiones (R-11, R-12). Los headers descifrados viven solo en memoria durante el check.
- **Dependencies:** OW-025, OW-027.
- **Definition of Done:** el algoritmo del documento del motor coincide con la implementación.

### OW-028 · Consulta de checks (cursor) y estadísticas
`feature` · P2 · Milestone: v0.3.0 — Motor de monitoreo · **Hecha**

- **Context:** historial y uptime por la API.
  - De la v0.1.0 existen `PageQuery` y `PageResponse` (paginación por offset); el cursor es nuevo.
  - De OW-021, la autorización de un monitor sobre su proyecto (`404` también para el monitor de un proyecto borrado).
- **Objective:** `GET /api/v1/monitors/{monitorId}/checks` y `GET /api/v1/monitors/{monitorId}/stats`.
- **Tasks:**
  - [x] `CursorPage` en `shared.web`, con un cursor opaco validado.
    - **Añadido durante la implementación:** `CursorQuery` y su `CursorQueryArgumentResolver`, como `PageQuery`: leen `limit` (50 por defecto, de 1 a 200) y `cursor`, y dan `400 invalid-parameter` si no valen. El cursor (`TimeCursor`) es Base64URL de `{"c":"<instante>"}` y solo se acepta exactamente lo que se escribe. La consulta pide `limit + 1` filas: la de más solo dice que hay otra página, y `nextCursor` es `null` en la última.
    - Filtros del historial: `status` (varios separados por comas), `from` (inclusivo) y `to` (exclusivo). `from` que no es anterior a `to` → `400 invalid-parameter`.
  - [x] Consulta de estadísticas (`FILTER` y `percentile_cont`).
    - **Cambiado durante la implementación:** dos consultas (los totales y los fallos por causa) en una transacción `REPEATABLE READ`, para que un check registrado entre las dos no cuente en una sí y en la otra no. Los tiempos (`avg`, `p50`, `p95` y `p99`) se redondean a milisegundos enteros en PostgreSQL y son `null` si ningún check tuvo respuesta.
  - [x] Ventanas `24h`, `7d` y `30d`. El uptime solo cuenta los checks hechos, así que el tiempo en pausa no suma ni resta.
    - **Añadido durante la implementación:** sin `window`, `24h`.
  - [x] Filas nuevas en la matriz de autorización (`MONITOR_READ`).
    - **Cambiado durante la implementación:** la autorización de un monitor por su id sale de `MonitorService` a `MonitorAccess`, que usan también `MonitorStatsQueries`: un solo sitio decide el `404` que habla del monitor.
- **Acceptance Criteria:**
  - Con datos conocidos, el uptime y los percentiles coinciden con los calculados a mano.
  - Un cursor manipulado → `400`; `limit=201` → `400`; una ventana fuera de la lista → `400 invalid-parameter`.
- **Testing:**
  - Unitarios: codificación del cursor (`CursorPageTest`).
  - Integración: `MonitorStatsIT` con datos sembrados, incluidos 30 días a 30 s (86 400 filas).
  - API y seguridad: IDOR en los dos endpoints (`CheckApiIT`). Un cursor del monitor de otra organización, usado en el propio, solo devuelve checks del propio.
  - Comprobado que los tests detectan el fallo: con el cursor ignorado, con `to` inclusivo o sin autorizar, fallan.
- **Security considerations:** un cursor manipulado no puede saltar a datos de otro monitor, porque solo contiene una fecha y la consulta siempre filtra por el `monitorId` autorizado. `limit` acotado contra consultas caras (disponibilidad).
- **Dependencies:** OW-027.
- **Definition of Done:** tiempo de `stats?window=30d` con 86 400 filas anotado.
  - **Medido el 2026-10-05** (local, Windows con Docker Desktop, PostgreSQL 18.6 de Testcontainers, caché caliente, una sola tabla con ese monitor): `statsOf` completo, autorización incluida, 27 a 33 ms en 20 llamadas (mediana 31 ms); la consulta de totales y percentiles, 20,6 ms (`EXPLAIN ANALYZE`), y la de fallos por causa, 3,6 ms. Anotado en [retención](../database/data-retention.md#cálculo-del-uptime-en-v1).

### OW-029 · Job de retención
`feature` `performance` · P2 · Milestone: v0.3.0 — Motor de monitoreo · **Hecha**

- **Context:** crecimiento de `monitor_checks` ([retención](../database/data-retention.md)). Los refresh tokens ya los purga `RefreshTokenPurgeJob` (OW-014), y el archivo del registro de eventos `EventPublicationPurgeJob` (OW-034): esta issue no los toca.
- **Objective:** purga diaria en lotes de los checks antiguos, y de los checks y el estado de los monitores borrados.
- **Tasks:**
  - [x] `CheckRetentionJob` con `opswatch.retention.cron`, `opswatch.retention.checks` (30 días) y lotes de `opswatch.retention.batch-size` (10 000).
    - `CheckRetentionProperties` valida `checks` (positivo) y `batch-size` (al menos 1): una retención imposible no arranca la aplicación.
  - [x] **Sin advisory lock** (decisión de Ricardo del 2026-10-03, coherente con OW-014 y OW-034): cada lote elige sus filas con `FOR UPDATE SKIP LOCKED`. Dos instancias se reparten el trabajo sin repetirlo ni esperarse, y ninguna retiene una conexión durante toda la purga.
    - Cada lote es una transacción propia. Se repite hasta que uno vuelve con menos filas que el lote: lo que quedara lo tiene bloqueado otra instancia, que lo borra.
  - [x] Checks de los monitores borrados en lotes, y después su `monitor_state`. La fila de `monitors` se queda: la referenciarán los incidentes desde la v0.4.0.
    - Los checks de un monitor borrado se borran sea cual sea su edad. Su estado, solo cuando ya no le quedan checks (`NOT EXISTS`), con `FOR UPDATE OF s SKIP LOCKED`: un resultado que se está registrando retiene la fila y el monitor espera a la purga siguiente.
    - **Añadido durante la implementación:** si un resultado se registra justo entre la comprobación de que no quedan checks y el bloqueo del estado, ese check queda sin estado hasta la purga siguiente, que lo borra. No rompe nada: `monitor_checks` referencia a `monitors`, no a `monitor_state`.
  - [x] Si el estado de un monitor borrado ya no existe cuando vuelve un check en vuelo, el registro descarta el resultado sin error.
    - `CheckResultRecorder` no guarda el check y no lo cuenta, ni como resultado ni como `ERROR`. Antes lanzaba y contaba un `ERROR`.
  - [x] Métricas de filas borradas y de duración (`opswatch_retention_deleted_rows_total{table}` y `opswatch_retention_duration_seconds{table}`).
    - `table` es `monitor_checks` (los checks antiguos y los de monitores borrados) o `monitor_state`. Se exportan a Prometheus con OW-030.
- **Acceptance Criteria:**
  - Borra solo lo anterior a la fecha de corte.
  - Dos instancias a la vez no borran dos veces la misma fila ni se esperan.
  - Lotes de 10 000 filas como máximo por transacción.
  - El estado de un monitor borrado desaparece solo después de sus checks.
- **Testing:**
  - Integración: `CheckRetentionJobIT`, incluidas dos ejecuciones simultáneas.
    - Los checks del test son de 1995, un pasado que no usa ningún otro test: el corte cae entre ellos y después de nada más. El job se construye en el test con un `Clock` fijo.
    - Las dos ejecuciones: una retiene su lote sin confirmar y la otra borra el resto sin esperarla; entre las dos, cada fila una vez.
    - El registro de un resultado sin estado está en `CheckResultRecorderIT`, y la validación de las propiedades en `CheckRetentionPropertiesTest`.
  - Comprobado que los tests detectan el fallo: con el corte inclusivo, sin `SKIP LOCKED` o sin la condición de que no queden checks, fallan.
- **Security considerations:** integridad y disponibilidad: un error en la fecha de corte borraría historial válido (el test lo cubre), y un `DELETE` masivo sin lotes bloquearía la tabla. Sin dato sensible nuevo.
- **Dependencies:** OW-027.
- **Definition of Done:** propiedades de retención en el catálogo y en [retención](../database/data-retention.md).

### OW-030 · Métricas del motor con Micrometer
`devops` `performance` · P2 · Milestone: v0.3.0 — Motor de monitoreo · **Hecha**

- **Context:** sin métricas no hay evidencia para las decisiones de las Fases 7 a 10. El gauge `opswatch_event_publications_incomplete` (OW-034) ya existe y se exporta con lo demás.
- **Objective:** las métricas de la Fase 3 de [observabilidad](../devops/observability.md#métricas-propias) en `/actuator/prometheus`.
- **Tasks:**
  - [x] `io.micrometer:micrometer-registry-prometheus` sin versión propia: la fija el BOM (1.17.1). Decisión de Ricardo del 2026-10-03.
  - [x] `prometheus` en `management.endpoints.web.exposure.include`, solo en el puerto de management (8081), que no se publica.
  - [x] Contadores, histogramas con buckets explícitos y gauges recalculados de forma periódica, nunca en el scrape. Incluye `opswatch_egress_blocked_total{reason}`.
    - `opswatch_monitor_checks_total{outcome, reason}` ya existe (OW-027, en `CheckResultRecorder`); `reason` es `NONE` cuando no hay `FailureReason`.
    - Los nombres viven en `EngineMetrics`, y los buckets de los histogramas en `application.yml` (`management.metrics.distribution.slo`): lag y duración de los checks como en el documento de observabilidad; **añadidos** los del claim (5 ms a 1 s) y los de las purgas de retención (0,1 s a 15 min).
    - `opswatch_monitor_check_duration_seconds{outcome}` mide la petición; `outcome` es el del check o `ERROR` si la petición lanzó. Un check abandonado al apagar no se mide.
    - `opswatch_monitor_checks_in_flight` existe mientras el dispatcher corre: se registra al arrancar y se quita al parar.
    - `opswatch_monitor_checks_overdue` lo recalcula `OverdueChecks` cada 15 s, en todas las instancias, también sin motor. Llega `opswatch.monitoring.engine.overdue-threshold` (5 s).
    - `opswatch_scheduler_dispatcher_saturated_total` existe desde que arranca el dispatcher, a cero.
    - `opswatch_egress_blocked_total{reason}`: `ADDRESS`, `URL` o `HEADER`, lo que el cliente de `egress` para al salir. Los rechazos al guardar ya son un `422` y no cuentan.
  - [x] Test de que ninguna métrica lleva etiquetas de alta cardinalidad.
  - [x] Medición informal con 100 y 1 000 monitores contra un destino local.
  - **Añadido durante la implementación:** `ApplicationStartupIT` arrancaba sin el perfil `test`, así que desde OW-026 su contexto tenía el motor activo, con el DNS y el cliente reales, y mientras seguía en la caché de contextos comprobaba los monitores vencidos de la base compartida. Ahora lo desactiva por propiedad.
- **Acceptance Criteria:** después de ejecutar checks, las métricas aparecen con los valores esperados; ninguna etiqueta tiene `monitorId`, `organizationId` ni URL.
- **Testing:**
  - Integración: `EngineMetricsIT` y el test de cardinalidad.
    - `EngineMetricsIT`: lag, duración y claim tras checks reales con un cliente falso, con sus buckets; error de la petición; checks en vuelo y dispatches saturados; vencidos con un reloj de 2001 (`PastSchedule`); el scrape de Prometheus con los nombres del catálogo; y ninguna etiqueta con nombres de identificadores, UUID ni URL en **todas** las métricas de la aplicación.
    - `ApplicationStartupIT`: `/actuator/prometheus` responde en el puerto de management y no en el de la API.
    - `GuardedDnsResolverTest` y `EgressHttpClientsTest` cuentan los bloqueos por razón.
  - Rendimiento: la medición informal (no es un benchmark formal).
  - Comprobado que los tests detectan el fallo: con el id del monitor como etiqueta o sin los buckets, fallan.
- **Security considerations:** `/actuator/prometheus` solo en el puerto de management, que no se publica; sin identificadores de clientes en las métricas (fuga de información y cardinalidad).
- **Dependencies:** OW-026, OW-027.
- **Definition of Done:** resultado de la medición informal en `docs/performance/results/`.
  - [Medición del 2026-10-05](../performance/results/2026-10-05-medicion-informal-motor.md): con 1 000 monitores a 30 s, 33,1 checks/s de 33,3, lag p95 0,97 s, claim p95 17 ms, 6 % de un núcleo y sin duplicados.

### OW-031 · Tests de concurrencia del motor
`testing` · P1 · Milestone: v0.3.0 — Motor de monitoreo · **Cerrada**

Fusionada en OW-026 (claimers concurrentes) y OW-027 (pausa concurrente con el registro de un resultado): un test de concurrencia pertenece a la issue que introduce la concurrencia.

---

## v0.4.0 — Incidentes y notificaciones

Orden: OW-032 → OW-033 → OW-035 → OW-036 → OW-043. Las entregas (OW-036) necesitan incidentes que notificar (OW-032) y canales a los que enviar (OW-035). La firma de los webhooks (OW-043) va al final porque reutiliza el worker de OW-036.

Refinada el 2026-10-05 contra lo que dejó construido la v0.3.0:
- `MonitorWentDown` y `MonitorRecovered` se publican dentro de la transacción de `CheckResultRecorder`, que bloquea la fila de `monitor_state` y **nunca lanza**: si un listener síncrono falla, se revierten el check y su cambio de estado, y se cuenta como `ERROR`;
- `MonitorPaused` y `MonitorDeleted` se publican dentro de la transacción de la pausa y del borrado, también con la fila del estado bloqueada; la limpieza de un proyecto borra monitor a monitor (OW-044);
- la retención conserva la fila de `monitors` para que la referencien los incidentes (OW-029);
- en `egress`, `TargetKind.WEBHOOK` (solo `https`) y `EgressHttpClients`, cuyos clientes nunca siguen redirects;
- `SecretCipher` con dato asociado, el registro de eventos (OW-034), `PageQuery`, `ETags`, `ProjectDirectory.lockActive`, `LockSpace`, `AccessControl` con los permisos `INCIDENT_*` y `CHANNEL_*`, y la matriz de autorización;
- el limitador de peticiones vive en `identity.security` (`AuthRateLimiter`), donde `notification` no puede usarlo.

Decisiones de Ricardo en el refinamiento (2026-10-05):
- acknowledge y recuperación se serializan con un bloqueo pesimista de la fila del incidente, no con `@Version`: así ningún check se pierde;
- emails multipart, en texto y en HTML, con Thymeleaf;
- GreenMail como SMTP de los tests de integración;
- los webhooks no siguen redirects;
- los canales limitados a un proyecto se borran con él;
- los incidentes de un proyecto o monitor borrado siguen visibles como historial;
- versiones: `spring-boot-starter-mail` y Thymeleaf sin versión propia (las fija el BOM de Boot 4.1.1: Angus Mail 2.0.5 y Thymeleaf 3.1.5), `com.icegreen:greenmail-junit5` 2.1.14 en test y `axllent/mailpit:v1.31.4` fijado por digest;
- la versión en `/actuator/info` (`build-info`) pasa a la Fase 6, donde la comprueban los smoke tests.

### OW-032 · Incidentes: apertura y resolución automáticas
`feature` · P1 · Milestone: v0.4.0 — Incidentes y notificaciones · **Hecha**

- **Context:** [ciclo de vida de incidentes](../architecture/incident-lifecycle.md) y [eventos](../architecture/events.md). Los cuatro eventos del monitor ya se publican (OW-027 y OW-044), dentro de transacciones que tienen bloqueada la fila de `monitor_state`, y nadie los escucha todavía.
- **Objective:** el listener síncrono de `incident` abre y resuelve incidentes a partir de los eventos del monitor.
- **Tasks:**
  - [x] Migración `incident_create_incidents_and_timeline`, con el DDL del [diseño](../database/database-design.md) y el índice único parcial `ux_incidents_one_active_per_monitor` (`(monitor_id) WHERE status <> 'RESOLVED'`).
  - [x] `MonitorEventsListener` (`@EventListener`, en la transacción del publicador) para `MonitorWentDown`, `MonitorRecovered`, `MonitorPaused` y `MonitorDeleted`. Sin I/O externo: si lanza, `CheckResultRecorder` revierte el check entero, y la pausa o el borrado fallan.
  - [x] Apertura idempotente con `INSERT … ON CONFLICT DO NOTHING` sobre el índice parcial, con el nombre del monitor, la causa y el código HTTP del evento, y su entrada `OPENED` en el timeline. `opened_at` es el `occurredAt` del evento.
  - [x] Resolución: lee el incidente activo con `FOR UPDATE`, en el orden de bloqueos estado del monitor → incidente (el acknowledge de OW-033 toma el mismo bloqueo), y lo pasa a `RESOLVED` con `AUTO_RECOVERED`, `MONITOR_PAUSED` o `MONITOR_DELETED`. `resolved_by` es quien pausó o borró, y nulo en la recuperación. Añade su entrada `RESOLVED`. Sin incidente activo no hace nada (pausar un monitor `UP`, por ejemplo).
  - [x] Eventos `IncidentOpened`, `IncidentAcknowledged` e `IncidentResolved` en el paquete raíz de `incident`, con la forma del [catálogo](../architecture/events.md#incident). Se publican en la misma transacción; los escuchará `notification` con el registro (OW-036).
  - [x] Métricas `opswatch_incidents_opened_total` y `opswatch_incidents_active`. El gauge lo recalcula una tarea programada cada 30 s, nunca el scrape.
  - **Decisiones de la implementación:**
    - la migración es `V9`. Añade dos restricciones que el diseño no tenía: `ck_incidents_cause`, con las mismas causas que `monitor_checks`, y `ck_incidents_monitor_name`, con el límite de 100 caracteres del nombre de un monitor;
    - `IncidentLifecycle` lleva `@Transactional(propagation = MANDATORY)`: un evento publicado fuera de una transacción falla en lugar de escribir por su cuenta, porque así no se podría mantener la invariante;
    - la apertura va con JDBC (`NewIncidentRepository`) y la resolución con JPA (`IncidentRepository.findActiveByMonitorIdForUpdate`); el timeline, también con JDBC, porque solo se añade;
    - el contador de aperturas y el log `incident.opened`/`incident.resolved` van después del commit: un check revertido no abrió nada;
    - `Resolution` va en el paquete raíz, porque viaja en `IncidentResolved`; la causa viaja como texto, para que `notification` no dependa de `monitoring`.
- **Acceptance Criteria:** una caída = un incidente; pausar un monitor caído lo resuelve con `MONITOR_PAUSED`; borrar el proyecto de un monitor caído lo resuelve con `MONITOR_DELETED`; dos `MonitorWentDown` seguidos no crean dos incidentes; insertar a mano un segundo incidente activo para el mismo monitor viola `ux_incidents_one_active_per_monitor`; si el listener falla, el check no se guarda, el estado no se mueve y el siguiente check vuelve a evaluar la transición.
- **Testing:**
  - Módulo: `IncidentModuleIT` (`@ApplicationModuleTest` con `Scenario`): apertura, evento repetido, recuperación, pausa y borrado con su autor, pausa sin incidente, una caída nueva tras resolver y un evento fuera de transacción.
  - Integración: la restricción única y la de las resoluciones completas (`IncidentRepositoryIT`).
  - Integración: `MonitorIncidentsIT` con el `CheckResultRecorder`, el `MonitorService` y el `ProjectService` reales: una caída y su recuperación, la pausa y la reanudación, el borrado del proyecto, un check revertido por un listener que lanza (sin incidente ni contador) y el gauge.
  - Comprobado que los tests detectan el fallo: sin `ON CONFLICT` el evento repetido lanza, y con el contador antes del commit cuenta una apertura revertida.
- **Security considerations:** integridad del estado entre módulos: el listener síncrono y el índice único garantizan la invariante aunque haya duplicados. Los eventos llevan solo ids, el nombre del monitor y la causa, nunca la URL ni los headers.
- **Dependencies:** OW-027, OW-044.
- **Definition of Done:** la invariante "un incidente activo por monitor" está probada en la base de datos y en la aplicación.

### OW-033 · Acknowledge, listados y timeline
`feature` · P2 · Milestone: v0.4.0 — Incidentes y notificaciones · **Hecha**

- **Context:** la interacción humana con los incidentes. No hay resolución manual en V1 ([por qué](../architecture/incident-lifecycle.md#por-qué-no-hay-resolución-manual-r6)).
- **Objective:** `GET /api/v1/organizations/{orgId}/incidents`, `GET /api/v1/incidents/{incidentId}` y `POST /api/v1/incidents/{incidentId}/acknowledge`.
- **Tasks:**
  - [x] Acknowledge con nota opcional (500 caracteres como máximo). Lee el incidente con `FOR UPDATE`, el mismo bloqueo que la resolución de OW-032 (decisión de Ricardo del 2026-10-05): `OPEN` pasa a `ACKNOWLEDGED`, con su entrada en el timeline y `IncidentAcknowledged`. Cualquier otro estado da `409 business-rule-violation`.
  - [x] Listado por organización con `PageQuery`: filtros `status`, `projectId`, `monitorId`, `from` y `to`; `sort` por `openedAt` (por defecto, descendente) o `resolvedAt`.
  - [x] Detalle con el timeline, el actor de cada entrada (`UserDirectory`) y `durationSeconds` al resolverse.
  - [x] Autorización por la organización del incidente (`AccessControl.require` con `INCIDENT_READ` o `INCIDENT_ACKNOWLEDGE`), no por su proyecto: los incidentes de un proyecto o un monitor borrados siguen visibles como historial (decisión de Ricardo del 2026-10-05). Quien no es miembro recibe un `404` que habla del incidente.
  - [x] Filas nuevas en la matriz de autorización.
  - **Decisiones de la implementación:**
    - `incident` puede depender de `identity` (solo `UserDirectory`) para los nombres del timeline: decisión de Ricardo del 2026-10-05. La regla de módulos lo prohibía y el refinamiento no lo vio. Pasar por `organization` dejaría sin nombre a quien ya no es miembro;
    - la nota es una línea (`VisibleText`): sin saltos de línea ni caracteres de control. Un cuerpo vacío o sin nota es válido;
    - el listado va con una `Specification` de Spring Data (`IncidentFilter`), y `status` admite varios valores, como el historial de checks;
    - el acknowledge vacía el contexto de persistencia (`flush`) antes de responder, para devolver la versión nueva;
    - el listado no lleva el timeline ni `acknowledgedBy`: el detalle sí.
- **Acceptance Criteria:** acknowledge sobre `OPEN` → `ACKNOWLEDGED`; sobre `RESOLVED` → `409`; un `VIEWER` → `403`; acknowledge a la vez que la recuperación: las dos se serializan sobre la fila del incidente; si gana la recuperación, el acknowledge da `409 business-rule-violation`, y el check se guarda siempre; los incidentes de un proyecto borrado salen en el listado y por id.
- **Testing:**
  - API y seguridad: `IncidentApiIT` (acknowledge con y sin nota, `409` sobre un incidente ya reconocido o resuelto, notas rechazadas, detalle de un incidente resuelto por una pausa, listado con filtros y orden, parámetros rechazados, incidentes de un proyecto borrado, IDOR y OpenAPI) y tres filas nuevas en `EndpointAuthorizationMatrixIT`.
  - Integración (concurrencia): `AcknowledgeConcurrencyIT`. Con la fila del incidente retenida por una recuperación, el acknowledge espera y después da `409`; con el acknowledge primero, el check que recupera el monitor espera y resuelve el incidente `ACKNOWLEDGED`, sin perder el check.
  - Comprobado que los tests detectan el fallo: sin el `FOR UPDATE` del acknowledge, falla por versión en lugar de dar `409`.
- **Security considerations:** la nota tiene como máximo 500 caracteres y se escapa al mostrarla (XSS en un frontend futuro). El bloqueo de la fila evita perder actualizaciones sin descartar checks.
- **Dependencies:** OW-032.
- **Definition of Done:** el catálogo de endpoints coincide con la implementación.

### OW-035 · Canales de notificación (email y webhook)
`feature` `security` · P2 · Milestone: v0.4.0 — Incidentes y notificaciones · **Hecha**

- **Context:** a dónde avisar ([modelo de dominio](../architecture/domain-model.md#notificationchannel)). El endpoint de prueba y Mailpit pasan a OW-036: hasta entonces no hay nada que envíe.
- **Objective:** CRUD de canales con la configuración cifrada y un secreto de firma que se muestra una sola vez.
- **Tasks:**
  - [x] Migración `notification_create_channels_and_deliveries`. `notification_deliveries` admite ya las entregas de prueba de OW-036: `event_type` `TEST` con `incident_id` nulo.
  - [x] Crear, listar, leer, `PATCH`, borrar y `rotate-secret`, como en el [catálogo](../api/endpoints-v1.md#canales-de-notificación-notification), con `ETag` e `If-Match` como las organizaciones.
  - [x] Configuración cifrada con `SecretCipher`. El dato asociado lleva el propósito y el id del canal, distinto del de los headers de monitor, para que un texto cifrado no se pueda mover de una tabla a otra.
  - [x] Email: de 1 a `recipients-per-channel` (10) direcciones válidas y sin repetir.
  - [x] Webhook:
    - la URL pasa `TargetPolicy.validate(url, TargetKind.WEBHOOK)`, que solo admite `https` y resuelve el DNS fuera de la transacción;
    - secreto de 32 bytes de `SecureRandom` con prefijo `whsec_`, que solo sale en las respuestas de creación y de rotación. En el resto, la configuración va enmascarada.
  - [x] Cuota `channels-per-organization` (10), serializada con un advisory lock como la de monitores (espacio nuevo en `LockSpace`).
  - [x] `projectId` opcional: el proyecto tiene que ser de la organización y no estar borrado. El canal se crea con el proyecto en `FOR SHARE` (`ProjectDirectory.lockActive`), como un monitor, para que no sobreviva a un borrado concurrente.
  - [x] Listener asíncrono de `ProjectDeleted` (`@ApplicationModuleListener`, registro de OW-034) que borra los canales del proyecto y, por cascada, sus entregas (decisión de Ricardo del 2026-10-05). Idempotente.
  - [x] Filas nuevas en la matriz de autorización.
  - **Añadido durante la implementación:** el listener también escucha `OrganizationDeleted` y borra todos los canales de la organización. Sin eso, a los canales de todos los proyectos de una organización borrada les llegaría, desde OW-036, la resolución de los incidentes que cierra el borrado de sus monitores.
  - **Decisiones de la implementación:**
    - la configuración sale enmascarada para todos los lectores, como pide el modelo de autorización: los destinatarios con la dirección enmascarada (desde OW-046, con su estado) y la URL solo con su origen (`https://hooks.example.com/…`);
    - los destinatarios se guardan en minúsculas, como los emails de `identity`, y se comparan así para rechazar repetidos;
    - borrado físico con sus entregas (`ON DELETE CASCADE`): los canales no tienen `deleted_at`, y todos cuentan para la cuota;
    - el tipo no cambia nunca; en `PATCH`, la parte del otro tipo da `400 not-applicable`, y una URL nueva conserva el secreto;
    - el dato asociado es `notification_channels.config:<channelId>`; el espacio de advisory locks nuevo es el 3 (`CHANNELS_OF_ORGANIZATION`);
    - un `projectId` de otra organización da el `404` del proyecto.
- **Acceptance Criteria:** un webhook `http://` → `422`; el secreto solo aparece en la respuesta de creación y en la de rotación; el canal 11 de una organización → `422 quota-exceeded`; un `projectId` de otra organización → `404`; borrar el proyecto borra sus canales.
- **Testing:**
  - API y seguridad: `ChannelApiIT` (creación con destinatarios normalizados y enmascarados, secreto solo al crear y al rotar y nunca en claro en la base, validaciones, cuota, proyecto de otra organización, `PATCH` parcial con `If-Match`, rotación de un canal email, borrado, permisos de `MEMBER`, IDOR y OpenAPI) y seis filas nuevas en `EndpointAuthorizationMatrixIT`.
  - Seguridad: caso 26 de la tabla de SSRF (webhook `http`), URL de webhook hacia una red privada, loopback y metadata, y un texto cifrado copiado de otro canal que no se descifra.
  - Integración: borrado de los canales por `ProjectDeleted` y por `OrganizationDeleted`.
  - Comprobado que los tests detectan el fallo: con el secreto siempre en la respuesta, sin la cuota o con la URL sin enmascarar, fallan.
- **Security considerations:** T-30 (SSRF por webhooks), T-32 (lectura de secretos) y T-35 (límites de canales y destinatarios).
- **Dependencies:** OW-018, OW-022, OW-024, OW-044.
- **Definition of Done:** el catálogo de endpoints coincide con la implementación.

### OW-036 · Entrega de notificaciones: listener, worker con reintentos y email
`feature` · P2 · Milestone: v0.4.0 — Incidentes y notificaciones · **Hecha**

- **Context:** efecto lateral fiable a partir de los eventos de incidentes. Los webhooks firmados van en OW-043.
- **Objective:** listener asíncrono que crea las entregas, worker que las envía por email con backoff, y endpoint de prueba de canales.
- **Tasks:**
  - [x] Dependencias `spring-boot-starter-mail` y `org.thymeleaf:thymeleaf` sin versión propia (el BOM fija Angus Mail 2.0.5 y Thymeleaf 3.1.5), y `com.icegreen:greenmail-junit5` 2.1.14 en test. Decisión de Ricardo del 2026-10-05.
  - [x] `IncidentEventsListener` (`@ApplicationModuleListener`, registro de OW-034): una entrega `PENDING` por canal habilitado aplicable, es decir, de la organización y del proyecto del incidente o sin proyecto. La clave única da la idempotencia (`ON CONFLICT DO NOTHING`).
  - [x] `DeliveryWorker`, en todas las instancias, sin I/O dentro de transacciones:
    - reclama en una transacción corta con `FOR UPDATE SKIP LOCKED`, suma el intento y aparta la entrega (`next_attempt_at` = ahora + timeout del envío + margen) para que otra instancia no la tome en vuelo;
    - envía fuera de la transacción;
    - guarda el resultado en otra transacción corta: `SENT`, el siguiente intento según el backoff (0 s, 30 s, 2 min, 10 min, 30 min y 1 h) o `FAILED` tras el sexto;
    - la entrega es at-least-once: una caída entre el envío y el registro repite el envío;
    - un canal deshabilitado no envía: su entrega pasa a `FAILED` con `channel disabled`.
  - [x] `EmailSender` con Spring Mail:
    - multipart en texto y en HTML con Thymeleaf (decisión de Ricardo), con un `TemplateEngine` propio para las plantillas de email, sin el starter ni `ViewResolver`;
    - `th:text` escapa el nombre del monitor, y el asunto no admite saltos de línea;
    - remitente `opswatch.notification.email.from`, obligatorio;
    - timeouts de SMTP (`mail.smtp.connectiontimeout`, `timeout` y `writetimeout`), porque Jakarta Mail espera sin límite por defecto;
    - `management.health.mail.enabled=false`, para que un SMTP caído no tumbe la readiness.
  - [x] `POST /api/v1/notification-channels/{channelId}/test` (desde OW-035): `202` y una entrega `TEST`, sin incidente, que procesa el mismo worker. 5 por minuto por canal (`opswatch.notification.test.rate-limit`).
  - [x] Limitador genérico en `shared`, sacado de `AuthRateLimiter` sin cambiar su comportamiento: `notification` no puede depender de `identity`.
  - [x] `GET /api/v1/notification-channels/{channelId}/deliveries`, paginado, con el estado y los intentos, nunca el contenido.
  - [x] Purga diaria de las entregas de más de `opswatch.retention.deliveries` (90 días), con el cron común y en lotes con `SKIP LOCKED`, como OW-029. Cuenta en `opswatch_retention_deleted_rows_total{table="notification_deliveries"}`.
  - [x] Métrica `opswatch_notification_deliveries_total{channel_type, result}`.
  - [x] Mailpit en Compose (profile `mail`), `axllent/mailpit:v1.31.4` fijado por digest (desde OW-035).
  - **Decisiones de la implementación:**
    - el worker lee el incidente con una API pública nueva de `incident`, `IncidentDirectory` (`findById` → `IncidentSummary`): la entrega no guarda el contenido, y el email se compone en cada intento con el incidente tal como está;
    - el worker solo reclama las entregas de los tipos para los que tiene emisor (`ChannelSender`). Hasta OW-043 no hay emisor de webhooks: sus entregas esperan `PENDING` en la cola, sin intentos, y OW-043 las envía al añadir `WebhookSender`;
    - el claim bloquea `FOR UPDATE OF d`: solo la fila de la entrega, así que un `PATCH` del canal nunca espera a un claim (mismo motivo que `OF s` en el motor, OW-026);
    - el resultado se registra solo si la entrega sigue en ese intento (`attempts = :attempt`): un worker cuyo apartado venció, y cuya entrega tomó otro, no pisa el intento nuevo;
    - el apartado es `opswatch.notification.delivery.lease` (5 min, propiedad nueva): un envío por SMTP no tiene un plazo total, solo los timeouts de cada operación, y el apartado tiene que superarlos;
    - el listener y la entrega `TEST` toman los canales con `FOR KEY SHARE`: un canal que se borra a la vez espera a que se escriban sus entregas y las borra con él, en lugar de romper la FK. Un canal borrado entre la autorización y la prueba da `404`;
    - `opswatch.notification.delivery.enabled` (propiedad nueva), como el motor: `false` en el perfil `test`, en `ApplicationStartupIT` y en una instancia que solo sirve la API. Sin worker tampoco existe `EmailSender`, y `email.from` y `spring.mail.host` solo se exigen con él;
    - `last_error` dice qué falló del servidor (`SMTP server unreachable`, `SMTP server timed out`, `SMTP authentication failed`, `SMTP server rejected the message or a recipient`), nunca la dirección rechazada: la API muestra los destinatarios enmascarados. Un fallo nuestro (descifrado, plantilla) es `internal error: <excepción>` y un `ERROR` en el log;
    - el backoff tiene una espera por intento, y la primera es la de antes del primer intento: el arranque falla si no hay tantas como `max-attempts`;
    - un solo mensaje por entrega a todos los destinatarios, con `X-OpsWatch-Delivery-Id` (el id de la entrega, igual en cada intento) y `Auto-Submitted: auto-generated` (RFC 3834, contra respuestas automáticas);
    - el limitador es `shared.ratelimit.KeyedRateLimiter`, y `RateLimit` pasó a ese paquete. La prueba se autoriza antes del límite: un `VIEWER` o alguien ajeno no gastan las pruebas del canal. `GET …/deliveries` tiene el permiso del canal (`CHANNEL_READ`): un `VIEWER` recibe `403`;
    - alcanzar el límite de pruebas deja un evento de seguridad `notification.test_rate_limited` por ráfaga.
- **Acceptance Criteria:**
  - Una caída de 10 minutos → exactamente un email de apertura y uno de resolución por canal.
  - Con el SMTP caído, las entregas se reintentan y acaban en `SENT` al volver, o en `FAILED` tras 6 intentos.
  - Un `IncidentOpened` duplicado no crea una segunda entrega.
  - Si la aplicación se reinicia entre la apertura del incidente y la creación de las entregas, se crean al reiniciar, una sola vez.
  - El sexto envío de prueba de un canal en un minuto → `429`.
  - Con el SMTP caído, la readiness sigue `UP`.
- **Testing:**
  - Integración: worker contra GreenMail, parándolo dentro del test para simular la caída (reintentos con `MutableClock`, `SENT` al volver y `FAILED` tras 6 intentos). Es `DeliveryWorkerIT`, que cubre también la caída de 10 minutos de punta a punta (con el `CheckResultRecorder` real), el canal deshabilitado, la prueba, los webhooks que esperan, el resultado tardío tras vencer el apartado y la concurrencia del claim (`SKIP LOCKED` y `OF d`). Reclama en 2001 con un worker construido a mano, como los tests del motor.
  - Módulo: idempotencia ante eventos duplicados (`NotificationModuleIT`, con los canales aplicables y los que no).
  - Integración: reinicio con publicaciones pendientes, como `ProjectCleanupRestartIT` (`DeliveryRestartIT`).
  - Seguridad: un nombre de monitor con HTML y con saltos de línea sale escapado en el cuerpo y no rompe el asunto (`EmailTemplatesTest`, y `EmailSenderTest` contra GreenMail en el proceso).
  - API: `DeliveryApiIT` (prueba, `429` con `Retry-After`, permisos, que las negativas no gastan pruebas y listado sin contenido) y dos filas nuevas en `EndpointAuthorizationMatrixIT`. Purga: `DeliveryRetentionJobIT`. Readiness con el SMTP caído: `ApplicationStartupIT`.
  - Comprobado que los tests detectan el fallo: sin `ON CONFLICT`, sin la comprobación del intento al registrar, sin `SKIP LOCKED`, sin `OF d`, sin limpiar el asunto, con `th:utext`, con el límite antes de autorizar y sin `management.health.mail.enabled=false`, fallan.
- **Security considerations:** T-33 (un proveedor lento no bloquea las entregas: timeouts y worker aparte), T-34 (inyección en las plantillas: escapado) y T-35 (rate limit del endpoint de prueba). Ningún I/O externo dentro de transacciones de negocio.
- **Dependencies:** OW-032, OW-034, OW-035.
- **Definition of Done:** el flujo de eventos de `events.md` coincide con la implementación.

### OW-043 · Webhooks firmados con HMAC
`feature` `security` · P2 · Milestone: v0.4.0 — Incidentes y notificaciones · **Hecha**

- **Context:** separado de OW-036 para que la entrega por webhook y su firma tengan su propia revisión de seguridad. Desde OW-036, `DeliveryWorker` solo reclama las entregas de los tipos con un `ChannelSender`: las de webhook esperan `PENDING`, sin intentos, hasta que exista `WebhookSender`.
- **Objective:** `WebhookSender` a través de `egress`, con cuerpo generado por OpsWatch y firma verificable.
- **Tasks:**
  - [x] `WebhookSender`: `POST` JSON por un cliente de `EgressHttpClients` con `TargetKind.WEBHOOK` y un deadline de 5 s sobre el envío entero (`opswatch.notification.webhook.timeout`), como el del motor.
  - [x] **Sin redirects** (decisión de Ricardo del 2026-10-05): un `3xx` es un intento fallido, igual que cualquier respuesta fuera de `2xx`. El cuerpo firmado nunca sale hacia otra URL.
  - [x] Cuerpo del [catálogo](../api/endpoints-v1.md#canales-de-notificación-notification), con `id` = id de la entrega para que el receptor descarte los duplicados de la entrega at-least-once, y `type` `TEST` en las pruebas.
  - [x] `X-OpsWatch-Signature: t=<timestamp>,v1=<HMAC-SHA256>` y `X-OpsWatch-Webhook-Version: 1`.
  - [x] Guía breve para los receptores: cómo verificar la firma y rechazar marcas de tiempo antiguas ([webhooks.md](../api/webhooks.md)).
  - **Decisiones de la implementación:**
    - la clave del HMAC es el secreto **entero**, prefijo `whsec_` incluido, en UTF-8; el resultado va en hexadecimal en minúsculas. La guía lo dice, y un vector calculado con `openssl` lo fija en `WebhookSignerTest`;
    - `incident` lleva el incidente **tal como está al enviar** (`IncidentSummary` gana `status`): un aviso de apertura reintentado tras la resolución llega con `status: "RESOLVED"`. `occurredAt` es la apertura, la resolución o la petición de la prueba; `httpStatus`, `resolvedAt` y `resolution` solo aparecen si tienen valor, e `incident` es `null` en una prueba;
    - el `User-Agent` es `opswatch.notification.webhook.user-agent` (propiedad nueva), con la versión del pom como el del motor;
    - el cliente admite tantas conexiones como `opswatch.notification.delivery.batch-size`: el worker no envía más a la vez, así que ningún envío espera al pool;
    - `last_error` nunca lleva la URL, que puede contener un token: `receiver answered <código>`, `receiver answered 3xx; redirects are not followed`, `receiver timed out`, `target not allowed`, `receiver host not found`, `receiver unreachable`, `TLS handshake failed`;
    - el deadline es una copia de la del motor (`SendDeadline`): `notification` no puede depender de `monitoring`. La respuesta no se lee: se cancela la petición y se cierra, como en el motor;
    - **punto de prueba en `egress`:** `DefaultEgressHttpClients` acepta un `SSLContext` en un constructor de paquete, que solo usa `TestEgressHttpClients.trusting`. En producción usa el almacén de confianza de siempre. Los tests generan su certificado con el `keytool` del JDK (`TestCertificate`), así que no hay claves en el repositorio y se verifica el nombre del host;
    - el test es `WebhookSenderTest` y no `WebhookSenderIT`: WireMock corre dentro del proceso, como en `ApacheHttpMonitorClientTest`.
- **Acceptance Criteria:** un verificador independiente escrito en el test valida la firma con el secreto del canal; un `3xx`, también hacia `http://` o hacia una IP privada, cuenta como intento fallido y su destino no recibe nada; una URL que ya resuelve a una IP privada falla sin enviar el cuerpo; un receptor que tarda más de 5 s cuenta como intento fallido.
- **Testing:**
  - `WebhookSenderTest` contra WireMock por `https`, con un certificado del test: cuerpo y headers del catálogo, firma validada por `WebhookSignatureVerifier` (escrito a partir de la guía, no del firmante), `3xx` hacia el mismo host, hacia `http://`, hacia la metadata y hacia una IP privada sin que el destino reciba nada, respuestas fuera de `2xx`, URL que resuelve a una IP privada, URL `http://` escrita fuera de la API, receptor lento, receptor que gotea los headers (un servidor TLS propio: WireMock no gotea headers), cuerpo de la respuesta sin leer y certificado no confiable.
  - `WebhookSignerTest` con un vector de `openssl`, y `WebhookPropertiesTest`.
  - `WebhookDeliveryIT`: un canal creado con `ChannelService` y enviado por el worker con su configuración descifrada; el receptor verifica la firma con el secreto que mostró la creación. Un receptor que redirige se reintenta y acaba en `FAILED`.
  - El ejemplo de Node.js de la guía valida el mismo vector que el firmante de Java.
  - Comprobado que los tests detectan el fallo: sin el deadline, con los `3xx` como éxito y sin la marca de tiempo en la firma, fallan.
- **Security considerations:** T-30 (SSRF), T-31 (suplantación de OpsWatch ante el receptor). La marca de tiempo en la firma permite al receptor rechazar repeticiones.
- **Dependencies:** OW-024, OW-035, OW-036.
- **Definition of Done:** la guía de verificación está enlazada desde el catálogo de endpoints.

---

## v0.5.0 — Endurecimiento de seguridad

Orden: OW-039 → OW-037 → OW-047 → OW-038 → OW-046 → OW-049 → OW-040 → OW-041 → OW-048 → OW-050 → OW-042. La lista de contraseñas comunes (OW-039) va primero porque la validan el registro y el reset. La infraestructura de emails de cuenta de OW-037 la reutilizan el reset (OW-047), las invitaciones (OW-038) y la confirmación de destinatarios (OW-046). El audit log (OW-040) llega después, para registrar las acciones de esas tres desde el principio. La revisión completa (OW-042) cierra la fase sobre todo lo construido.

Refinada el 2026-10-12 contra lo que dejó construido la v0.4.0:
- el envío de emails vive en `notification.delivery` (`EmailSender`: Spring Mail, timeouts de SMTP y una clasificación de errores que nunca nombra destinatarios), y solo existe con `opswatch.notification.delivery.enabled`. Ni `identity` ni `organization` pueden depender de `notification`;
- `KeyedRateLimiter` y `RateLimit` están en `shared.ratelimit`, en memoria, y los usan `AuthRateLimiter` y la prueba de canales;
- el registro de eventos reenvía al arrancar lo que quedó pendiente, pero nada reintenta una publicación `FAILED` mientras la aplicación sigue viva: `IncompleteEventPublicationsMonitor` solo avisa;
- `users.email_verified_at` existe desde V1 y siempre es nulo; el registro responde `201` o `409` según el email exista o no, y el alta de miembros responde `404` a un email sin cuenta (T-06);
- los destinatarios de un canal de email reciben avisos sin haber aceptado nada (T-35, cerrado por OW-046);
- el dispatcher limita la concurrencia total con un semáforo, sin mirar el host de destino (T-26);
- CI tiene `build`, `secrets-scan` e `image`, sin CodeQL, sin ZAP y sin comparación de la especificación OpenAPI.

Decisiones de Ricardo en el refinamiento (2026-10-12):
- **los emails de cuenta salen por `shared.mail`**: el transporte SMTP de `EmailSender` pasa a `shared`, y cada módulo envía sus emails desde un listener con registro de eventos. El token se genera al enviar, así que nunca se guarda en claro;
- **un email sin verificar no inicia sesión**: con la contraseña correcta, `403 email-not-verified`. Las cuentas que ya existen se dan por verificadas en la migración, porque no hay producción;
- **la verificación de destinatarios que prometía T-35 es una issue nueva**, OW-046: un destinatario externo confirma su dirección antes de recibir avisos;
- **ZAP corre en CI** contra la aplicación levantada con Compose, con el API scan autenticado sobre la especificación OpenAPI: staging no existe hasta la Fase 6;
- **los emails llevan el token** y el endpoint al que enviarlo. Con `opswatch.web.base-url` configurada, también un enlace con el token en el fragmento (`#token=`), que no llega a los logs ni al `Referer`. Nunca un `GET` que gaste el token: los escáneres de correo abren los enlaces antes que la persona;
- **contraseñas comunes:** el top 1 000 000 de SecLists (licencia MIT), filtrado a lo que nuestras reglas admiten (de 12 caracteres a 72 bytes) y comparado sin distinguir mayúsculas. El mínimo **sigue en 12**: se valoró bajarlo a 8, y NIST SP 800-63B rev. 4 pide 15 cuando la contraseña es el único factor;
- **audit log** legible por `OWNER` y `ADMIN`, con 365 días de retención;
- **OW-037 se parte**: el reset de contraseña pasa a OW-047.

Huecos y contradicciones corregidos:
- **T-35 no tenía issue** aunque el threat model prometía la verificación de destinatarios en la Fase 5: OW-046.
- **ZAP "contra staging"** era imposible en la Fase 5: pasa a CI (OW-042).
- **La lista de las 10 000 contraseñas más frecuentes** casi no tiene ninguna de 12 caracteres o más: con nuestro mínimo no habría rechazado casi nada (OW-039).
- **Reintento de las publicaciones fallidas:** un email de cuenta que falla con el SMTP caído se quedaría `FAILED` hasta el siguiente arranque. OW-037 añade el reintento en `shared.events`.
- **`POST /api/v1/invitations/{token}/accept`** dejaba el token en la ruta y, con ella, en los logs de acceso: el token va en el cuerpo (OW-038).
- **El límite por host** se aplica al motor; los webhooks no se limitan por host, y el motivo queda escrito (OW-041).

### OW-039 · Rechazo de contraseñas comunes (lista local)
`security` · P3 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** [contraseñas](../security/security-architecture.md#contraseñas). `PasswordRules` (`identity.domain`) solo comprueba la longitud: de 12 caracteres (code points) a 72 bytes en UTF-8. La lista de las 10 000 contraseñas más frecuentes que preveía el diseño casi no tiene ninguna de 12 caracteres, así que con nuestro mínimo apenas rechazaría nada.
- **Objective:** rechazar al registrarse, al cambiar la contraseña y en el reset (OW-047) las contraseñas de una lista pública de filtraciones, sin llamadas a servicios externos.
- **Tasks:**
  - [x] `scripts/common-passwords.mjs`: descarga `Passwords/Common-Credentials/xato-net-10-million-passwords-1000000.txt` de SecLists **fijado por commit** (y por SHA-256), se queda con las que cumplen `PasswordRules` (de 12 code points a 72 bytes), las pasa a minúsculas, quita duplicados, ordena y escribe `src/main/resources/identity/common-passwords.txt`. El mismo commit da siempre el mismo fichero.
  - [x] La licencia MIT de SecLists y la procedencia (URL, commit y SHA-256) junto al recurso, en `common-passwords.NOTICE`.
  - [x] `CommonPasswords` en `identity`: carga la lista una vez al arrancar y responde `contains(password)` comparando en minúsculas. Un recurso ausente o vacío impide arrancar.
  - [x] Código de error `common-password` en el campo de la contraseña (`400 validation-error`), distinto de `password-policy`, en `POST /api/v1/auth/register` y `POST /api/v1/me/password` (y en el reset, con OW-047). El mensaje nunca repite la contraseña.
  - [x] Medir las entradas, el tamaño del recurso y la memoria que ocupa la lista cargada (`GC.class_histogram`): 46 146 contraseñas, 675 KB y unos 3 MB de heap. Lejos de 50 MB: se guardan como texto.
  - **Decisiones de la implementación:**
    - **otro fichero de SecLists:** `10-million-password-list-top-1000000.txt` se borró en mayo de 2025 por duplicado; su sustituto es `xato-net-10-million-passwords-1000000.txt`, la misma lista;
    - el recurso es **texto plano** y no `.txt.gz`: la salida de gzip depende de la plataforma y de la versión de zlib, y un texto se puede revisar en un diff. El jar ya comprime sus entradas;
    - `CommonPasswords` está en `identity.application` y lo usan los servicios, no Bean Validation: el error es un `InvalidFieldException`, como `incorrect-password`. Por eso `common-password` no aparece junto a los errores de formato;
    - se comprueba **antes que nada más**: en el registro, antes de mirar si el email existe, para que la respuesta sobre la contraseña no dependa de la cuenta; en el cambio, antes que la contraseña actual, porque no gasta un bcrypt ni dice nada de ella;
    - las entradas también se pasan a minúsculas al cargarlas, con `Locale.ROOT`: en turco, `I` daría una `ı` sin punto;
    - las contraseñas que ya existen no se revisan: la lista solo se aplica al fijar una.
- **Acceptance Criteria:** una contraseña del recurso da `400 common-password` en el registro y en el cambio de contraseña, también con otras mayúsculas; una contraseña aleatoria de 12 caracteres pasa; la aplicación no arranca sin el recurso.
- **Testing:**
  - `CommonPasswordsTest`: con una lista pequeña, mayúsculas, caracteres no ASCII, el locale turco por defecto, el mensaje sin la contraseña y la lista vacía; sobre el recurso real, que todas sus entradas cumplen `PasswordRules` (los límites de 12 caracteres y 72 bytes), están en minúsculas, sin duplicados y ordenadas; el arranque con el recurso y sin él (`ApplicationContextRunner` con `FilteredClassLoader`).
  - `ProfileServiceTest`: una contraseña nueva común se rechaza sin leer al usuario, también con una contraseña actual incorrecta.
  - `RegistrationApiIT` y `PasswordChangeApiIT` con una entrada real del recurso en otras mayúsculas: `400 common-password` sin repetirla, ninguna cuenta creada ni contraseña cambiada, el mismo error con un email ya registrado y una contraseña aleatoria de 12 caracteres que pasa. Los logs no la contienen.
- **Security considerations:** T-01: los ataques de diccionario y el credential stuffing prueban primero estas contraseñas. La lista va dentro del jar: ni la contraseña ni su hash salen del proceso. La contraseña rechazada no se registra.
- **Dependencies:** ninguna.
- **Definition of Done:** `security-architecture.md` dice qué lista se usa, cómo se regenera y cuánto ocupa; el catálogo de endpoints recoge `common-password`.

### OW-037 · Emails de cuenta, verificación de email y registro sin enumeración
`feature` `security` `architecture` · P1 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** T-06 ([threat model](../security/threat-model.md)). Hasta esta issue, el registro respondía `409` a un email registrado, y el login aceptaba cualquier cuenta `ACTIVE`, verificada o no. El envío de emails vivía en `notification.delivery`, y `identity` no puede depender de `notification` ([módulos](../architecture/modules.md#4-reglas-de-dependencia)). OW-047, OW-038 y OW-046 reutilizan lo que construye esta issue.
- **Objective:** un registro que responde igual exista o no el email, cuentas que no inician sesión hasta verificar su email, y la infraestructura para enviar emails de cuenta.
- **Tasks:**
  - **`shared.mail`** (decisión de Ricardo del 2026-10-12):
    - [x] el transporte sale de `EmailSender` a `shared.mail`: mensaje multipart, `From` (`opswatch.mail.from`, que sustituye a `opswatch.notification.email.from`), `Auto-Submitted`, envío y la clasificación de errores sin destinatarios. `EmailSender` lo usa sin cambiar de comportamiento: sus tests pasan sin tocar sus casos;
    - [x] las plantillas siguen siendo de cada módulo, con Thymeleaf como en OW-036;
    - [x] el transporte existe en toda instancia, no solo con el worker de entregas: el registro envía emails. `spring.mail.host` y `opswatch.mail.from` pasan a ser obligatorias siempre, y `DeploymentGuardrails` lo comprueba en `staging` y `production`.
  - **Reintento de las publicaciones fallidas** (`shared.events`):
    - [x] `EventPublicationRetryJob` reenvía con `FailedEventPublications` las publicaciones `FAILED` con menos de `opswatch.events.retry.max-attempts` intentos (`completion_attempts`), cuando su último intento es más antiguo que la espera que les toca (1 min, 5 min, 30 min y 2 h por defecto). Las que agotan los intentos se quedan para el operador, con el aviso de `IncompleteEventPublicationsMonitor`;
    - [x] nunca reenvía una publicación `PROCESSING`: puede tenerla en vuelo otra instancia;
    - [x] vale para todos los listeners asíncronos: comprobar que los de `monitoring` y `notification` soportan un reenvío (borran monitor a monitor y crean entregas con `ON CONFLICT`).
  - **Tokens de un solo uso** (`identity`):
    - [x] migración `identity_create_account_tokens`: `id`, `user_id`, `purpose` (`VERIFY_EMAIL`, `RESET_PASSWORD`), `token_hash` (SHA-256, único), `created_at`, `expires_at` y `used_at`;
    - [x] 32 bytes de `SecureRandom` en Base64URL, con un prefijo por propósito (`ovt_` y `ort_`) para que un escáner de secretos los reconozca. Solo se guarda el hash. Un token nuevo invalida los anteriores sin usar del mismo propósito, y uno usado, caducado o invalidado da el mismo `400 invalid-token`;
    - [x] el de verificación caduca a las 24 h (`opswatch.identity.tokens.verify-email-ttl`). La purga diaria borra los usados o caducados hace más de 7 días.
  - **Registro sin enumeración:**
    - [x] `POST /api/v1/auth/register` responde **siempre** `202`, sin cuerpo y sin `Location`, exista o no el email. **Cambio incompatible** con la v0.4.0, que daba `201` con la cuenta o `409`: va en la nota de la release;
    - [x] con un email nuevo, crea la cuenta sin verificar y publica `VerificationEmailRequested` en la misma transacción;
    - [x] con un email registrado, no toca la cuenta y publica `RegistrationAttemptedForExistingAccount`. La cuenta recibe un aviso: alguien intentó registrarse con su email, y si fue ella puede iniciar sesión o restablecer la contraseña. Como mucho, un aviso por cuenta y hora;
    - [x] los dos caminos tardan lo mismo: el del email registrado también calcula el bcrypt de la contraseña recibida, y ningún email sale antes del commit;
    - [x] dos registros simultáneos con el mismo email acaban como el del email registrado: `202`.
  - **Verificación:**
    - [x] listener `@ApplicationModuleListener` de `VerificationEmailRequested` en `identity`: guarda el token nuevo en una transacción corta y envía el email fuera de ella. Si el envío falla, lanza: la publicación queda `FAILED` y el reintento manda otro email con otro token;
    - [x] el email trae el token y explica cómo usarlo (`POST /api/v1/auth/verify-email`). Con `opswatch.web.base-url`, añade el enlace `<base-url>/verify-email#token=<token>` (decisión de Ricardo del 2026-10-12);
    - [x] `POST /api/v1/auth/verify-email` con `{ "token": "…" }` → `204` y `email_verified_at`; un token inválido da `400 invalid-token`. Público, con límite por IP;
    - [x] `POST /api/v1/auth/verify-email/resend` con `{ "email": "…" }` → siempre `202`. Solo envía si la cuenta existe y no está verificada. Límite por IP y por email;
    - [x] login: con la contraseña correcta y el email sin verificar, `403 email-not-verified`, sin tokens (decisión de Ricardo del 2026-10-12). Con la contraseña incorrecta, el `401` de siempre: solo quien conoce la contraseña sabe que la cuenta existe;
    - [x] la migración pone `email_verified_at = created_at` en las cuentas que ya existen.
  - [x] Límites nuevos en `RateLimitProperties` y en la tabla de [rate limiting](../security/security-architecture.md#8-rate-limiting) (valores de partida: verificación 10/min por IP; reenvío 5/h por IP y 3/h por email).
  - [x] Eventos de seguridad del registro, la verificación y el reenvío, con `EmailHash` en lugar del email.
  - [x] Filas nuevas en `EndpointAuthorizationMatrixIT`.
  - **Decisiones de la implementación:**
    - **`FailedEventPublications.resubmit(ResubmissionOptions)` y no `IncompleteEventPublications`.** Es la API de Spring Modulith 2.x para reenviar solo las `FAILED`, con un filtro por publicación.
      - Su reclamo (`JdbcEventPublicationRepositoryV2.markResubmitted`) usa `WHERE status != 'RESUBMITTED'`, no `= 'FAILED'`. Una instancia con una lectura vieja podría reclamar otra vez una publicación en vuelo.
      - Por eso el job toma un advisory lock **de transacción** (`LockSpace.EVENT_PUBLICATION_RETRY`, 4). Va en una transacción propia, sobre una conexión que no gestiona Spring: los reclamos se confirman por su lado y el lock se suelta al cerrarla, sin un `unlock` que pueda fallar y dejarlo tomado. Así quedó tras la revisión; la primera versión usaba uno de sesión.
      - El reenvío al arrancar (`republish-outstanding-events-on-restart`, de OW-034) no pasa por el job: no respeta las esperas, ni `max-attempts`, ni el lock. Es at-least-once y los listeners lo soportan.
      - `opswatch.events.retry.batch-size` (500) existe porque Modulith lee las `FAILED` más antiguas con límite antes de filtrar.
    - **Un aviso por cuenta y hora, en la transacción del registro:** tabla `registration_notices` y `INSERT … ON CONFLICT … DO UPDATE … WHERE notified_at <= now - 1h`. Solo se publica el evento si la fila cambia.
      - No es una columna de `users`: `User` tiene `@Version` y Hibernate escribe todas sus columnas, así que un cambio de nombre en paralelo pisaría la marca.
    - **Invalidar un token es caducarlo** (`expires_at = now`): da el mismo `invalid-token` y lo borra la purga.
      - `consume` es un único `UPDATE … RETURNING`.
      - `issue` serializa por la fila del usuario (`FOR NO KEY UPDATE`).
    - **Los eventos solo llevan el `userId`.** El listener lee el email y genera el token al enviar, en su propia transacción corta, y envía con `@Transactional(propagation = NOT_SUPPORTED)`: el SMTP no retiene una conexión.
    - **`opswatch.web.base-url` vive en `shared.web`**, porque la usarán también OW-047 y OW-038.
    - **`opswatch.events.retry.enabled`:** `false` en el perfil `test` y en todo contexto de test sin ese perfil, como el motor y el worker.
    - **Emails en inglés,** como los de notificaciones. El aviso a la cuenta existente no mencionaba el reset en OW-037; OW-047 lo añadió.
    - **El registro es un cambio incompatible con la v0.4.0** (`201`/`409` → `202`), igual que el paso de `opswatch.notification.email.from` a `opswatch.mail.from`: van en la nota de la release v0.5.0.
    - **Sin convivencia con la v0.4.0 al desplegar:** V11 marca como verificadas las cuentas que existen al migrar. Una instancia v0.4.0 que siguiera registrando después dejaría cuentas sin verificar y sin email de verificación. Va en la nota de la release.
    - **Una cuenta sin verificar que se vuelve a registrar** recibe el aviso de cuenta existente, no otro email de verificación. Si se lo mandara, alguien que creó la cuenta con un email ajeno y su propia contraseña conseguiría que la dueña del buzón la verificara (*pre-hijacking*). La salida segura es el reset de OW-047, que verifica el email y fija una contraseña nueva: OW-047 añade al aviso cómo restablecer la contraseña.
- **Acceptance Criteria:**
  - el registro con un email nuevo y con uno registrado da la misma respuesta (estado, headers y cuerpo), y los dos calculan un bcrypt;
  - el email nuevo recibe un token con el que verifica la cuenta, y después inicia sesión. Antes de verificar, el login correcto da `403 email-not-verified` y el incorrecto `401`;
  - un token usado, caducado o sustituido por otro da `400 invalid-token`;
  - con el SMTP caído, el email llega cuando vuelve, por el reintento de la publicación;
  - el token en claro no aparece en ninguna tabla (`account_tokens`, `event_publication`, `event_publication_archive`).
- **Testing:**
  - IT del registro, la verificación, el reenvío y el login contra GreenMail, leyendo el token del email.
  - Unitarios del token (formato, prefijo, hash) y de las esperas del reintento.
  - `EventPublicationRetryJobIT`: una publicación `FAILED` reciente no se reenvía, una vencida sí, una `PROCESSING` nunca, y una sin intentos restantes se queda.
  - Un test busca el token recibido en todas las columnas de texto de esas tablas.
  - Comprobar que los tests detectan el fallo: sin el bcrypt del camino del email registrado (con un spy del `PasswordEncoder`) y con el token guardado en claro.
  - Los tests de `EmailSender` pasan sin cambios.
- **Security considerations:** cierra la parte de registro de T-06. El aviso a la cuenta existente le dice a su dueño que alguien usó su email, sin revelárselo a quien se registra. Tokens de 256 bits y de un solo uso, guardados como SHA-256: no hace falta bcrypt porque no se pueden adivinar. El token nunca viaja en una URL que llegue al servidor. Un reintento genera un token nuevo, así que el del email anterior deja de servir.
- **Dependencies:** OW-039 (el registro valida con la lista).
- **Definition of Done:** catálogo de endpoints (el registro como cambio incompatible), catálogo de propiedades, `modules.md` (`shared.mail`), `events.md` (reintento de publicaciones), threat model (T-06) y ADR-004 (login con el email verificado).

### OW-047 · Reset de contraseña
`feature` `security` · P2 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** sale de OW-037 al partirla (decisión de Ricardo del 2026-10-12). Reutiliza `shared.mail`, los tokens de un solo uso y el reintento de publicaciones. `POST /api/v1/me/password` (OW-045) ya revoca todas las sesiones y comprueba el hash dentro de la transacción.
- **Objective:** quien olvidó su contraseña la cambia demostrando que controla su email, sin que el endpoint revele si la cuenta existe.
- **Tasks:**
  - [x] `POST /api/v1/auth/password-reset` con `{ "email": "…" }` → siempre `202`. Con una cuenta `ACTIVE`, publica `PasswordResetRequested`; sin cuenta o con una deshabilitada, no hace nada. Ningún email sale antes del commit.
  - [x] Listener en `identity`: token `RESET_PASSWORD` que caduca a los 30 min (`opswatch.identity.tokens.reset-password-ttl`), email con el token y, con `opswatch.web.base-url`, el enlace `<base-url>/reset-password#token=<token>`.
  - [x] `POST /api/v1/auth/password-reset/confirm` con `{ "token": "…", "newPassword": "…" }` → `204`:
    - valida la contraseña (longitud y OW-039) antes de gastar el token;
    - calcula el bcrypt fuera de la transacción y, dentro, comprueba el token con su fila bloqueada;
    - marca el token como usado, invalida los demás de reset, cambia el hash y **revoca todas las sesiones**, como OW-045;
    - si el email no estaba verificado, lo verifica: el reset demuestra que controla el buzón.
  - [x] La cuenta recibe un aviso de que su contraseña cambió, sin token, tanto con el reset como con `POST /api/v1/me/password`.
  - [x] El aviso de registro con un email existente (`registration-attempt`, OW-037) explica cómo restablecer la contraseña: es la salida de una cuenta sin verificar sin abrir el *pre-hijacking* (ver las decisiones de OW-037).
  - [x] Límites (valores de partida): la petición, 5/h por IP y 3/h por email; la confirmación, 10/min por IP.
  - [x] Eventos de seguridad de la petición y del cambio, con `EmailHash`.
  - [x] Filas nuevas en `EndpointAuthorizationMatrixIT`.
  - **Decisiones de la implementación:**
    - **Orden de bloqueos de `AccountTokens.consume`: `users` antes que `account_tokens`.**
      - Antes gastaba el token con un `UPDATE … RETURNING` (bloqueaba la fila del token) y después la transacción de quien llamaba escribía la fila de `users`. `issue` hace lo contrario: bloquea `users` (`FOR NO KEY UPDATE`) y luego actualiza los tokens sin usar del mismo propósito. Una verificación o un reset que coincidieran con un reenvío o una petición nueva de la misma cuenta podían quedar en deadlock.
      - Ahora `consume` lee sin bloqueo de quién es el token (`SELECT user_id`), bloquea `users` y entonces ejecuta el `UPDATE … RETURNING` de siempre, que vuelve a comprobar `used_at`, `expires_at` y el hash bajo el bloqueo. Vale también para la verificación de OW-037, sin tocar `EmailVerificationService`. `AccountTokensIT` lo prueba con un `consume` dentro de una transacción que escribe la cuenta contra un `issue` simultáneo, 20 veces.
      - `AccountTokens.invalidateUnused(userId, purpose)` es público y exige una transacción abierta (`MANDATORY`): quien lo llama ya bloqueó la cuenta con `consume` o `issue`.
    - **Una cuenta deshabilitada da `invalid-token` y no gasta el token.** `confirm` gasta el token dentro de la transacción y, si la cuenta no existe o no está `ACTIVE`, lanza `InvalidTokenException`: el rollback lo deja sin usar. La respuesta es la misma que la de cualquier token inválido.
    - **`RevocationReason.PASSWORD_CHANGED` también para el reset**, sin migración ni motivo nuevo: el evento de seguridad `auth.password.reset` distingue el reset del cambio con la sesión abierta.
    - **El reset sirve a una cuenta sin verificar.** `request` publica el evento para toda cuenta `ACTIVE`, verificada o no, y `confirm` verifica el email (idempotente). Es la salida segura de una cuenta registrada con un email ajeno (*pre-hijacking*, decisiones de OW-037).
    - **La contraseña se valida antes de gastar el token y el bcrypt va fuera de la transacción**, como en `ProfileService.changePassword`. Un token mal formado se rechaza antes del bcrypt.
    - **Un reset que sale bien invalida los demás tokens `RESET_PASSWORD` sin usar** de la cuenta, además de revocar todas sus sesiones.
    - **Los avisos enlazan a `<base-url>/reset-password` sin token ni fragmento** (el aviso de contraseña cambiada y el de registro con un email existente). Sin `opswatch.web.base-url` explican `POST /api/v1/auth/password-reset`. Solo el email del reset lleva el token, en el fragmento (`#token=`).
    - **El aviso de contraseña cambiada sale por los dos caminos:** `PasswordChanged` lo publican el reset y `POST /api/v1/me/password`, dentro de su transacción, y lo envía `AccountEmailListener` después del commit. No lleva token. Los listeners nuevos son sobrecargas `on(...)` por tipo de evento: los existentes no se renombran.
    - **Eventos de seguridad:** `auth.password.reset_requested` (con `event.outcome` `requested` o `no-active-account`), `auth.password.reset` y `auth.password.reset_failed`. Nunca llevan el token ni la contraseña.
- **Acceptance Criteria:** la petición responde igual con un email registrado y con uno que no existe; el token del email cambia la contraseña una sola vez y cierra todas las sesiones (el refresh token anterior da `401`); un token caducado, usado o sustituido da `400 invalid-token`; una contraseña común da `400 common-password` y no gasta el token.
- **Testing:** IT contra GreenMail; dos confirmaciones simultáneas con el mismo token (una gana y la otra da `400`); el aviso de contraseña cambiada en los dos caminos; la respuesta uniforme de la petición.
- **Security considerations:** T-06 en el reset. Contra la toma de cuenta con un token filtrado: 30 min de vida, un solo uso, invalidación al pedir otro y revocación de todas las sesiones. El token nunca va en una URL que llegue al servidor.
- **Dependencies:** OW-037, OW-039.
- **Definition of Done:** catálogo de endpoints y threat model.

### OW-038 · Invitaciones a organizaciones (sustituyen al alta directa por email)
`feature` `security` · P2 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** T-06 al añadir miembros: `POST /api/v1/organizations/{orgId}/members` respondía `404` a un email sin cuenta, y añadía a alguien sin su consentimiento. El diseño preveía aceptar con el token en la ruta (`POST /api/v1/invitations/{token}/accept`), que lo dejaría en los logs de acceso.
- **Objective:** sumar miembros solo con invitaciones que la persona invitada acepta, sin revelar si un email tiene cuenta.
- **Tasks:**
  - [x] Migración `V12__organization_create_invitations`: `id`, `organization_id`, `email` (normalizado), `role`, `token_hash` (único, nulo hasta el primer envío), `invited_by`, `created_at`, `expires_at`, `accepted_at`, `accepted_by`, `revoked_at` y `revoked_by`. Un índice único parcial impide dos invitaciones pendientes al mismo email en una organización.
  - [x] `POST /api/v1/organizations/{orgId}/invitations` con `{ "email": "…", "role": "MEMBER" }` → `201` con la invitación, sin token:
    - con los permisos del alta de hoy: `MEMBER_MANAGE_BASIC` o `_PRIVILEGED` según el rol;
    - la misma respuesta tenga o no cuenta el email;
    - `409` si ya es miembro (quien invita ya ve la lista de miembros) o si ya tiene una invitación pendiente;
    - la cuota de 50 cuenta los miembros más las invitaciones pendientes, con la organización bloqueada como en OW-017.
  - [x] `GET …/invitations` (pendientes, paginado), `DELETE /api/v1/invitations/{invitationId}` (revocar) y `POST /api/v1/invitations/{invitationId}/resend` (token nuevo), con los mismos permisos.
  - [x] Email por `shared.mail` desde un listener de `organization` (`InvitationEmailRequested`): el token se genera al enviar (`oit_`), caduca a los 7 días (`opswatch.organization.invitations.ttl`), y el nombre de la organización y el de quien invita van escapados.
  - [x] `POST /api/v1/invitations/accept` con `{ "token": "…" }` → `200` con la membresía:
    - autenticado, con el email verificado e **igual** al de la invitación (los dos normalizados);
    - si el email no coincide, el mismo `400 invalid-token` que un token desconocido: no confirma a quién se invitó;
    - bloquea la organización, vuelve a comprobar la cuota y crea la membresía. Una organización borrada da `400 invalid-token`.
  - [x] Se retira `POST /api/v1/organizations/{orgId}/members`. **Cambio incompatible**, con nota en la release. Los tests que lo usaban para preparar datos insertan las membresías por SQL.
  - [x] Una cuenta que se registra con un email invitado no entra sola: acepta la invitación después de verificar.
  - [x] Límite de invitaciones por organización (valor de partida: 20 por hora), para que no sirvan para enviar emails a terceros. Ampliado con uno por usuario (ver las decisiones).
  - [x] La purga diaria borra las invitaciones caducadas, aceptadas o revocadas hace más de 30 días.
  - [x] Filas nuevas en `EndpointAuthorizationMatrixIT` y en el [modelo de autorización](../security/authorization-model.md).
  - **Decisiones de la implementación:**
    - **Los tokens de un solo uso salen a `shared.token.OpaqueTokens`** (generación con prefijo y 32 bytes de `SecureRandom` en Base64URL, SHA-256 y comprobación de forma), porque `organization` no puede usar `identity.application`. `identity` lo usa sin cambiar de comportamiento. `EmailHash` pasó a `shared.security` por lo mismo.
    - **El token vive en la fila de la invitación**, no en una tabla aparte. Crear o reenviar fija `expires_at = ahora + ttl`, y reenviar pone además `token_hash = NULL`: el token del email anterior deja de servir en ese momento. El listener genera el token al enviar y solo escribe su hash si la invitación sigue pendiente y sin caducar.
    - **Una invitación caducada sigue pendiente** hasta que alguien la reenvía (token nuevo y 7 días más) o la revoca. El índice único parcial impide invitar otra vez (`409`, que remite a reenviar). La cuota cuenta solo las pendientes **sin caducar**.
    - **`UserDirectory.verifiedEmailOf(UUID)`** (nuevo): el email normalizado de una cuenta `ACTIVE` con el email verificado, y vacío si no. `UserSummary` no cambia.
    - **Aceptar con otro email, sin verificar, o con un token caducado, revocado, aceptado, sustituido, mal formado o de una organización borrada da `400 invalid-token`**, sin gastar nada. El motivo real (`event.reason` de `org.invitation.accept_failed`) queda solo en el log de seguridad. Un miembro que ya lo es recibe `409` sin gastar la invitación. Aceptar no tiene límite propio: el token tiene 256 bits.
    - **`GET /api/v1/invitations/{invitationId}`**, que el backlog no tenía: las [guías de la API](../api/api-guidelines.md) exigen `Location` en un `201`, y es el recurso al que apunta.
    - **Límite también por quien invita:** 20/h por organización y 20/h por usuario, compartidos entre crear y reenviar (`opswatch.organization.invitations.rate-limit-per-organization` y `…-per-user`). Con 5 organizaciones por usuario, solo el de la organización dejaba 100 emails por hora a una cuenta (T-35). Un evento de seguridad más, `org.invitation.rate_limited`.
    - **Orden de bloqueos: la organización antes que la invitación**, en crear, reenviar, revocar y aceptar. El listener solo toca la fila de la invitación con un `UPDATE`, sin esperar a la organización, así que no forma ciclo. La autorización se repite bajo el bloqueo.
    - **Los permisos son los del alta de antes:** invitar, reenviar, revocar o leer con un rol pide `MembershipPolicy.toManage(rol)`; listar, `MEMBER_MANAGE_BASIC`. Quien no es miembro recibe `404` sobre la invitación, nunca sobre la organización. Se autoriza antes de gastar los límites.
    - **`Invitation` es un `record` leído por JDBC**, sin JPA, para no mezclar la caché de Hibernate con `UPDATE` condicionados. La lista ordena por `createdAt` (por omisión), `expiresAt` o `email`, con `id` de desempate, y no lleva `ETag`: la tabla no tiene `version`.
    - **La validación del email está duplicada** en `CreateInvitationRequest` e `Invitation.normalizeEmail`, porque `identity.domain` es interno. Si cambia la de `identity`, cambia la copia ([CLAUDE.md](../../CLAUDE.md)).
    - **La purga** (`InvitationPurgeJob`) usa lotes fijos de 1000 y el cron de `opswatch.retention.cron`, sin advisory lock: borrar es idempotente.
    - **Una invitación no sobrevive al permiso de quien la hizo** (revisión del PR): al quitar a un miembro, al salir él o al cambiarle el rol, `MembershipService` revoca en la misma transacción sus invitaciones abiertas, caducadas o no, cuyo rol su rol nuevo no puede dar (`MembershipPolicy.toManage`; todas si sale), con `org.invitation.revoked` y `event.reason=inviter-lost-permission`. Sin esto, un `OWNER` expulsado dejaba invitado a un cómplice que entraba como `OWNER` dentro de los 7 días (T-11). Se revoca al cambiar y no se comprueba al aceptar: la organización ya está bloqueada y la lista deja de mostrarla.
    - **Reenviar una caducada comprueba la cuota** (`422`), porque una caducada no cuenta y renovarla ocupa un sitio.
    - **La purga no borra una invitación que se acaba de renovar:** el `DELETE` repite las condiciones y la subconsulta bloquea con `FOR UPDATE SKIP LOCKED`.
    - **Retirar `POST …/members` es un cambio incompatible con la v0.4.0**: la ruta pasa a dar `405` a un `POST`. Va en la nota de la release v0.5.0.
- **Acceptance Criteria:** invitar a un email con cuenta y a uno sin cuenta da la misma respuesta; la persona invitada acepta con su cuenta verificada y entra con el rol de la invitación; una invitación caducada, revocada o ya aceptada no sirve; otra cuenta no puede aceptarla aunque tenga el token; un `MEMBER` no puede invitar a un `ADMIN`; la cuota cuenta las invitaciones pendientes.
- **Testing:** IT de cada endpoint contra GreenMail; dos aceptaciones simultáneas, y una aceptación a la vez que una revocación; la cuota con invitaciones pendientes, al crear y al aceptar; IDOR: alguien de otra organización recibe `404` al leer, reenviar y revocar; el token no está en ninguna columna ni en `event_publication`. Los tests detectan las tres mutaciones del plan: aceptar sin comparar el email, la cuota sin contar las invitaciones y el token guardado en claro.
- **Security considerations:** cierra la parte de miembros de T-06. El token solo se guarda como hash y nunca va en la URL. Como el email tiene que coincidir, un token reenviado o filtrado no sirve a otra cuenta. T-35: los límites por organización y por usuario y el contenido fijo impiden usar las invitaciones como spam.
- **Dependencies:** OW-037.
- **Definition of Done:** catálogo de endpoints (alta retirada e invitaciones), modelo de dominio (`Invitation`), modelo de autorización y threat model (T-06 y T-35). Hecho, más `modules.md`, `events.md`, `migrations.md`, `data-retention.md`, `environments.md` y `observability.md`.

### OW-046 · Confirmación de los destinatarios de los canales de email
`feature` `security` · P2 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** T-35. Hasta esta issue, un canal de email enviaba avisos a cualquier dirección que escribiera quien tiene `CHANNEL_WRITE`, sin que el destinatario lo hubiera aceptado. El threat model prometía la verificación para la Fase 5 sin una issue que la incluyera: esta nace en el refinamiento (decisión de Ricardo del 2026-10-12). Los destinatarios se guardan cifrados dentro de la configuración del canal (OW-035), y la API los muestra enmascarados.
- **Objective:** un destinatario solo recibe avisos de una organización después de confirmar su dirección, salvo que sea un miembro de ella con el email verificado.
- **Tasks:**
  - [x] Migración `V13__notification_create_recipient_confirmations`, una fila por organización y dirección:
    - la dirección cifrada con `SecretCipher`, con un dato asociado propio;
    - una huella con clave (HMAC-SHA256) para buscarla sin descifrar. Un SHA-256 sin clave se invertiría con un diccionario de emails;
    - `status` (`PENDING`, `CONFIRMED`), `token_hash`, `requested_at`, `confirmed_at` y `expires_at`.
  - [x] Al crear un canal o cambiar sus destinatarios, cada dirección nueva sin confirmar recibe **un** email de confirmación por `shared.mail`, desde un listener de `notification`:
    - el token (`oct_`) caduca a los 7 días;
    - el email dice qué organización y qué canal piden enviarle avisos y que puede ignorarlo, sin enlaces de seguimiento;
    - como mucho, uno por dirección y organización cada 24 h: la confirmación no puede servir para enviar spam.
  - [x] Los miembros de la organización con el email verificado reciben avisos sin email de confirmación. Lo pregunta una API nueva de `organization` sobre `UserDirectory`, para que `notification` no dependa de `identity`.
  - [x] `POST /api/v1/notification-recipients/confirm` con `{ "token": "…" }` → `204`. **Público**, porque el destinatario puede no tener cuenta, y con límite por IP.
  - [x] El worker de entregas filtra los destinatarios y `EmailSender` envía solo a los entregables. Si no hay ninguno, la entrega acaba `FAILED` con `no confirmed recipients`, sin reintentos. Con la prueba del canal pasa lo mismo.
  - [x] La API muestra cada destinatario enmascarado y con su estado (`confirmed`). `POST /api/v1/notification-channels/{channelId}/recipients/resend` (`CHANNEL_WRITE`) reenvía las confirmaciones pendientes, con el mismo límite.
  - [x] Los destinatarios de los canales que ya existen se confirman al reenviar o al cambiar los destinatarios, no solos (ver las decisiones).
  - **Decisiones de la implementación:**
    - **Desvío del backlog: los canales que ya existen no reciben la confirmación solos.** La migración no puede descifrar las direcciones ni calcular su huella, y no hay producción que migrar. Sus direcciones salen con `confirmed: false` y no reciben avisos hasta un `resend` o un `PATCH` que cambie la lista de destinatarios (uno con la misma lista no la toca), que crean las filas y piden la confirmación. Mientras tanto el canal no tiene referencias en `channel_recipients`, así que la purga puede borrar una confirmación de la organización que solo él usa, y su `resend` la vuelve a pedir.
    - **Una confirmación por organización y dirección**, en `recipient_confirmations`, compartida por todos los canales de la organización. El índice único `(organization_id, address_fingerprint)` lo garantiza. La misma dirección en otra organización necesita la suya.
    - **Una clave propia para la huella:** `opswatch.security.fingerprint.key`, 32 bytes en Base64. Ninguna clave existente servía: `EmailHash` es un SHA-256 sin clave y las claves AES cifran, y usar una clave de cifrado como clave de HMAC mezcla propósitos y rotarla cambiaría las huellas. `shared.crypto.Fingerprints.of(purpose, value)` calcula HMAC-SHA256 sobre `purpose + ":" + value`. **No rota en V1**: recalcularlas exigiría descifrar cada dirección, que es posible porque se guardan cifradas. Se comprueba al construir `Fingerprints` y no al enlazar las propiedades, para que el mensaje de error nunca lleve la clave.
    - **Una tabla de referencias, `channel_recipients`** (canal → confirmación). Responde si algún canal usa todavía una dirección sin descifrar la configuración de todos. Borrar un canal borra sus referencias en cascada.
    - **Los miembros se calculan en cada momento, no se guardan.** Una dirección es entregable si su confirmación está `CONFIRMED` o si ahora es de un miembro con la cuenta activa y el email verificado (`OrganizationDirectory.verifiedMemberEmails`, nuevo, que se apoya en `UserDirectory.verifiedEmailsOf`: una sola consulta). Un `CONFIRMED` guardado al detectar al miembro seguiría valiendo después de que saliera: ahora deja de recibir avisos hasta que confirme su dirección.
    - **`confirmed` en la respuesta significa «entregable ahora»**: confirmada o de un miembro verificado. No es el `status` de la fila.
    - **Pedir y enviar, separados**, como reenviar y enviar en las invitaciones. Pedir (en la transacción que crea o cambia el canal, o reenvía) fija `requested_at` y `requested_by`, pone `token_hash = NULL` (el token anterior deja de servir) y publica `RecipientConfirmationRequested(confirmationId, channelId, requestedAt)`. El listener envía con un token nuevo solo si la confirmación sigue `PENDING` con ese mismo `requested_at` y el canal la sigue listando: un reintento de la misma petición vuelve a enviar, y uno de una petición anterior no envía nada. Si la dirección sale del canal antes de que el listener corra y vuelve dentro de las 24 h, se queda sin email hasta que pasen y alguien llame a `resend`. `NOT_SUPPORTED`, para que el SMTP no retenga una conexión.
    - **Límites:** una petición por dirección y organización cada 24 h (`request-interval`), con un `UPDATE` condicionado sobre `requested_at`, y un presupuesto de **20 por hora por organización y 20 por hora por usuario**, compartido por crear, cambiar y reenviar. El backlog solo limitaba por dirección, y eso no impedía escribir 1000 direcciones distintas con 100 `PATCH` (T-35, la misma razón que en las invitaciones). `RecipientProperties` exige que `request-interval` no sea menor que el periodo de los dos presupuestos, para que contar las peticiones del periodo las cuente exactas.
    - **El presupuesto se cuenta en la base**, sobre `requested_at` y `requested_by`, con el advisory lock `CHANNELS_OF_ORGANIZATION` tomado. No se usa `KeyedRateLimiter`: el gasto se decide dentro de la transacción, dirección por dirección, y si se deshace no debe quedar gastado; además, contado en la base sobrevive a un reinicio. Si un cambio del canal se queda sin presupuesto, el canal se guarda igual y las direcciones que no caben quedan pendientes, para reenviarlas después.
    - **El presupuesto por usuario puede pasarse por poco** con peticiones simultáneas del mismo usuario en organizaciones distintas, porque se cuenta con el bloqueo de la organización. El de la organización es exacto. Se acepta ([threat model](../security/threat-model.md#7-riesgos-aceptados-de-forma-explícita)).
    - **`resend` con cupo parcial pide las que caben y responde `202`**, y solo da `429` si había alguna que pedir y no cabe ninguna. `Retry-After` es el mayor de los dos ámbitos sin cupo, hasta que su petición más antigua salga de la ventana, con un mínimo de 1 s. Autoriza antes de gastar el presupuesto, y toma `CHANNELS_OF_ORGANIZATION` antes de leer el canal: si no, un `PATCH` que confirma entre medias le dejaría referencias viejas.
    - **`sync` toma él mismo `CHANNELS_OF_ORGANIZATION`**: es reentrante en la sesión, y `create` ya lo tenía. `update` lo toma solo si cambian los destinatarios. **Orden de bloqueos:** el advisory lock, después las filas de `recipient_confirmations` y al final la fila del canal, que `update` escribe en el `flush` (`@Version`, sin `FOR UPDATE`). Borrar un canal (o su proyecto) no toma el advisory lock: si el borrado confirma mientras `update` o `resend` escriben las referencias del mismo canal, la FK de `channel_recipients` hace fallar el cambio con un `500` y se deshace entero, en vez del `409` de un conflicto de versión. Es una carrera rara y no deja nada a medias. Confirmar y el listener tocan cada uno una sola fila con un `UPDATE`.
    - **`findOrCreate` es un solo `INSERT … ON CONFLICT DO UPDATE … RETURNING`**, para que una purga que borra la fila en ese momento la inserte otra vez en lugar de fallar en la referencia que sigue. Cifra la dirección con un id candidato en cada llamada, aunque la fila ya exista.
    - **El reloj de `RecipientConfirmations` se trunca a microsegundos**, porque el listener compara `requested_at` por igualdad con lo que leyó la base, que guarda microsegundos.
    - **El listener consulta `OrganizationDirectory.nameOf` después del `UPDATE` del hash**, no antes: la fila dice la organización. Si está borrada deja un hash que nadie conoce y no envía.
    - **Confirmar da siempre el mismo `400 invalid-token`** (mal formado, desconocido, caducado, ya usado o sustituido). El motivo real (`malformed`, `unknown` o `expired`) queda en el log de seguridad. El token viaja en el cuerpo, no en la ruta. El `permitAll` es solo para `POST` sobre esa ruta, con un límite de 10 por minuto por IP; la clave por IP (IPv4 tal cual, IPv6 por `/64`) sale de `AuthRateLimiter` a `shared.ratelimit.ClientAddressKey`, que usan `identity` y `notification`.
    - **El email nombra la organización y el canal**, que son texto del cliente, siempre con `th:text`. El asunto es fijo y no lleva enlaces de seguimiento. Explica cómo confirmar por la API y, con `opswatch.web.base-url`, enlaza a `<base-url>/notification-recipients/confirm#token=…`.
    - **El worker filtra justo antes de enviar, fuera de transacción:** solo envía a los entregables, en el orden del canal, y omite el resto sin error. Sin ninguno, `FAILED` con `no confirmed recipients` en el primer intento, sin reintentos, como `channel disabled`. Si falla la lectura de las confirmaciones, cuenta como `internal error` del intento, con reintento, y no envía nada. `EmailSender` envía a los que recibe. La prueba del canal pasa por el mismo worker.
    - **La purga** (`RecipientConfirmationPurgeJob`, con `opswatch.retention.cron`) borra las confirmaciones que ningún canal usa cuando su última petición (o su creación, si nunca se pidió) tiene más de `request-interval`: si se borraran en el acto, quitar y volver a añadir una dirección saltaría el límite de 24 h. Son dos sentencias en una transacción por lote (`SELECT … FOR UPDATE SKIP LOCKED` y un `DELETE` que repite las condiciones): con una sola, en `READ COMMITTED` el `NOT EXISTS` no ve una referencia confirmada después de su snapshot, y el cascade la borraría. **También se purga una `CONFIRMED` sin canal**: volver a añadir esa dirección pasado ese tiempo pide confirmar otra vez. `OrganizationDeleted` borra las de la organización (`ChannelCleanupListener`).
    - **La baja de un destinatario confirmado no entra:** es [OW-049](#ow-049--baja-de-un-destinatario-de-los-avisos-por-email), justo después. `status` admitirá un valor más (`OPTED_OUT`): OW-049 reemplaza el `CHECK` `ck_recipient_confirmations_status` en una migración nueva, sin rehacer nada más.
    - **Dos cambios incompatibles con la v0.4.0, para la nota de la release v0.5.0:** en la respuesta, `email.recipients` pasa de una lista de cadenas con la dirección enmascarada a una lista de objetos `{ "address": "o***@example.com", "confirmed": true }` (la petición no cambia); y `opswatch.security.fingerprint.key` es una configuración obligatoria nueva, sin la cual la aplicación no arranca en ningún perfil. En local hay que volver a correr `scripts/dev-keys.sh` para crear `secrets/fingerprint-dev-key`, y en los despliegues añadir el Docker secret `opswatch.security.fingerprint.key`.
- **Acceptance Criteria:** un destinatario externo no recibe avisos ni pruebas hasta confirmar, y después sí; un miembro con el email verificado los recibe desde el principio; dos canales de la organización con la misma dirección comparten la confirmación; pedir confirmaciones repetidas no envía más de una al día a la misma dirección; el token sirve una sola vez.
- **Testing:** IT contra GreenMail de la confirmación y de una entrega con destinatarios confirmados y pendientes; entrega sin ningún destinatario confirmado; límite de confirmaciones; enmascarado con el estado; la huella no coincide con el SHA-256 sin clave del email. Los tests detectan las mutaciones del plan: enviar sin filtrar por entregables, quitar la condición de 24 h, no contar el presupuesto, guardar la huella como SHA-256 sin clave y guardar al miembro como `CONFIRMED`.
- **Security considerations:** cierra T-35: OpsWatch solo envía avisos a quien los aceptó, y el único email que recibe una dirección sin confirmar es la confirmación, limitada. La huella con clave permite buscar sin descifrar y no es un diccionario de emails.
- **Dependencies:** OW-037 (`shared.mail` y tokens), OW-035 y OW-036.
- **Definition of Done:** catálogo de endpoints, modelo de dominio y threat model (T-35 con riesgo residual bajo). Hecho, más el modelo de autorización, `security-architecture.md`, `modules.md`, `events.md`, `migrations.md`, `data-retention.md`, `database-design.md`, `environments.md` y `observability.md`.

### OW-049 · Baja de un destinatario de los avisos por email
`feature` `security` · P2 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** sale del plan de OW-046 (decisión de Ricardo del 2026-12-11). Con OW-046, un destinatario externo solo recibe avisos después de confirmar su dirección, pero una vez confirmada no puede dejar de recibirlos sin pedírselo a la organización. Además, cada aviso sale en un solo mensaje con todos los destinatarios en `To` (`EmailSender`), así que cada uno ve las direcciones de los demás y no hay forma de poner un enlace distinto para cada persona.
- **Objective:** quien recibe avisos de una organización puede darse de baja desde el propio email, sin cuenta ni contraseña. Desde ese momento, esa organización no le envía nada más (ni avisos, ni pruebas, ni confirmaciones) hasta que la propia persona deshaga la baja.
- **Tasks:**
  - [x] Un mensaje por destinatario, en avisos y pruebas. La entrega sigue siendo una sola y queda `SENT` si sale al menos uno. El fallo de un destinatario se registra sin nombrarlo, igual que hoy.
  - [x] Token de baja `ous_` por confirmación, **derivado, sin guardarlo**: lleva el id de la confirmación más un HMAC con la clave de huellas de OW-046 y un propósito propio. Se puede volver a calcular al enviar cada aviso, no caduca y solo sirve para darse de baja o deshacerla.
  - [x] `POST /api/v1/notification-recipients/unsubscribe` y `POST /api/v1/notification-recipients/resubscribe`, con `{ "token": "…" }` → `204`. **Públicos**, con límite por IP. Son idempotentes, y un token inválido da `400 invalid-token`.
  - [x] Estado `OPTED_OUT` en `recipient_confirmations`, con una migración que reemplaza el `CHECK` `ck_recipient_confirmations_status` de V13. Una dirección dada de baja no es entregable aunque sea de un miembro, y no recibe peticiones de confirmación de esa organización. Deshacer la baja la devuelve a `CONFIRMED`. La purga de huérfanas no borra las bajas: si las borrara, quitar y volver a añadir la dirección reabriría los envíos.
  - [x] En cada aviso y cada prueba, el pie explica la baja y enlaza con `<base-url>/notification-recipients/unsubscribe#token=…`. Además, `List-Unsubscribe` y `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) apuntan a un endpoint que acepta el `POST` de un clic. Ese token viaja en la URL, pero solo sirve para darse de baja.
  - [x] La API del canal muestra cada destinatario dado de baja, enmascarado, con su estado. `resend` no lo toca.
  - **Decisiones de la implementación** (plan `PLAN_OW-049_2026-12-11.md`):
    - **Dos tokens derivados por confirmación, no uno.** El backlog pedía que el token de la URL «solo sirva para darse de baja», y con un único `ous_` el mismo token también deshacía la baja. `ous_` (el del pie y del enlace, que va en el fragmento y no llega a ningún servidor) sirve para darse de baja y para deshacerla; `ouc_` (el de `List-Unsubscribe`, que viaja en la URL y queda en logs de proveedores y proxies) **solo** da de baja. Los dos son `prefijo` + Base64URL sin relleno de `id (16 bytes) ‖ HMAC-SHA256(propósito + ":" + id) (32 bytes)`, con los propósitos `notification.recipient.unsubscribe` y `notification.recipient.one-click`, distintos entre sí y del de la huella (`notification.recipient`). Se verifica recalculando el HMAC con `MessageDigest.isEqual`. No caducan: si la fila desaparece, dan `400 invalid-token`. Como la clave de huellas no rota en V1, tampoco cambian.
    - **Transiciones.** Dar de baja pasa `PENDING` o `CONFIRMED` a `OPTED_OUT`, fija `opted_out_at` y deja `token_hash` y `expires_at` en `NULL` (una confirmación en curso deja de servir); sobre una que ya es `OPTED_OUT` no hace nada y responde igual. Deshacerla pasa `OPTED_OUT` a `CONFIRMED` con `confirmed_at = now`; sobre cualquier otro estado no hace nada y responde `204`, para que un token de baja no sirva como confirmación perpetua de una dirección que nunca se dio de baja. Deja la dirección `CONFIRMED` aunque fuera de un miembro: equivale a confirmar, porque lo hace quien tiene un token que solo llega a su buzón. `opted_out_at` se conserva al deshacerla. Cada una es un `UPDATE … RETURNING` condicionado sobre una fila, sin esperar nada más: no forma ciclo con el orden de bloqueos de OW-046.
    - **`OPTED_OUT` manda sobre todo.** Una dirección dada de baja no es entregable aunque sea de un miembro verificado, no recibe peticiones de confirmación (`request` solo actúa sobre `PENDING`) y `resend` no la toca. La purga **nunca** la borra: si lo hiciera, quitar la dirección y volver a añadirla reabriría los envíos. Las bajas se guardan hasta que se borra la organización: son una lista de supresión.
    - **Solo es entregable una dirección con fila.** El token se deriva del id de la confirmación, así que un miembro de un canal anterior a OW-046 que no pasó por `sync` y no tiene fila deja de recibir hasta un `resend` o un `PATCH`. Antes recibía por ser miembro. Solo hay canales de desarrollo, igual que en la decisión de OW-046 sin relleno. `DeliverableRecipient` (dirección e id) sustituye a `confirmedAmong`.
    - **Un mensaje por destinatario, en una sola conexión SMTP,** con un único `To`. `shared.mail.MailTransport` gana un envío por lotes con el resultado de cada mensaje. La entrega queda `SENT` si sale al menos uno; los fallos de los demás se registran con su número y el id de la entrega, nunca con la dirección, y no se reintentan. Si no sale ninguno, falla con el motivo del primero y se reintenta según la política de siempre, a todos.
    - **`opswatch.api.base-url`** (nueva, opcional y sin valor por defecto): la URL pública de la API, no la del cliente web, para `List-Unsubscribe`. Colgarla de `opswatch.web.base-url` + `/api/v1/…` habría supuesto que el cliente web y la API comparten dominio. Vacía, no hay cabeceras `List-Unsubscribe` y el pie sigue funcionando; puesta, `List-Unsubscribe: <{api}/api/v1/notification-recipients/one-click-unsubscribe?token=ouc_…>` y `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. En `staging` y `production`, si está puesta, empieza por `https://` (`DeploymentGuardrails`: RFC 8058 lo exige). `local` la pone en `http://localhost:8080`.
    - **La baja también está en el email de confirmación** (pie con `ous_` y, con `opswatch.api.base-url`, `List-Unsubscribe`). Amplía el alcance del backlog, que la pedía solo en avisos y pruebas, con el visto bueno de Ricardo: es el único email que recibe una dirección que nadie confirmó, y con la baja ahí quien no quiere nada de esa organización corta también las peticiones de confirmación (como mucho, una cada 24 h por organización).
    - **El pie de avisos y pruebas** lleva el mismo texto que el del email de confirmación: el token `ous_`, cómo darse de baja por la API, el enlace `<opswatch.web.base-url>/notification-recipients/unsubscribe#token=…` si está puesta, y cómo deshacerla con el mismo token (`resubscribe`) o el mismo enlace.
    - **El `POST` de un clic** solo acepta `application/x-www-form-urlencoded` con `List-Unsubscribe=One-Click` en el cuerpo, como pide RFC 8058; sin ese parámetro da `400 validation-error`, con otro tipo de contenido `415`, y un `GET` da `405`, así que un antivirus o una vista previa que abre la URL no da de baja a nadie.
    - **Límites por IP.** `unsubscribe` y `resubscribe` comparten 10 por minuto (`opswatch.notification.recipients.unsubscribe-per-ip`), como `confirm`. El de un clic tiene 60 (`one-click-per-ip`): ese `POST` lo hace el servidor del proveedor de correo, desde pocas IP compartidas por muchos lectores, y con 10 se perderían bajas legítimas. Los tokens tienen 256 bits de HMAC, así que el límite frena el abuso, no la fuerza bruta.
    - **Todo fallo da el mismo `400 invalid-token`** (mal formado, firma que no cuadra, confirmación que no existe, token de otro tipo). El motivo real (`malformed`, `forged` o `unknown`) queda en el log de seguridad.
    - **La respuesta del canal gana `optedOut`:** `email.recipients` pasa a `[{ "address", "confirmed", "optedOut" }]`, y `confirmed` es `false` para una baja. Añadir un campo es compatible; un valor nuevo de un enum no lo sería ([versionado](../development/versioning.md)), y `confirmed` ya era un booleano.
    - **Migración V14**, aditiva: `opted_out_at`, `ck_recipient_confirmations_status` con `OPTED_OUT` y `ck_recipient_confirmations_opted_out`. Una instancia anterior que conviva durante un despliegue nunca escribe `OPTED_OUT`, pero sí puede leerlo: mientras dura el despliegue, editar un canal con una dirección dada de baja da `500` en ella, y un miembro dado de baja puede recibir un aviso. Se acepta esa ventana.
    - **Desvío del plan: `one-click-unsubscribe` es `permitAll` para cualquier método, no solo `POST`.** Con solo `POST`, un `GET` anónimo daba `401` y no el `405` que fija el contrato. La ruta no tiene más handler que el `POST`, así que abrirla a otros métodos no deja entrar a nada más ([modelo de autorización](../security/authorization-model.md)). `unsubscribe` y `resubscribe` siguen siendo `permitAll` solo para `POST`.
    - **Residual aceptado:** una baja que confirma mientras el worker ya leyó los entregables deja salir ese aviso una vez, como en cualquier lista de supresión con lectura previa al envío.
- **Acceptance Criteria:**
  - quien se da de baja no recibe más avisos, pruebas ni confirmaciones de esa organización, y sí de otras;
  - deshacer la baja con el mismo token se los devuelve;
  - quitar y volver a añadir la dirección no reabre los envíos;
  - cada destinatario recibe su propio mensaje, sin ver a los demás.
- **Testing:**
  - IT contra GreenMail:
    - un mensaje por destinatario, cada uno con su token;
    - la baja y la vuelta;
    - una baja que sobrevive a quitar y volver a añadir la dirección;
    - un miembro dado de baja;
    - el `POST` de un clic de RFC 8058;
    - el límite por IP.
  - Unitarios: el token derivado (forma, verificación, propósito distinto del de la huella).
- **Security considerations:** completa T-35, porque quien recibe puede cortar los envíos por su cuenta. El token de la URL del `List-Unsubscribe` (`ouc_`) solo sirve para darse de baja y no da acceso a nada más, así que llevarlo ahí es aceptable; el que también deshace la baja (`ous_`) no sale del cuerpo ni del fragmento (ver las decisiones y la amenaza T-36 del [threat model](../security/threat-model.md)). Un mensaje por destinatario deja de mostrar las direcciones de los demás.
- **Dependencies:** OW-046.
- **Definition of Done:** catálogo de endpoints, modelo de dominio, threat model (T-35) y la guía de los avisos por email. Hecho ([`email-notices.md`](../api/email-notices.md)), más el modelo de autorización, `security-architecture.md`, `modules.md`, `migrations.md`, `data-retention.md`, `environments.md`, `observability.md` y `testing-strategy.md`.

### OW-040 · Audit log de acciones sensibles
`feature` `security` · P2 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** T-07: hoy solo el timeline de los incidentes registra quién hizo algo. Las membresías, los canales y los refresh tokens se borran físicamente ([diseño de la base de datos](../database/database-design.md)), así que no queda rastro de quién los borró.
- **Objective:** cada acción sensible de una organización deja una entrada, de forma atómica con la acción, que pueden leer su `OWNER` y sus `ADMIN`.
- **Tasks:**
  - [x] Módulo nuevo `audit`: escucha eventos de `organization`, `monitoring` y `notification`, lee nombres con `UserDirectory` (como `incident`) y ningún módulo depende de él. Actualizar `modules.md`; la verificación de Spring Modulith lo comprueba.
  - [x] Migración `audit_create_audit_log`:
    - `id` (UUIDv7), `organization_id` (sin FK: la entrada sobrevive a la organización hasta la purga), `occurred_at`, `actor_user_id` (nulo si lo hizo el sistema), `action`, `target_type`, `target_id`, `details` (`jsonb`) y `request_id`;
    - índice por `(organization_id, occurred_at DESC, id)`.
  - [x] Catálogo cerrado de acciones:
    - `organization.updated` y `organization.deleted`;
    - `invitation.created`, `invitation.revoked`, `member.joined`, `member.role_changed` (con el rol de antes y el de después), `member.removed` y `member.left`;
    - `project.deleted`;
    - `monitor.deleted`, `monitor.paused` y `monitor.resumed`;
    - `channel.created`, `channel.updated` (qué campos cambiaron, sin sus valores), `channel.deleted`, `channel.secret_rotated` y `recipient.confirmed` (sin la dirección).

    Los eventos que faltan (miembros, cambios de la organización, canales) los publican sus módulos con quien hizo la acción.
  - [x] Escritura con un `@EventListener` síncrono, en la transacción de la acción, no con `@ApplicationModuleListener`: si la acción se confirma, su entrada también. Si el audit log falla, la acción falla. Es una decisión fail-closed y queda documentada.
  - [x] `GET /api/v1/organizations/{orgId}/audit-log`:
    - con cursor (`CursorQuery`, como el historial de checks), de la entrada más reciente a la más antigua;
    - filtros `action`, `actorId`, `from` y `to`;
    - permiso nuevo `AUDIT_READ`, para `OWNER` y `ADMIN` (decisión de Ricardo del 2026-10-12);
    - el nombre de quien hizo la acción, con `UserDirectory`.
  - [x] Purga diaria con el cron de retención: `opswatch.retention.audit-log`, 365 días, en lotes con `SKIP LOCKED`.
  - [x] Filas nuevas en `EndpointAuthorizationMatrixIT` y en el modelo de autorización.
  - **Decisiones de la implementación** (plan `PLAN_OW-040_2026-12-12.md`; el catálogo de acciones con sus `details` está en el [catálogo de endpoints](../api/endpoints-v1.md#audit-log-audit)):
    - **Escritura síncrona y fail-closed.** `AuditEventsListener` usa `@EventListener` con `@Transactional(propagation = MANDATORY)`, como `IncidentLifecycle`, y la entrada se escribe en la transacción de la acción. Con `MANDATORY`, un evento publicado fuera de una transacción hace fallar la acción (`IllegalTransactionStateException`) en lugar de dejar una entrada que no es atómica con ella. Los `@EventListener` síncronos no pasan por `event_publication`, así que los eventos que solo escucha `audit` no se guardan ahí ([eventos](../architecture/events.md#audit-el-audit-log-ow-040)).
    - **Eventos nuevos en la raíz de cada módulo, publicados dentro de la transacción y solo si algo cambia.** `organization`: `OrganizationRenamed`, `InvitationCreated`, `InvitationRevoked`, `MemberJoined`, `MemberRoleChanged` y `MemberRemoved`. `monitoring`: `MonitorResumed`. `notification`: `ChannelCreated`, `ChannelUpdated`, `ChannelDeleted`, `ChannelSecretRotated`, `RecipientConfirmed`, `RecipientOptedOut` y `RecipientOptedIn`. Un `PATCH` que deja el nombre igual, un cambio de rol al mismo rol o una baja repetida no publican nada. `member.left` y `member.removed` son un mismo evento, `MemberRemoved`, y se distinguen porque en el primero quien actúa es el propio miembro.
    - **`RecipientConfirmations.confirm`, `unsubscribe` y `resubscribe` abren una transacción** con `TransactionOperations` que envuelve el `UPDATE … RETURNING` y la publicación: antes solo tenían la del repositorio. El límite por IP y la validación del token siguen fuera.
    - **Campos nuevos en eventos que ya existían.** `OrganizationDeleted` gana `deletedBy`, y `ProjectDeleted`, `name` y `cause`. Son `@Nullable` porque los dos se guardan en `event_publication` (los escuchan listeners asíncronos) y una publicación pendiente de antes de OW-040 se lee sin ellos; al publicar, siempre van. `audit` solo ve eventos recién publicados: al reenviar una pendiente, Spring Modulith invoca solo a su listener de destino. `MonitorDeleted` solo tiene listeners síncronos, así que sus `name` y `cause` no son nulos.
    - **Las bajas en cascada también dejan entrada, con su causa**: los proyectos que se van con la organización (`organization-deleted`), los monitores que se van con el proyecto (`project-deleted`) y los canales, que antes desaparecían sin rastro. `ChannelCleanupListener` pasa a `DELETE … RETURNING id, organization_id, name, type` (`NotificationChannelCleanup`, con `JdbcClient`) y publica un `ChannelDeleted` por canal, con `occurredAt` del evento que lo provoca. Sin esto, la fila de borrados físicos de [`database-design.md`](../database/database-design.md#5-borrado-lógico-o-físico) («el audit log registra quién los borró») no se cumpliría para los canales.
    - **La causa de un canal borrado en cascada es la misma lo borre quien lo borre.** Los listeners de `ProjectDeleted` y de `OrganizationDeleted` corren en paralelo y cualquiera puede llevarse el canal de un proyecto: `ProjectDeleted.Cause.ORGANIZATION_DELETED` da `organization-deleted`; `REQUEST` o `null` (publicación anterior a OW-040) da `project-deleted`.
    - **`ChannelCreated.type` y `ChannelDeleted.type` son `String`** (`EMAIL` o `WEBHOOK`): `ChannelType` es interno de `notification.domain` y `audit` no puede importarlo; con el enum, la verificación de Modulith fallaría.
    - **El nombre de lo creado o borrado va en `details`** (proyectos, monitores y canales borrados, canales creados, y el nombre anterior y el nuevo de la organización): después del borrado la API ya no lo muestra, y una entrada con solo el id no sirve a quien la lee. Un nombre es una etiqueta que ven todos los miembros, no un secreto ni un dato de contacto, y se guarda 365 días después de borrar lo nombrado. Ninguna entrada lleva URLs, secretos, direcciones de email ni tokens: cada acción tiene su `record` de detalles, y `channel.updated` lista los nombres de los campos que cambiaron, sin sus valores.
    - **Tabla `audit_log_entries`, no `audit_log`**, en plural como pide la convención de la base, y migración `V15__audit_create_audit_log_entries.sql`. **Sin FK en `organization_id` ni en `actor_user_id`**: para el actor, una FK con `ON DELETE SET NULL`, como la de `incident_timeline`, borraría quién lo hizo si algún día se borran cuentas, justo lo que el audit log conserva ([por qué](../database/database-design.md#sin-clave-foránea-a-propósito-audit_log_entries)).
    - **Orden `occurred_at DESC, id DESC`, con un cursor de dos componentes.** El cursor de solo instante (`TimeCursor`) exige una posición única, y varias entradas de una transacción comparten `occurred_at` (borrar una organización con sus proyectos): paginar solo por instante se saltaría filas. Cursor nuevo `(instante, id)` en `shared.web` (`Keyset` y `KeysetQuery`), con la comparación de filas `(occurred_at, id) < (:at, :id)`. El índice del backlog, `(organization_id, occurred_at DESC, id)`, no sirve para ese orden: pasa a `(organization_id, occurred_at DESC, id DESC)`. `CursorQuery` y `TimeCursor` no cambian ([guía de la API](../api/api-guidelines.md#por-cursor-keyset-series-temporales)).
    - **Catálogo cerrado en Java (`AuditAction`).** La base solo comprueba la forma (`^[a-z]+\.[a-z_]+$`): una acción nueva no necesita migración, y el filtro `action` de la API rechaza lo que no está en el catálogo. `details` es `jsonb`, escrito con un `JsonMapper` estático del módulo (como `MonitorHeaders`), para que lo guardado no cambie con la configuración de Jackson de la capa web.
    - **El actor de la respuesta** es `{ "id", "displayName" }`, resuelto en lote con `UserDirectory.findAllById` para toda la página, como `IncidentService.detailOf`. Si la cuenta ya no existe, el `id` se mantiene y `displayName` es nulo. Es nulo entero cuando no hubo usuario (el titular de un buzón que confirma o se da de baja). No lleva el email.
    - **`request_id`** sale de `RequestIdFilter.current()`: nulo fuera de una petición HTTP (las bajas en cascada corren en listeners asíncronos). Lo elige el cliente, hasta 64 caracteres: se guarda como dato, no como prueba.
    - **Las entradas de una organización borrada no se leen por la API** (`AccessControl.require` da `404`). Se conservan hasta la purga, para soporte.
    - **Los eventos de seguridad `membership.role_changed` y `membership.removed`** estaban en el catálogo de [observabilidad](../devops/observability.md#eventos-de-seguridad) pero no en el código: `MembershipService` los emite ahora, con el formato de `InvitationService.security`. El audit log no los sustituye: los logs sirven para alertar, y el audit log, para que la organización lo consulte.
    - **Las bajas de OW-049 entran en el catálogo**, con el visto bueno de Ricardo (2026-12-12): `recipient.opted_out` (con `via: link | one-click`) y `recipient.opted_in`. Este backlog es anterior a OW-049 y solo pedía `recipient.confirmed`, pero las tres explican por qué una dirección recibe o deja de recibir avisos. Un token `ous_` válido podría alternar baja y alta para llenar el audit log de su organización. Los límites por IP lo frenan, pero no a 10 por minuto: el alta y la baja por enlace comparten 10, y la baja de un clic (`ouc_`, que el mismo destinatario tiene en su `List-Unsubscribe`) tiene 60 aparte, así que alternando el alta con ella salen unas 20 entradas por minuto y por IP. La repetición idempotente no escribe nada ([T-37](../security/threat-model.md)).
    - **`AuditLogRepository.insert` no lleva `@Transactional`**: con el proxy, `@MockitoSpyBean` no puede preparar el `doThrow` fuera de una transacción. El guardia `MANDATORY` está en el listener, que es el único que escribe, y `AuditModuleIT` lo prueba.
    - **Un evento sin lo que debe llevar falla**: un `ProjectDeleted` sin `name` o sin `cause` lanza `NullPointerException`; el audit log no adivina. Con `deletedBy` nulo (organización o canal), el actor es nulo.
    - **Permiso nuevo `AUDIT_READ`**, para `OWNER` y `ADMIN`; `OWNER` lo recibe por tener todos.
    - **Purga** con `AuditLogRetentionJob` y `AuditLogRetentionProperties`, como `DeliveryRetentionJob`: el `DELETE … WHERE id = ANY (ARRAY(SELECT … FOR UPDATE SKIP LOCKED))` en lotes de `opswatch.retention.batch-size`, con el cron de retención y las métricas con `table=audit_log_entries`.
    - **Ventana de despliegue aceptada.** Con `spring.jackson.deserialization.fail-on-unknown-properties: true`, una instancia anterior que lea una publicación de `OrganizationDeleted` o `ProjectDeleted` escrita por la nueva puede fallar al deserializar los campos nuevos; la publicación queda fallida y la reintenta la instancia nueva. El peor caso es que la limpieza de canales llegue tarde. La V15 es aditiva: una instancia anterior no conoce la tabla, y sus acciones no dejan entrada mientras dure el despliegue.
    - **Pruebas de escritura:** `AuditEventsListenerTest`, `ChannelUpdateChangesTest`, `AuditModuleIT`, `AuditActionsIT` (una por acción, con las cascadas y lo que no cambia nada), `AuditAtomicityIT`, `AuditLogSecretsIT` (las 19 acciones, con secretos de prueba que no aparecen en ninguna columna) y `ChannelCleanupListenerIT`. Las de lectura y purga, `AuditLogApiIT` y `AuditLogRetentionJobIT`, además de la fila de `EndpointAuthorizationMatrixIT` y la de `RoleTest`.
- **Acceptance Criteria:** un cambio de rol aparece en el audit log con quien lo hizo y los dos roles (criterio de la fase); una acción que hace rollback no deja entrada; un `MEMBER` recibe `403` y quien no es miembro `404`; ninguna entrada contiene un secreto, una URL de webhook ni un destinatario en claro; la purga borra lo que tiene más de 365 días.
- **Testing:**
  - IT por acción del catálogo.
  - Atomicidad: una acción revertida no deja entrada, y un listener de audit que falla hace fallar la acción.
  - Un test recorre los `details` de todas las acciones buscando los secretos de prueba.
  - `@ApplicationModuleTest` del módulo con `Scenario`.
- **Security considerations:** T-07, no repudio. Fail-closed: no hay acción sensible sin su entrada. Solo `OWNER` y `ADMIN` lo leen, y `details` nunca guarda secretos ni datos de contacto.
- **Dependencies:** OW-038 y OW-046, para que sus acciones entren desde el principio.
- **Definition of Done:** `modules.md` (módulo `audit`), modelo de dominio (`AuditLogEntry`), diseño de la base de datos, catálogo de endpoints, retención y threat model (T-07).

### OW-041 · Rate limiting general de la API y límite de concurrencia por host de destino
`security` `performance` · P2 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** la tabla de [rate limiting](../security/security-architecture.md#8-rate-limiting) prevé 300 peticiones por minuto y usuario para el resto de la API autenticada, y el [motor](../architecture/monitoring-engine.md#límite-por-host-de-destino) un límite por host contra el uso de OpsWatch como amplificador (T-26). `KeyedRateLimiter` está en `shared.ratelimit`, y el dispatcher solo tiene el semáforo global.
- **Objective:** que un usuario no pueda saturar la API y que OpsWatch no concentre checks contra un mismo host.
- **Tasks:**
  - **API:**
    - [x] filtro después de la autenticación, con `opswatch.security.rate-limit.api-per-user` (`300/1m`) por el `sub` del JWT, para toda la API autenticada. Se suma a los límites propios de algunos endpoints;
    - [x] `429 rate-limited` con `Retry-After`, y un evento `api.rate_limited` por ráfaga;
    - [x] el perfil `test` sube el límite, como los de autenticación. Un test con el límite real usa su propio contexto, como `AuthRateLimitIT`.
  - **Motor:**
    - [x] `opswatch.monitoring.engine.max-concurrent-per-host` (valor de partida: 10). `CheckDispatcher` toma un permiso del host además del global;
    - [x] sin permiso para el host, el check no se ejecuta: se aplaza `opswatch.monitoring.engine.host-defer` (5 s), escribiendo `next_check_at` con la fila de `monitor_state` bloqueada, como cualquier escritura del estado. No cuenta como check. Métrica `opswatch_monitor_checks_deferred_total`;
    - [x] el host es el de la URL normalizada, no la IP resuelta: dos nombres que resuelven a la misma IP no comparten límite. Es un límite conocido y queda escrito;
    - [x] gauge `opswatch_monitor_hosts_max_monitors`: el mayor número de monitores activos contra un mismo host, recalculado cada minuto y sin etiqueta de host (la regla de las métricas). Un `WARN` cuando pasa de `opswatch.monitoring.engine.host-concentration-warning` (valor de partida: 50).
  - [x] Los webhooks no se limitan por host: solo salen por incidentes, el lote es de 50 y cada envío tiene 5 s de plazo. Queda escrito en `ssrf-protection.md`.
- **Acceptance Criteria:** un usuario que pasa de 300 peticiones en un minuto recibe `429` con `Retry-After`, y otro usuario no se ve afectado; con 30 monitores contra el mismo host y un límite de 10, ese host nunca tiene más de 10 checks en vuelo (medido en el destino), y los aplazados se ejecutan después sin perderse; la métrica de aplazados y el gauge de concentración aparecen en `/actuator/prometheus`.
- **Testing:**
  - IT del límite de la API en su propio contexto.
  - IT del dispatcher con un destino lento que cuenta las conexiones simultáneas, y que falla sin el permiso por host.
  - Unitario del host de una URL (mayúsculas, puerto, IPv6).
- **Security considerations:** T-26 (OpsWatch como amplificador) y abuso de la API. Los límites viven en memoria y se multiplican por el número de instancias, como los de autenticación ([ADR-009](../adr/ADR-009-redis.md)).
- **Dependencies:** ninguna.
- **Definition of Done:** catálogo de propiedades, `monitoring-engine.md`, `ssrf-protection.md` (capa 7), observabilidad, tabla de rate limiting y threat model (T-26).

### OW-048 · Publicaciones atascadas: detección de Spring Modulith en lugar del reenvío al arrancar
`architecture` · P2 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** sale de la revisión de OW-037 (decisión de Ricardo del 2026-12-11). Hay dos caminos que reenvían publicaciones del registro de eventos y no se coordinan ([eventos](../architecture/events.md)):
  - `spring.modulith.events.republish-outstanding-events-on-restart: true` (OW-034) reenvía, en cada arranque, todo lo que no esté `COMPLETED`. Eso incluye las `FAILED` que agotaron sus intentos y las `PROCESSING` que otra instancia tiene en vuelo, sin las esperas ni el lock de `EventPublicationRetryJob`.
  - Ningún camino recupera una publicación `RESUBMITTED` o `PROCESSING` huérfana, la de una instancia que cae entre el reclamo y el final del listener, mientras ninguna instancia arranque. El job solo mira las `FAILED`.
  - En un email de cuenta, el reenvío al arrancar manda otro token, que invalida el del email en curso. Con varias instancias, cada despliegue repite los emails de cuenta en vuelo.
- **Objective:** que todo reenvío pase por `EventPublicationRetryJob`, con sus esperas, su límite de intentos y su lock, y que una publicación en vuelo abandonada vuelva al ciclo sola, sin esperar a un arranque.
- **Tasks:**
  - [x] Detectar las publicaciones atascadas. **Cambio aprobado por Ricardo con el plan (2026-12-14):** no con la detección de Spring Modulith (`spring.modulith.events.staleness.*`), que mide desde `publication_date` y marca como fallido un reintento en vuelo, sino en `EventPublicationRetryJob`, dentro de su lock y midiendo desde `last_resubmission_date`. El plazo es `opswatch.events.retry.stale-after` (5 min), más de diez veces lo que tarda el listener más lento, un envío SMTP con sus timeouts (catálogo de propiedades). Las pasa a `FAILED`, y el job las reintenta según sus esperas.
  - [x] `republish-outstanding-events-on-restart: false`. Comprobar que una publicación pendiente al caer la aplicación se entrega igual: la detección la pasa a `FAILED` y el job la reenvía.
  - [x] Comprobar en las fuentes de Modulith 2.1.1 si `markStalePublicationsFailed` es seguro con varias instancias, y anotarlo como en el Javadoc de `EventPublicationRetryJob`. No duplica, pero no se coordina y mide desde la publicación: el motivo del cambio de la primera tarea (`PLAN_OW-048_2026-12-14.md`).
  - [x] `IncompleteEventPublicationsMonitor` sigue avisando de las que agotan los intentos.
- **Acceptance Criteria:** una publicación `PROCESSING` o `RESUBMITTED` abandonada pasa a `FAILED` tras su plazo y se entrega en el reintento siguiente. Un arranque no reenvía nada. Una `FAILED` agotada no se vuelve a enviar nunca sola.
- **Testing:** IT con `EventPublicationRows`: una `PROCESSING` y una `RESUBMITTED` antiguas pasan a `FAILED` y el job las reenvía; una reciente no se toca. `EventPublicationRegistryIT` (dos contextos) cambia: lo pendiente al caer llega por la detección y el job, no por el arranque.
- **Security considerations:** ninguna nueva. Evita emails de cuenta duplicados y tokens invalidados al desplegar.
- **Dependencies:** OW-037.
- **Definition of Done:** `events.md` (reenvío al arrancar y reintento) y el catálogo de propiedades.

### OW-050 · Filtros de fecha fuera de rango: `400` en lugar de `500`
`bug` · P3 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** sale de la revisión de OW-040 (2026-12-12). Los filtros `from` y `to` de los listados llegan como `Instant`, y Spring acepta años que ni `OffsetDateTime` ni `timestamptz` pueden representar:
  - con un año de más de nueve cifras (`+1000000000-01-01T00:00:00Z`), `Instant.atOffset(UTC)` lanza `DateTimeException` antes de llegar a la base;
  - con un año fuera del rango de PostgreSQL (`+300000-01-01T00:00:00Z`), la consulta falla con `timestamp out of range`.

  Los dos casos acaban en `ProblemDetailsHandler.handleUnexpected`: `500 internal-error` y un `ERROR` con la traza en el log, en lugar de `400 invalid-parameter`. La respuesta no filtra nada. El audit log ya lo corrigió en su PR (#140): `AuditLogQueries` rechaza los instantes fuera de los años 1 a 9999. Quedan dos listados:
  - `GET /api/v1/monitors/{monitorId}/checks` (`CheckController` → `MonitorStatsQueries`, que solo comprueba `from < to` → `MonitorCheckRepository`, que convierte con `atOffset(UTC)`). Es el mismo camino que tenía el audit log, cuyo fallo se reprodujo en la revisión;
  - `GET /api/v1/organizations/{orgId}/incidents` (`IncidentController` → `IncidentService.listOf`, que solo comprueba `from < to`, y un filtro de JPA). No está comprobado.
- **Objective:** que un `from` o un `to` que la aplicación no puede guardar ni comparar dé `400 invalid-parameter` en todos los listados, con una sola regla.
- **Tasks:**
  - [x] Reproducir el `500` de los checks con un test en rojo, y comprobar si los incidentes fallan igual.
  - [x] Una sola regla en `shared.web` para los `Instant` de los parámetros de consulta (años 1 a 9999, como el audit log), aplicada a los tres listados. `AuditLogQueries` deja su copia y usa la compartida.
  - [x] Un mensaje de error que diga el rango admitido, como el del audit log.
- **Acceptance Criteria:**
  - en los checks, los incidentes y el audit log, un `from` o un `to` del año `+300000` o `+1000000000` da `400 invalid-parameter`, sin `ERROR` en el log;
  - los instantes de los años 1 y 9999 se aceptan.
- **Testing:**
  - unitario: la regla compartida, con los dos límites y un valor de cada lado;
  - integración: `CheckApiIT`, `IncidentApiIT` y `AuditLogApiIT`, con los dos valores extremos.
- **Security considerations:** ninguna nueva. Hoy cualquier miembro con permiso de lectura escribe un `ERROR` con traza en el log en cada petición, y eso ensucia las alertas de errores inesperados. Con el `400`, deja de pasar.
- **Dependencies:** OW-040.
- **Definition of Done:** `endpoints-v1.md`: el `400` de `from` y `to` fuera de rango en los checks y los incidentes.

### OW-042 · CodeQL, ZAP API scan, comparación de OpenAPI en CI y revisión completa del threat model
`security` `devops` `documentation` · P2 · Milestone: v0.5.0 — Endurecimiento de seguridad · **Hecha**

- **Context:** la Definition of Done de la Fase 5 pide cerrar o volver a aceptar, con una razón escrita, todos los riesgos "hasta la Fase 5" del threat model, y cerrar la fase con CodeQL sin alertas altas y ZAP sin hallazgos altos. ZAP iba a correr contra staging, que no existe hasta la Fase 6, así que corre en CI contra la aplicación levantada con Compose (decisión de Ricardo del 2026-10-12). La guía de API prevé que CI compare la especificación con la de `main`.
- **Objective:** tres controles automáticos en CI y el threat model revisado entero sobre lo construido.
- **Tasks:**
  - **CodeQL:**
    - [x] `codeql.yml` en los PR y los push a `main` y una vez por semana: Java con las consultas `security-extended`, acciones fijadas por SHA y `security-events: write` solo en ese job. CodeQL soporta Java 25 desde la 2.23.1: `build-mode: manual` con `./mvnw -B compile`, con el bundle 2.27.7 y la acción v4.39.7. **Añadido frente al refinado:** CodeQL no trae un modelo de `JdbcClient`, que es lo que usa el repositorio, así que el repositorio lleva el suyo en `.github/codeql/extensions/opswatch-java-models/` para que `JdbcClient.sql(String)` cuente como destino de una inyección SQL;
    - [x] cero alertas altas o críticas abiertas al cerrar la issue (CodeQL 2.27.7, 120 reglas de `security-extended`, con el modelo propio de `JdbcClient`). **Corregido el 2026-12-17:** el «0 alertas en la rama» que se anotó salía de consultar una ref que CodeQL no analiza (corre en los PR y en `main`). El primer análisis de `main` abrió 4 altas y 2 medias, que se descartaron con su motivo: CSRF desactivado por diseño (T-09), `limit + 1` con `limit` acotado y la URI sin decodificar en el log. Detalle en el Registro F3 de `PLAN_OW-042_2026-12-14.md`.
  - **OpenAPI:**
    - [x] la especificación se versiona en `docs/api/openapi.json`. `OpenApiSpecIT` la genera desde la aplicación y falla si no coincide con el fichero, diciendo cómo regenerarlo. **Añadido frente al refinado:** `info` y `servers` fijos en `OpenApiConfiguration`, y el `schema` que faltaba en los dos parámetros de la cookie `opswatch_refresh`: sin él la especificación no era válida y ZAP solo importaba 3 URLs;
    - [x] un job compara el fichero del PR con oasdiff (versión fijada) y falla con un cambio incompatible, salvo que el PR lleve la etiqueta `breaking-change`. Antes de la 1.0.0, esos cambios se permiten con nota en la release. **Cambios frente al refinado:** la comparación es con la **rama base del PR**, no con `main`; oasdiff corre en una imagen fijada por digest, sin red y sin subir nada a oasdiff.com; y `severity-levels.txt` sube a `ERR` quitar una propiedad opcional de una respuesta o volverla de solo escritura, porque springdoc no marca como obligatorios los campos de las respuestas y oasdiff lo trataba como informativo.
  - **ZAP:**
    - [x] `zap.yml`, en cada push a `main`, una vez por semana y a mano: construye la imagen y levanta la aplicación, Postgres y Mailpit con Compose, con el perfil `staging`, el más parecido a producción que publica la especificación. **Cambio frente al refinado (decisión de Ricardo del 2026-12-14):** ZAP corre desde una imagen fijada por digest y no con `zaproxy/action-api-scan`, que con `fail_action: true` falla con cualquier aviso, abre issues por defecto y pide `issues: write`. Un paso propio falla solo con los hallazgos altos. La imagen vive en `.github/tools/zap/Dockerfile`, que Dependabot vigila;
    - [x] registra un usuario, lo verifica con el token que lee de Mailpit (`scripts/zap-auth.sh`), inicia sesión y le pasa el access token a ZAP. **Cambio frente al refinado:** el API scan recorre `/v3/api-docs`, la especificación que sirve la aplicación levantada, y no `docs/api/openapi.json`. Es la misma, porque `OpenApiSpecIT` lo garantiza, y así el escaneo no depende de que el fichero esté al día. Usa las reglas de `.zap/rules.tsv`, falla con hallazgos altos y si ZAP importa menos URLs que rutas tiene la especificación, y deja el informe como artefacto;
    - [x] el access token dura lo que el escaneo (60 minutos) solo en ese job: lo fija `compose.zap.yml`, nunca otro perfil. El mismo fichero sube los rate limits y apaga el motor y el worker de entregas;
    - [x] cero hallazgos altos al cerrar la issue. Los medios se revisan y se anotan. **Primer escaneo (2026-12-14):** 61 URLs importadas para 42 rutas, 0 altos y 0 medios, y tres avisos de riesgo bajo que se corrigieron en esta issue: un `500` con un parámetro de query sin nombre, un `500` al pedir `/error` directamente y la falta de la cabecera `Cross-Origin-Resource-Policy` (ahora `same-origin`).
  - **Threat model:**
    - [x] revisión completa: las 43 amenazas con Fase ≤ 5, cada una con su control comprobado contra el código y un enlace al test o a la configuración, y la columna Fase al día. Los controles sin prueba quedan marcados como huecos en el propio documento;
    - [x] cada riesgo "hasta la Fase 5" cerrado, o vuelto a aceptar con una razón escrita: los tres riesgos de §7 que no eran permanentes se volvieron a aceptar el 2026-12-14, y se añadieron los dos de ZAP;
    - [x] `security-architecture.md`, `risk-register.md` y ADR-004 al día.
  - [x] `ci-cd.md` con los workflows nuevos. CodeQL y la comparación de OpenAPI pasan a ser checks obligatorios de `main`; ZAP no, porque no corre en los PR. Se añadieron a la protección de `main` el 2026-12-17, después del merge: es un ajuste del repositorio y no un fichero.
- **Acceptance Criteria:** CodeQL sin alertas altas abiertas; el API scan autenticado de ZAP sin hallazgos altos contra la aplicación de `main`; un PR que quita un campo de una respuesta falla la comparación de OpenAPI; el threat model no tiene ningún riesgo "hasta la Fase 5" sin cerrar o sin razón escrita.
- **Testing:** un PR de prueba, que no se mergea, con un cambio incompatible en la API y una vulnerabilidad sembrada (SQL concatenado), para ver que la comparación y CodeQL fallan: el PR #149, cerrado sin mergear. CodeQL marcó `java/sql-injection` (severidad alta) en el controlador sembrado y el check `CodeQL` falló; `openapi-diff` falló por `response-optional-property-removed` y pasó al poner la etiqueta `breaking-change`. Sin el modelo de `JdbcClient`, CodeQL no veía el SQL sembrado. `OpenApiSpecIT` (en verde con el fichero generado, en rojo con un campo tocado) y [`RealServerErrorsIT`](../../src/test/java/io/github/ricardoord/opswatch/shared/web/RealServerErrorsIT.java) (los dos `500` de ZAP, con un servidor real).
- **Security considerations:** T-60 y T-61: acciones fijadas por SHA, imágenes de ZAP y oasdiff por digest y permisos mínimos. El job de ZAP no usa secretos reales: las claves salen de `scripts/dev-keys.sh` dentro del job.
- **Dependencies:** el resto de la v0.5.0, porque escanea y revisa lo construido. ZAP necesita OW-037 para tener un usuario verificado.
- **Definition of Done:** `ci-cd.md`, la sección de pruebas de seguridad de `security-architecture.md` y el threat model con su fecha de revisión.

---

## v1.0.0 — V1 desplegada

El frontend va primero (decisión de Ricardo del 2026-12-18), según el [plan del frontend](../../PLAN_FRONTEND_2026-12-18.md) y el [ADR-014](../adr/ADR-014-frontend-angular.md): Angular 22 en `frontend/`, construido por Maven y servido por la aplicación desde el jar. Orden por dependencias: OW-051 → OW-052 → OW-053 → OW-054 → OW-055. La F0 del plan (el diseño en `docs/design/`) es un PR de documentación sin issue y va antes de OW-051: hecha en #170. Después va el despliegue, según el [plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md): OW-056 → OW-057 y OW-058 → OW-059 → OW-060. Solo OW-060 necesita el servidor; el resto se prueba en un runner de GitHub. OW-061 (abuso) no depende del servidor, está hecha y iba antes de abrir el registro en producción. El email sale por Resend (decidido el 2026-12-21) y el hosting sigue abierto.

### OW-051 · Base del frontend: Angular en el jar, cadena de seguridad y CSP con nonce
`architecture` `security` `devops` · P1 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** hoy la aplicación no sirve ninguna interfaz: todo lo que no es de la API cae en la cadena de la API y un `GET /` da `401`, y la CSP de toda respuesta es `default-src 'none'`. La v1.0.0 sale con interfaz web ([ADR-014](../adr/ADR-014-frontend-angular.md)) y el frontend es el primer cliente real de la API. Es la F1 del [plan del frontend](../../PLAN_FRONTEND_2026-12-18.md): la arquitectura, el contrato con el servidor y los cambios por capa están en sus secciones [Arquitectura](../../PLAN_FRONTEND_2026-12-18.md#arquitectura), [Contrato](../../PLAN_FRONTEND_2026-12-18.md#contrato) y [Cambios por capa](../../PLAN_FRONTEND_2026-12-18.md#cambios-por-capa).
- **Objective:** que `java -jar` sirva una aplicación Angular en `:8080` con una CSP con nonce por petición, sin tocar la cadena de la API ni sus cabeceras, y con el frontend dentro de `./mvnw -B verify`, de la imagen y de CI.
- **Tasks:**
  - **Servidor:**
    - [x] Una cadena de seguridad nueva para la interfaz (`@Order(2)`), entre la de la documentación (`@Order(1)`) y la de la API, que pasa a `@Order(3)`. Los `GET` que no son de un prefijo reservado (`/api/`, `/actuator/`, `/v3/api-docs`, `/swagger-ui`) ni un fichero estático devuelven `index.html`. Una ruta de la API que no existe sigue dando Problem Details en JSON.
    - [x] Filtro del nonce: 16 bytes aleatorios en base64 por petición, que sustituyen al marcador `__CSP_NONCE__` de `<app-root ngCspNonce="…">`. La CSP de la interfaz, `Cache-Control: no-store` en `index.html` y las mismas cabeceras de seguridad que la API (valores exactos en el [contrato](../../PLAN_FRONTEND_2026-12-18.md#contrato)).
    - [x] Ficheros con hash: `Cache-Control: public, max-age=31536000, immutable`. Sin hash: `no-cache`.
    - [x] Controlador o manejador de la SPA donde encaje con los límites de Spring Modulith, y las filas del endpoint nuevo en `EndpointAuthorizationMatrixIT`. Resultado: `SpaFilter` y `SpaRoutes` en `identity.security`, un filtro y no un endpoint; sin endpoint nuevo en la API, la matriz no cambia.
    - [x] `application-local.yml`: `http://localhost:4200` en `opswatch.security.cors.allowed-origins` y `opswatch.web.base-url: http://localhost:8080`.
  - **Build e imagen:**
    - [x] `frontend-maven-plugin` 2.0.2 con Node 26.15.1 en `pom.xml`: `npm ci`, lint, tests, comprobación de tipos y build hacia `target/classes/static`, y la propiedad `frontend.skip`.
    - [x] `Dockerfile`: la etapa de build pasa a `eclipse-temurin:25-jdk` (glibc), por digest, con `frontend/` copiado antes del `package` y la caché de npm montada. La etapa de ejecución sigue en Alpine.
  - **`frontend/`:**
    - [x] Espacio de trabajo de Angular 22.3: componentes standalone, signals, TypeScript estricto y `@angular/build`.
    - [x] `proxy.conf.json` (`/api` a `:8080`), `theme-init.js` externo (el tema en `ow-theme`, sin script en línea) y los tokens de diseño de la dirección A «Ledger» tomados de `docs/design/` (F0): fuentes autoalojadas (Schibsted Grotesk e IBM Plex Mono) e iconos Phosphor.
    - [x] angular-eslint, Vitest y el servicio de tema (System, Light, Dark) con su prueba.
    - [x] `openapi-typescript` 7.13.0: los tipos salen de `docs/api/openapi.json` hacia `frontend/src/app/api/schema.d.ts`, nunca a mano, y el build comprueba que están al día.
  - **CI y documentación:**
    - [x] `codeql.yml` con `javascript-typescript`, Dependabot `npm` en `/frontend` y `npm audit --audit-level=high` en el build.
    - [x] `docs/devops/docker.md` (la etapa de build), `docs/devops/environments.md` (CORS de `local`) y `docs/security/security-architecture.md` §6 (la CSP de la interfaz).
- **Acceptance Criteria:**
  - `./mvnw -B verify` en verde con el frontend dentro, y `docker build` en verde;
  - `java -jar target/opswatch.jar` sirve la interfaz en `:8080`, también en un enlace profundo (`/monitors/x`);
  - `index.html` lleva la CSP con un nonce distinto en cada petición y `no-store`;
  - las respuestas de `/api/**` conservan `API_CSP`, y `GET /api/v1/nope` da Problem Details en JSON, nunca `index.html`;
  - la consola del navegador no registra violaciones de CSP en la página inicial.
- **Testing:**
  - Integración: `UiSecurityIT`: `GET /` y un enlace profundo dan `index.html` con CSP, nonce y `no-store`; dos peticiones dan nonces distintos; un fichero con hash lleva `immutable`; `/api/v1/**` conserva `API_CSP`; `GET /api/v1/nope` da JSON; `/actuator/health` no cambia. Más las filas de `EndpointAuthorizationMatrixIT`.
  - Arquitectura: `ModularityTests` y `ArchitectureRulesTests` en verde con el controlador nuevo.
  - Unitarias (Vitest): el servicio de tema.
  - CI: `verify` con el frontend, `image` con la etapa de build nueva, `npm audit` y CodeQL sobre JavaScript y TypeScript.
  - Manual: arrancar con `ng serve` y el proxy, y con el jar, y comprobar que la interfaz carga en los dos.
- **Security considerations:** clickjacking (`frame-ancestors 'none'`), nonce reutilizado o `index.html` cacheado (nonce por petición y `no-store`), HTML servido donde un cliente espera JSON (prefijos reservados) y dependencias npm vulnerables (`npm ci` con lockfile, `npm audit`, Dependabot y CodeQL). La cadena de la API no cambia. Detalle en [Amenaza → control](../../PLAN_FRONTEND_2026-12-18.md#amenaza--control).
- **Dependencies:** la F0 del plan (`docs/design/`, PR de documentación sin issue) y la v0.5.0.
- **Definition of Done:** la tabla de [Amenaza → control](../../PLAN_FRONTEND_2026-12-18.md#amenaza--control) cubierta por pruebas en lo que toca a esta fase; `docker.md`, `environments.md` y `security-architecture.md` al día; el README mueve a Implemented la interfaz base; el registro de la F1 en el plan.

### OW-052 · Sesión, navegación y páginas de cuenta
`feature` `security` `testing` · P1 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F2 del [plan del frontend](../../PLAN_FRONTEND_2026-12-18.md). Con la base de OW-051, falta el cliente de la sesión y las páginas públicas de cuenta, que ya fija el backend en los enlaces de sus emails (`/verify-email#token=…` y `/reset-password#token=…`). El access token solo vive en memoria y el refresh va en una cookie: dos refresh simultáneos con la misma cookie cierran la sesión ([ADR-004](../adr/ADR-004-security-strategy.md)). También trae el job `e2e`, que probará las fases siguientes.
- **Objective:** registrarse, verificar el email, iniciar sesión, recuperar la contraseña y navegar por un shell con organización, proyecto y tema, con la sesión segura y probada de punta a punta en un navegador real.
- **Tasks:**
  - **Sesión:**
    - [x] Servicio de sesión: el access token solo en memoria (lo único que guarda el navegador es `ow-theme`) y recuperación de la sesión al cargar, con el refresh por cookie.
    - [x] Interceptor: ante un `401`, un solo refresh y un solo reintento, sin bucle si el refresh da `401`. Los refresh se serializan entre pestañas con `navigator.locks`.
    - [x] Guard de login con `returnUrl`: solo rutas internas relativas.
    - [x] Mapeo de Problem Details a mensajes por `code`, con el `requestId` a mano para soporte.
  - **Shell:** organización y proyecto activos, navegación, menú de usuario con el tema (System · Light · Dark) y estados vacíos y de carga.
  - **Páginas de cuenta:** login (con el `403 email-not-verified` y el reenvío de la verificación), registro (la respuesta es siempre `202`: el mensaje no revela si el email existía), `/verify-email` y reset de contraseña (petición y `/reset-password`). Las dos páginas con token lo leen del fragmento, limpian la URL y no lo guardan.
  - **E2E (`tester`):**
    - [x] Job `e2e` en `ci.yml` con PostgreSQL, Mailpit, el jar y Playwright 1.66.1, en Chromium y en WebKit (este último detrás de un proxy HTTPS de prueba, porque WebKit descarta las cookies `Secure` en `http`).
    - [x] Casos: registro, email en Mailpit, verificación, login y recarga que conserva la sesión; dos pestañas; cero violaciones de CSP; axe sin violaciones graves; los dos temas en las pantallas clave; el viewport del iPhone 15.
  - **Documentación:** `docs/testing/testing-strategy.md` (el job `e2e`) y `docs/security/threat-model.md` §1 (el frontend entra en el modelo).
  - [x] Galería de capturas (claro y oscuro, escritorio e iPhone) comparada con las maquetas de A, para que Ricardo la revise antes del merge.
- **Acceptance Criteria:**
  - `verify` y `e2e` en verde en Chromium y en WebKit;
  - el recorrido registro, verificación, login y cierre de sesión funciona contra la aplicación real, y recargar conserva la sesión;
  - tras el login, `localStorage` y `sessionStorage` solo contienen `ow-theme`;
  - dos pestañas que refrescan a la vez no cierran la sesión;
  - tras verificar el email o restablecer la contraseña, la URL ya no tiene fragmento;
  - ninguna página registra violaciones de CSP.
- **Testing:**
  - Unitarias (Vitest): el interceptor (un refresh, un reintento, el lock y sin bucle ante un `401` del refresh), el guard de `returnUrl`, el mapeo de Problem Details, el servicio de sesión y las páginas con token en el fragmento.
  - E2E (Playwright): los casos de arriba, con Mailpit para leer los emails.
  - Seguridad: E2E que lee el almacenamiento tras el login y E2E con `ng serve` (origen 4200 en la lista de CORS), para el CSRF de `refresh` y `logout`.
  - Manual: la revisión visual de la galería.
- **Security considerations:** robo del access token (solo en memoria), CSRF en `refresh` y `logout` (`SameSite=Strict`, orígenes de confianza y JSON obligatorio, sin cambios), dos pestañas que cierran la sesión (`navigator.locks`), redirección abierta tras el login (`returnUrl`) y token de un enlace de email en los logs o en el `Referer` (va en el fragmento). Detalle en [Amenaza → control](../../PLAN_FRONTEND_2026-12-18.md#amenaza--control).
- **Dependencies:** OW-051.
- **Definition of Done:** `testing-strategy.md` y `threat-model.md` §1 al día; la galería revisada por Ricardo. El job `e2e` pasa a ser un check obligatorio de `main` desde esta fase: añadirlo a la protección de la rama lo hace Ricardo (pendiente de confirmar en el plan). El README mueve a Implemented lo que ya está en `main`; el registro de la F2 en el plan.

### OW-053 · Pantallas de monitores, organizaciones y proyectos
`feature` · P2 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F3 del [plan del frontend](../../PLAN_FRONTEND_2026-12-18.md), la primera mitad del recorrido de la demo. Con la sesión y el shell de OW-052, faltan las pantallas de lo que se vigila. Los tipos salen de `docs/api/openapi.json`.
- **Objective:** crear y gestionar organizaciones, proyectos y monitores desde la interfaz, y ver el estado y el historial de cada monitor.
- **Tasks:**
  - [x] Organizaciones y proyectos: lista, alta, edición y borrado, y el cambio de organización y de proyecto activos del shell.
  - [x] Monitores: lista con su resumen de estado; detalle con el gráfico de los últimos 200 checks y las estadísticas; alta y edición, que muestran los errores de la API por campo (incluida la política SSRF); pausa, reanudación y borrado con confirmación.
  - [x] Estados vacíos, de carga y de error en cada pantalla, y los permisos por rol: un `VIEWER` no ve acciones que daría `403`.
  - [x] E2E de monitores (`tester`): un monitor contra un destino de prueba local, con `opswatch.egress.allowed-private-cidrs=127.0.0.0/8` como en la verificación de la v0.5.0.
  - [x] Galería de capturas comparada con las maquetas de A.
- **Acceptance Criteria:**
  - desde la interfaz se crea una organización, un proyecto y un monitor que acaba con sus checks en el detalle;
  - una URL rechazada por la política SSRF muestra el error de la API en el campo;
  - pausar, reanudar y borrar un monitor se reflejan en la lista;
  - `verify` y `e2e` en verde en Chromium y en WebKit.
- **Testing:**
  - Unitarias (Vitest): el cálculo y el formato del gráfico y de las estadísticas, y la traducción de errores de la API a campos del formulario.
  - E2E (Playwright): alta, edición, pausa, reanudación y borrado de un monitor, y los dos temas en el detalle.
  - Manual: la galería de capturas (claro y oscuro, escritorio e iPhone).
- **Security considerations:** XSS por datos de la API (nombres de organizaciones, proyectos y monitores, y URL): interpolación de Angular, sin `innerHTML`, con la CSP de OW-051. La interfaz no sustituye a la API: la autorización se sigue aplicando en el servidor.
- **Dependencies:** OW-052.
- **Definition of Done:** el README mueve a Implemented lo que ya está en `main`; el registro de la F3 en el plan; la galería revisada por Ricardo.

### OW-054 · Pantallas de incidentes y canales de notificación
`feature` · P2 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F4 del [plan del frontend](../../PLAN_FRONTEND_2026-12-18.md), la segunda mitad del recorrido de la demo. Los huecos que encontraron las maquetas no entran en la v1.0.0: el nombre del proyecto de un incidente y el incidente activo de un monitor se resuelven en el cliente con lo que ya devuelve la API (la lista de proyectos, y los filtros `monitorId` y `status` de los incidentes). Los enlaces de los emails a los destinatarios, con el token en el fragmento, necesitan sus dos páginas públicas.
- **Objective:** ver y atender los incidentes, y configurar y probar los canales de aviso, hasta cerrar el recorrido de la demo de punta a punta.
- **Tasks:**
  - [x] Incidentes: lista con filtros, detalle con su timeline y acknowledge con nota.
  - [x] Canales: email con sus destinatarios (confirmados, pendientes y dados de baja) y reenvío de las confirmaciones, webhook, prueba del canal y entregas. Sin guardar secretos en el cliente.
  - [x] Páginas públicas de destinatarios, sin sesión: `/notification-recipients/confirm` y `/notification-recipients/unsubscribe`, que leen el token del fragmento y limpian la URL.
  - [x] E2E del recorrido completo (`tester`): registro, email en Mailpit, verificación, login, organización, proyecto, monitor contra un destino local que cae, incidente y acknowledge.
  - [x] Galería de capturas comparada con las maquetas de A.
- **Acceptance Criteria:**
  - el recorrido de la demo funciona de punta a punta en el E2E;
  - una nota de acknowledge como `<img src=x onerror=alert(1)>` se ve literal, sin ejecutarse y sin violación de CSP;
  - un destinatario confirma su dirección y se da de baja desde las dos páginas públicas, sin sesión;
  - `verify` y `e2e` en verde en Chromium y en WebKit.
- **Testing:**
  - Unitarias (Vitest): las páginas públicas con el token en el fragmento y la resolución en el cliente del proyecto de un incidente y del incidente activo de un monitor.
  - E2E (Playwright): el recorrido completo, el XSS de la nota, los canales, con Mailpit para el email de confirmación, y axe y los dos temas en las pantallas clave.
  - Manual: la galería de capturas.
- **Security considerations:** XSS por datos de la API (la nota de acknowledge, los nombres y la URL de un webhook), la misma garantía que en OW-053 pero ahora con texto libre del usuario. Un token de destinatario en un enlace de email va en el fragmento y la página lo limpia. Detalle en [Amenaza → control](../../PLAN_FRONTEND_2026-12-18.md#amenaza--control).
- **Dependencies:** OW-053.
- **Definition of Done:** el README mueve a Implemented lo que ya está en `main`; el registro de la F4 en el plan; la galería revisada por Ricardo.

### OW-055 · Segunda entrega: miembros e invitaciones, audit log y perfil
`feature` · P2 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F5 del [plan del frontend](../../PLAN_FRONTEND_2026-12-18.md): la segunda entrega, también antes de la 1.0.0. Sus pantallas no llevan maquetas propias: se arman con las piezas de la dirección A y se enseñan en una galería de capturas antes del merge. Cubre la API de OW-038 (invitaciones), OW-040 (audit log) y OW-045 (perfil).
- **Objective:** gestionar el equipo de una organización, leer su audit log y editar el perfil desde la interfaz, y dejar la interfaz completa para el despliegue.
- **Tasks:**
  - [x] Miembros e invitaciones: lista de miembros, cambio de rol y baja; invitar, reenviar y revocar; los permisos por rol.
  - [x] `/invitations/accept`, que lee el token del fragmento, limpia la URL y pide iniciar sesión con la cuenta invitada (la única de las cinco páginas de los emails que no es pública).
  - [x] Audit log: lista con cursor y los filtros de la API (`action`, `actorId`, `from` y `to`), visible solo para `OWNER` y `ADMIN`.
  - [x] Perfil: nombre y cambio de contraseña. Como el cambio revoca todas las sesiones, la interfaz lleva al login.
  - [x] E2E (`tester`): invitar y aceptar con una segunda cuenta, cambio de rol, audit log y cambio de contraseña.
  - [x] Galería de capturas, con las piezas de A y sin maquetas propias.
- **Acceptance Criteria:**
  - una invitación llega por email, se acepta con la cuenta invitada y la persona entra con el rol de la invitación;
  - un cambio de rol aparece en el audit log con quien lo hizo y los dos roles;
  - un `MEMBER` no ve el audit log ni invita a un `ADMIN`;
  - tras cambiar la contraseña, la sesión anterior deja de valer y la interfaz pide iniciar sesión;
  - `verify` y `e2e` en verde en Chromium y en WebKit.
- **Testing:**
  - Unitarias (Vitest): `/invitations/accept` con el token en el fragmento y sin sesión, y la visibilidad por rol de las acciones.
  - E2E (Playwright): los casos de arriba, con dos cuentas y Mailpit.
  - Manual: la galería de capturas (claro y oscuro, escritorio e iPhone).
- **Security considerations:** token de la invitación en el fragmento (nunca llega al servidor ni al `Referer`) y aceptación solo con la cuenta invitada, que el servidor comprueba. Los nombres y los `details` del audit log son datos de la API: se muestran por interpolación, sin `innerHTML`.
- **Dependencies:** OW-054 y la API de OW-038, OW-040 y OW-045.
- **Definition of Done:** el README mueve a Implemented la interfaz completa; el registro de la F5 en el plan; la galería revisada por Ricardo. Después sigue la Fase 6 (despliegue), cuyas issues se crean al refinarla.

### OW-056 · Paquete de despliegue: Compose de producción, Caddy, secretos y versión
`devops` `security` · P1 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F1 del [plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md). El hosting se elige más adelante, así que la pila de producción se construye y se prueba en un runner de GitHub: es un Linux con systemd e `iptables` reales, lo que Docker Desktop no da.
- **Objective:** todo lo que hace falta para levantar `staging` y `production` en un servidor Linux con Docker, probado en CI antes de tener servidor.
- **Tasks:**
  - [x] `build-info` en el `pom.xml`: `/actuator/info` da la versión, sin romper el jar reproducible.
  - [x] SMTP con autenticación y STARTTLS obligatorios en `application-deployed.yml`; `compose.zap.yml` los apaga para Mailpit. **Añadido:** `DeploymentGuardrails` impide arrancar `production` sin STARTTLS obligatorio.
  - [x] `deploy/compose.yml`, un proyecto por entorno: imagen por digest, redes `edge` y `data`, IP fija de Caddy, `dns:` explícito, límites de recursos y rotación de logs.
  - [x] `deploy/caddy/`: TLS, HSTS, `/actuator/health/readiness` como única ruta de management y staging cerrado con una clave. El registro de accesos no guarda ni esa clave ni el token de la baja de un clic, que viaja en la URL.
  - [x] `gen-secrets.sh` (genera los secretos de un entorno en el servidor y nunca sobrescribe) e `install.sh` (idempotente).
  - [x] `deploy/test/run.sh` y el workflow `deploy-check`, con `shellcheck` y las comprobaciones de secretos, de proxy y, añadida, de correo (STARTTLS y autenticación).
  - [x] ADR-015 (Compose, Caddy, SSH con comando forzado y copias con age y R2).
- **Acceptance Criteria:**
  - `deploy-check` levanta los dos entornos a la vez detrás de Caddy y los dos quedan listos;
  - con un `X-Forwarded-For` falso, el límite de login sigue contando la IP real;
  - ningún secreto aparece en `docker inspect` ni en el entorno del proceso, y sus ficheros son `0400` del UID 10001;
  - `/actuator/info` y `/actuator/prometheus` no responden a través de Caddy;
  - con el perfil `staging` o `production`, un SMTP sin STARTTLS no recibe ningún email.
- **Testing:**
  - Integración: la versión en `/actuator/info` y el STARTTLS obligatorio.
  - `deploy/test/checks/secrets.sh`, `proxy.sh` y `mail.sh` en `deploy-check`, cada una probada también en rojo rompiendo lo que vigila; el escaneo de ZAP sobre la rama.
- **Security considerations:** T-08 (permisos de la clave JWT en el host). Las claves de cada entorno se generan en el servidor y nunca se copian de `secrets/`. PostgreSQL queda en una red `internal`.
- **Dependencies:** OW-055.
- **Definition of Done:** `docker.md`, `environments.md`, `ci-cd.md` y `versioning.md` al día.

### OW-057 · Firewall de salida (capa 6 de SSRF)
`security` `devops` · P1 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F2 del [plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md). Es la única capa de la [protección SSRF](../security/ssrf-protection.md#capa-6-red-infraestructura) que falta. Si las demás fallaran por un bug, la red debe seguir impidiendo lo peor.
- **Objective:** desde los contenedores de la aplicación no se alcanza la metadata, las redes privadas ni el propio host, aunque se salte la aplicación.
- **Tasks:**
  - [x] `egress-firewall.sh` (`apply`, `check` y `remove`), idempotente: reglas en `DOCKER-USER` para el tráfico reenviado y en `INPUT` para el que va al host, en cadenas propias cargadas de golpe, por interfaz y sin tocar cadenas ajenas. Los rangos son los de `IpRangeClassifier`.
  - [x] Unidad systemd ligada a `docker.service` (`Before=`, `PartOf=` y `RequiredBy=`, y `After=` de ufw, netfilter-persistent, nftables y firewalld), para que las reglas estén antes de que arranque ningún contenedor y vuelvan tras un reinicio. Falla cerrada: si `apply` falla, Docker no arranca.
  - [x] `check` vigila también que `DOCKER-USER` sea la primera regla de `FORWARD`, que las redes de Docker de OpsWatch usen el bridge esperado y que Docker responda; el servicio `app` apaga IPv6 del todo.
  - [x] `deploy/test/checks/egress.sh` en `deploy-check`.
  - [x] **Añadido:** bridges con nombre fijo en `deploy/compose.yml` (`ow-<entorno>-edge` y `ow-<entorno>-data`); `dns:` públicos también en Caddy; `install.sh` recarga systemd si cambió una unidad y avisa de activar el firewall; `run.sh` lo aplica en `up` y lo quita en `down`; `IpRangeClassifier.java` entra en los disparadores de `deploy-check`.
  - [x] **Añadido:** la comprobación horaria de OW-058 (`disk-check.sh`) ejecuta también `egress-firewall.sh check` y avisa si algo quitó las reglas con el servidor en marcha.
  - [x] **Corregido (de OW-056):** el contenedor de PostgreSQL no volvía tras reiniciarse (`find: Permission denied` sobre su directorio de datos, `0700` de `postgres`, sin `DAC_READ_SEARCH`). El primer arranque pasaba porque el volumen vacío es de root. Lo destapó la prueba tras `systemctl restart docker`.
- **Acceptance Criteria:**
  - desde el contenedor de la aplicación no responden `169.254.169.254`, el gateway de su red ni un contenedor de otra red;
  - sí responden internet, PostgreSQL y el DNS;
  - lo mismo después de reiniciar Docker.
- **Testing:** `egress.sh` comprueba antes de aplicar las reglas que cada destino responde (la metadata del runner si la tiene, y si no una simulada en `169.254.169.254`): sin eso, la prueba pasaría aunque las reglas no hicieran nada. Se probó también en rojo: sin una regla de `INPUT` y sin un rango en el script, sin el `Before=` de la unidad, con `WantedBy=` en lugar de `RequiredBy=` (Docker arranca sin reglas), sin la comprobación de la posición en `FORWARD`, sin la de los bridges y sin el sysctl de IPv6. Un contenedor de otra red de Docker lo para Docker mismo (`raw/PREROUTING`) antes de `FORWARD`: la regla de OpsWatch se comprueba con una IP sin contenedor de esa red, con su contador. Sin probar en un servidor real: es la F4.
- **Security considerations:** T-20. Límite aceptado: OpsWatch no puede vigilar sitios de su propio servidor, porque tras el DNAT el destino es una dirección privada.
- **Dependencies:** OW-056.
- **Definition of Done:** `ssrf-protection.md`, T-20 en el threat model y R-05 en el registro de riesgos al día.

### OW-058 · Copias de seguridad cifradas y restauración probada
`devops` `security` · P1 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F2 del [plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md). El [diseño de la base de datos](../database/database-design.md#12-copias-de-seguridad-fase-6) pide una copia diaria cifrada fuera del servidor, 7 diarias y 4 semanales, y una restauración probada.
- **Objective:** poder recuperar la base en otra máquina, y enterarse si una copia deja de hacerse o de servir.
- **Tasks:**
  - [x] `backup.sh`: `pg_dump` en streaming a age para dos destinatarios (el servidor y Ricardo), sin volcado en claro en disco, con un manifiesto cifrado (Flyway, filas por tabla del mismo snapshot, SHA-256 y digest de la imagen) y subida con rclone, comprobada. Retención de 7 diarias, 4 semanales y 5 de `predeploy`. **Añadido:** `install-tools.sh`, que instala age y rclone con la suma fijada.
  - [x] `restore.sh` y `restore-check.sh`: la primera restaura en una base nueva, compara con el manifiesto y solo entonces cambia la base; la segunda restaura la última copia diaria en un PostgreSQL desechable y comprueba el historial de Flyway, los recuentos y que no tenga más de 48 h.
  - [x] Timers de systemd: copia diaria, prueba de restauración semanal y disco por encima del 80 % (`disk-check.sh`), con aviso a un vigilante externo.
  - [x] `deploy/test/checks/backup.sh` en `deploy-check`, con un remoto local en lugar de R2.
- **Acceptance Criteria:**
  - el ciclo copia, subida, descarga y restauración devuelve los mismos datos;
  - el objeto subido no se abre sin una de las dos claves;
  - una copia cortada hace fallar la prueba de restauración y avisa;
  - la retención conserva 7 diarias y 4 semanales.
- **Testing:** `backup.sh` en `deploy-check`, con escrituras durante la copia, cada caso probado también en rojo. La restauración desde R2 en otra máquina se prueba en OW-060.
- **Security considerations:** la copia lleva datos personales y headers cifrados. El token de R2 solo alcanza su bucket. Sin las claves de cifrado, una copia no sirve entera: el paquete de secretos se guarda cifrado fuera del servidor. El RPO es de 24 h.
- **Dependencies:** OW-056.
- **Definition of Done:** `database-design.md`, `docker.md` y R-17 en el registro de riesgos al día.

### OW-059 · CD: release por tag, smoke tests y rollback
`devops` `testing` · P1 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F3 del [plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md). La imagen se promociona y no se reconstruye: la etapa de ejecución corre `apk upgrade`, y un build nuevo en el tag daría una imagen distinta de la que pasó las pruebas.
- **Objective:** un tag `vX.Y.Z` llega a producción sin más paso manual que la aprobación, y un despliegue malo vuelve solo a la versión anterior.
- **Tasks:**
  - [x] `gate.sh` (comando forzado de la clave SSH, una por entorno) y `deploy.sh`: copia previa en producción, espera a que la versión nueva quede lista, comprobación de la versión y vuelta atrás. Más `deploy/ssh/sudoers` y `deploy/ssh/authorized_keys.example`; `install.sh` los copia a `/opt/opswatch/ssh/` y conserva `image.env`, `previous.env` y `deploying.env`; `restore.sh` toma el candado del despliegue.
  - [x] `release.yml`: `resolve` (commit en `main`, `pom.xml`, `ci` en verde y digest de `sha-<7>`), `promote` (`X.Y.Z` y `X.Y` sobre el mismo digest, SBOM CycloneDX y release en borrador), `staging` y `production` con su aprobación. La lógica va en `.github/scripts/` (`resolve.sh`, `promote.sh` y `deploy-ssh.sh`) para poder probarla.
  - [x] `workflow_dispatch` para desplegar un `sha-<7>` de `main` solo en staging.
  - [x] `e2e/smoke/`: interfaz, login, lectura de una organización, cabeceras y rutas de management cerradas. Sin trazas, capturas ni artefactos.
  - [x] `checks/gate.sh`, `checks/deploy.sh`, `checks/promote.sh` y `checks/smoke.sh` en `deploy-check`.
  - [x] **Añadido:** `deploy.sh status` y `deploy.sh rollback`, también a mano en el servidor; los códigos de salida 13 (otra comprobación previa falló) y 21 (no quedó lista y no hay a qué volver, o la anterior no volvió). No estaban en el contrato del plan.
  - [x] **Añadido:** `resolve.sh`, con las comprobaciones de git (`git`), de `ci` (`ci`), de la imagen (`image`) y del hash de `deploy/` (`hash`), y un registro local (`registry:3.1.4`, por digest) que `run.sh up` levanta **solo para las pruebas**, para tener imágenes con digest.
  - [x] **Añadido:** la copia previa de producción se salta solo si no hay datos que copiar, y lo dice: el primer despliegue (el volumen `opswatch-prod_postgres-data` no existe) o PostgreSQL en marcha con la base `opswatch` sin ninguna tabla (la aplicación cayó antes de migrar, y `backup.sh` moriría en el historial de Flyway: cada reintento daría 12). Con cualquier duda (Docker no contesta, PostgreSQL parado o alguna tabla) la copia sigue siendo obligatoria.
  - [x] **Añadido:** cada consulta a Docker lleva un tope de 30 s, para que un demonio colgado no deje a `deploy.sh` con el candado; y una regla única (`resolve_good`) para la versión buena tras un corte, también tras dos cortes seguidos.
  - [x] **Añadido:** tras un 21 sin versión anterior se quita `image.env`, para que el siguiente despliegue no tome por buena una versión que no funcionó; y `previous.env` se escribe antes de quitar `deploying.env`, para que un corte no deje la versión anterior dos versiones atrás.
- **Acceptance Criteria:**
  - una versión que no arranca deja en marcha la anterior y el workflow en rojo;
  - si falla la copia previa, o si `deploy/` instalado no coincide con el del tag, no cambia nada;
  - la clave SSH no da shell, ni reenvía puertos, ni sirve para el otro entorno;
  - la v0.5.0 arranca con la base de la v1.0.0, y también con una migración futura en el historial de Flyway.
- **Testing:**
  - `checks/gate.sh`: un `sshd` real, con el `sudoers` y las líneas de `authorized_keys` del repositorio y el cliente de `release.yml`. Cada rechazo comprueba que `deploy.sh` no llegó a ejecutarse. Se probó también en rojo: un comodín en el `sudoers`, sin `restrict`, una puerta que acepta `status` con una cola y un cliente que no verifica la huella. Valió con `sudo` 1.9 y con `sudo-rs` (Ubuntu 26.04, el de `ubuntu-latest`).
  - `checks/deploy.sh`: la aplicación falsa de `deploy/test/fake-app` (versión buena, mala, que dice otra versión), sin a qué volver (21), `deploy/` distinto, copia previa fallida, el primer despliegue de producción sin base de datos, firewall, imagen y candado, `rollback`, el corte de la conexión (`HUP` y tubería cerrada), un `kill -9` a medias, dos despliegues a la vez y el rollback a la v0.5.0 con una migración futura.
  - `checks/promote.sh`: el digest de `X.Y.Z` y `X.Y` es el de origen; un `X.Y.Z` existente con otro digest falla; relanzar no cambia nada; `X.Y` no retrocede. También en rojo: sin `--prefer-index=false`, moviendo un `X.Y.Z`, sin la comprobación de `main` y sin la del `pom.xml`.
  - `deploy.sh` en un laboratorio (un contenedor con su propio Docker, no está en el repositorio): además de lo anterior, la base vacía en producción, el tope con Docker colgado y la versión buena tras dos cortes seguidos.
  - **Sin probar:** `release.yml` de punta a punta y el SBOM (necesitan un tag y el registro real), y todo lo que es del servidor: el usuario, el `sudoers`, las claves y los environments (OW-060). `actionlint` valida el YAML.
- **Security considerations:** el pipeline no puede cambiar Compose, Caddy ni los scripts del servidor. Los secretos de la aplicación nunca pasan por GitHub. La salida de `deploy.sh` por SSH acaba en registros públicos: solo mensajes propios, y el detalle va a un fichero del servidor. Los environments se crean antes de empujar un tag: GitHub crea solo, y sin protección, el que no exista. T-63.
- **Dependencies:** OW-056 y OW-058.
- **Definition of Done:** `ci-cd.md` y `versioning.md` describen el pipeline real; `docker.md`, el ADR-015 y T-63 en el threat model al día.

### OW-060 · Servidor, dominio, email y runbook
`devops` `documentation` · P1 · Milestone: v1.0.0 — V1 desplegada · **Planned**

- **Context:** F4 del [plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md). El hosting es una VM ARM que ya existe, compartida con otros servicios (Ricardo, 2026-12-28; [ADR-016](../adr/ADR-016-hosting.md)). Es la F2 del [plan del servidor compartido](../../PLAN_SERVIDOR-COMPARTIDO_2026-12-28.md).
- **Objective:** `staging` y `production` en marcha en `opswatch-staging.kovasoftware.dev` y `opswatch.kovasoftware.dev`, con email real, copias y vigilancia externa.
- **Tasks:**
  - [ ] Alta en el servidor, sin tocar lo que ya corre en él: una foto previa de los demás servicios, comparada tras cada paso, y el visto bueno de Ricardo, fuera del horario de uso, para recargar Caddy y aplicar el firewall ([runbook, §2](../devops/runbook.md#2-alta-del-servidor)). Sin reiniciar Docker, Caddy ni el servidor.
  - [ ] DNS sin proxy y Resend con SPF, DKIM y DMARC, con un cupo propio.
  - [ ] Bucket y token de R2; paquete de secretos cifrado fuera del servidor.
  - [x] Environments de GitHub, revisor de `production` y ruleset de los tags `v*` (2026-12-28).
  - [ ] Secretos y variables de los environments.
  - [ ] Monitor externo de la URL pública y avisos de copia, restauración y disco.
  - [x] `docs/devops/runbook.md`: alta, despliegue, rollback, restauración, rotación de claves e incidentes.
  - [ ] El runbook, corregido con lo que pase en el servidor real (sus marcas «Pendiente (OW-060)»).
- **Acceptance Criteria:**
  - los controles de `egress.sh`, repetidos en el servidor, pasan;
  - los demás servicios del servidor responden igual antes y después de cada paso;
  - una copia de R2 se restaura en otra máquina;
  - el rollback funciona en staging;
  - calificación A en un test público de TLS;
  - un email de verificación llega a Gmail con SPF, DKIM y DMARC en `pass`.
- **Testing:** manual, con el resultado anotado en el registro del plan, y el recorrido de la demo desde un iPhone.
- **Security considerations:** T-08, T-20 y T-55 a T-59 se cierran aquí, sobre el servidor real. El repositorio es público: ni IP, ni usuarios, ni rutas de otros servicios en la documentación.
- **Dependencies:** OW-057, OW-058, OW-059, OW-062 y OW-063.
- **Definition of Done:** README con la URL de la demo; threat model y registro de riesgos al día. La release v1.0.0 va en su propia issue.

### OW-061 · Cuentas suspendidas y cierre del registro
`feature` `security` · P1 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** deshabilitar una cuenta le impide entrar, pero sus monitores siguen enviando peticiones, y no hay forma de cerrar el registro. Salió al escribir el [runbook](../devops/runbook.md) (OW-060). Con el registro abierto, ante una queja por abuso solo queda pausar monitores por SQL o parar la aplicación. [Plan](../../PLAN_OW-061_2026-12-28.md).
- **Objective:** el operador detiene los monitores de una cuenta y cierra el registro con una sentencia SQL cada cosa, sin reiniciar.
- **Tasks:**
  - [x] `AccountSuspensions` en `organization`: las cuentas deshabilitadas y las organizaciones sin ningún `OWNER` activo (`UserDirectory.disabledIds` en `identity`).
  - [x] `SuspendedMonitorsJob` en `monitoring`: cada 30 s pausa los monitores programados de unas y otras.
  - [x] `409 business-rule-violation` al reanudar un monitor suspendido y al crear uno en una organización sin `OWNER` activo.
  - [x] La causa de la pausa en `MonitorPaused` y en el audit log, sin actor cuando la hace el sistema.
  - [x] `V16`: `registration_settings`, y `403 registration-closed` en `POST /api/v1/auth/register`.
  - [x] Interfaz: el estado «registro cerrado» y la causa de la pausa en el audit log.
  - [x] Runbook (§7.4, §7.8 y §9) y el resto de la documentación afectada.
  - [x] **Añadido:** el `409` es `business-rule-violation` y no `conflict`: `conflict` es de los duplicados, y la interfaz lo trata así (en el formulario marca el nombre como repetido y en el detalle recarga sin decir nada). La interfaz enseña el `detail` de ese `409` en el detalle y en el formulario del monitor.
  - [x] **Añadido:** también se rechaza a quien hace la petición si su cuenta está deshabilitada, al crear y al reanudar, no solo por el creador del monitor o la organización. Sin eso, una cuenta deshabilitada con un access token vivo podía reanudar el monitor de otra persona y dejarlo en marcha.
  - [x] **Añadido:** el job usa `fixedRate` con una guarda contra solapes, no `fixedDelay`: con hilos virtuales, Spring corre todos los `fixedDelay` en un solo hilo, el del dispatcher del motor, y pausar cientos de monitores habría frenado los checks de todos.
  - [x] **Añadido:** las consultas del job reciben arrays (`= ANY`), no listas `IN`: el driver admite 65 535 parámetros por sentencia, y deshabilitar cuentas en masa no debe poder romper el job.
  - [x] **Añadido:** el `UPDATE users` del runbook sube `version`, y `AccountDisablingIT` lo prueba contra un guardado simultáneo.
  - [x] **Añadido:** los eventos de seguridad `monitor.suspended` (por monitor pausado, sin nombre ni URL) y `auth.register.rejected` (con la IP y sin el email).
- **Acceptance Criteria:**
  - tras deshabilitar una cuenta, ningún check de sus monitores empieza pasado un minuto, y sus incidentes abiertos se resuelven;
  - los monitores de los demás no cambian;
  - un usuario deshabilitado con un access token vivo no consigue dejar un monitor en marcha;
  - con el registro cerrado, la respuesta es la misma para un email nuevo y para uno registrado, y no se crea ninguna cuenta ni sale ningún email;
  - abrir y cerrar el registro no necesita reiniciar.
- **Testing:** integración de la suspensión, del job (con el motor, el incidente y el audit log), del `UPDATE` del runbook contra un guardado simultáneo y del registro cerrado; Vitest de la interfaz.
  - **Sin probar:** nada de esto se ha ejecutado en un servidor real; el `UPDATE` y el job se prueban contra PostgreSQL con Testcontainers.
- **Security considerations:** T-26 y R-09. El `403` se decide antes de mirar el email (T-06). El access token de una cuenta deshabilitada vale hasta 15 minutos, como tras un logout: en ese rato puede editar un monitor ajeno de su organización, pero no crear ni reanudar ninguno. Un cómplice que también es `OWNER` mantiene viva la organización: el operador deshabilita las dos cuentas.
- **Dependencies:** OW-055. No necesita el servidor. Va antes de abrir el registro en producción.
- **Definition of Done:** threat model, registro de riesgos y runbook al día.

### OW-062 · Imagen para arm64 y amd64
`devops` · P1 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F1a del [plan del servidor compartido](../../PLAN_SERVIDOR-COMPARTIDO_2026-12-28.md). El servidor elegido es ARM y la imagen solo se publica para amd64.
- **Objective:** el mismo digest arranca en las dos arquitecturas, y la promoción por tag sigue sin reconstruir nada.
- **Tasks:**
  - [x] `ci.yml`: una construcción por arquitectura (`image-build`), cada una en su runner, con Trivy, UID y tamaño; `image` las reúne y comprueba el índice, y `publish` lo sube a GHCR en los push a `main`.
  - [x] `promote.sh` y `release.yml`: el digest que se promociona es el del índice, y un SBOM por arquitectura.
  - [x] `checks/promote.sh`: el caso con un índice de dos arquitecturas.
  - [x] **Añadido:** `publish-image.sh` sube lo mismo que escaneó Trivy, sin reconstruir, y en cada PR lo prueba contra un registro local.
  - [x] **Añadido:** `publish` va aparte de `image`: el job que corre el código de un PR nunca tiene permiso de escritura en el registro.
  - [x] **Añadido:** `resolve.sh` rechaza una imagen que no tenga las dos arquitecturas, así que no se despliega ninguna anterior a este cambio.
- **Acceptance Criteria:**
  - la imagen de `main` arranca en un runner ARM y en uno x86 con el mismo digest;
  - una vulnerabilidad alta en cualquiera de las dos deja `image` en rojo;
  - `X.Y.Z` y `X.Y` conservan el digest de `sha-<7>`.
- **Testing:** `deploy-check` y los checks del PR. La publicación solo se ve tras el merge.
  - **Sin probar:** los dos SBOM de `release.yml` (necesitan un tag). La aplicación en marcha sobre ARM la prueba `deploy-check` en OW-063.
- **Security considerations:** las dos arquitecturas pasan por el mismo escaneo. El permiso de escritura en el registro sigue solo en los push a `main`.
- **Dependencies:** OW-059.
- **Definition of Done:** `ci-cd.md` y `docker.md` describen la imagen real.

### OW-063 · Despliegue en un servidor compartido
`devops` `security` · P1 · Milestone: v1.0.0 — V1 desplegada · **Hecha**

- **Context:** F1b del [plan del servidor compartido](../../PLAN_SERVIDOR-COMPARTIDO_2026-12-28.md). `deploy/` se escribió para un servidor propio: ocupa los puertos 80 y 443, su firewall puede dejar a Docker sin arrancar e instala herramientas en rutas comunes.
- **Objective:** OpsWatch convive con otros servicios sin poder tumbarlos, y sin perder su firewall de salida.
- **Tasks:**
  - [x] El Caddy del servidor sirve los dos sitios: `deploy/caddy/opswatch.caddy` y `caddy-site.sh`, que valida la configuración entera en una copia (con el usuario de Caddy) antes de instalar, guarda la anterior y recarga, nunca reinicia. Fuera el contenedor de Caddy y `env/caddy.env`.
  - [x] El firewall deja de ser requisito de Docker (`Wants`). `supervise.sh` y su timer arrancan los contenedores solo con las reglas puestas, y los paran a propósito (`stop` y `start`).
  - [x] Topes de CPU, memoria y procesos, y `oom_score_adj` positivo; limpieza de las imágenes propias tras un despliegue bueno.
  - [x] `age` y `rclone` en `/opt/opswatch/tools`, y `install.sh` comprueba todos los requisitos (`jq`, `curl`, `unzip`, `iptables`, Caddy 2.8 y el grupo `caddy`).
  - [x] `deploy-check` en amd64 y arm64, con un Caddy en el sistema y un servicio vecino: `checks/neighbour.sh`, `checks/supervise.sh` y `checks/limits.sh`.
  - [x] ADR-016 (hosting) y ADR-015, runbook, threat model y registro de riesgos al día.
  - [x] **Añadido:** `restart: "no"`, IP fija de la aplicación y el gateway de cada red `edge` como proxy de confianza. El sitio de Caddy pone el `X-Forwarded-For` con una sola IP.
  - [x] **Añadido:** la guarda de la clave de staging vacía: sin fichero o con él vacío, `403` en las tres entradas, y `caddy-site.sh` no instala sin una clave que Caddy pueda leer. El fichero es `0440` de root y del grupo `caddy`.
  - [x] **Añadido:** `deploy.sh` sale con 13 con el entorno parado a propósito, y levanta la base de producción antes de la copia previa si está parada (Docker ya no lo hace).
  - [x] **Añadido:** el smoke usa el Chromium de Playwright en ARM, donde no hay Google Chrome.
- **Acceptance Criteria:**
  - el vecino responde igual durante la instalación, un firewall roto, un reinicio de Docker, un sitio de Caddy no válido y la retirada de OpsWatch;
  - ningún contenedor de OpsWatch corre sin las reglas de salida;
  - sin la clave de staging, o con ella vacía, staging responde `403`;
  - el primer despliegue de staging funciona sin producción.
- **Testing:** `deploy-check` en `ubuntu-latest` y en `ubuntu-22.04-arm`, con cada control probado también en rojo. El rollback a la v0.5.0 solo existe para amd64: en ARM se vuelve a una versión falsa.
  - **Sin probar:** todo lo que es del servidor real, que es OW-060: el Caddy y el firewall con los demás servicios, un reinicio del servidor entero, Let's Encrypt y R2.
- **Security considerations:** T-08, T-20 y R-05, y T-55 a T-59 y R-24 a R-26, nuevos. Compartir servidor es compartir la cuenta que responde por el abuso: riesgo aceptado en el ADR-016, con el registro cerrado al publicar. También se acepta que un proceso del propio servidor, que llega a la aplicación como el Caddy, pueda falsear el `X-Forwarded-For` y entrar a staging sin su clave (T-58). El repositorio es público: nada de los otros servicios en la documentación.
- **Dependencies:** OW-057, OW-058 y OW-059. Va en paralelo con OW-062.
- **Definition of Done:** ADR-016 aceptado; `docker.md`, `runbook.md` y `ssrf-protection.md` describen el paquete real.

### Candidatos para después de la 1.0.0, sin issue

Los huecos de la API que encontraron las maquetas del frontend. Son añadidos compatibles (un endpoint o un valor nuevo), así que no hace falta meterlos antes de la 1.0.0 (decisión de Ricardo del 2026-12-18). Se convierten en issues cuando exista el milestone siguiente: hoy no hay ninguno y el [script de issues](../../scripts/sync-issues.mjs) exige uno.

- Serie de latencia por intervalos.
- `sort=severity` en la lista de monitores: hoy `sort=status` es alfabético ([catálogo de endpoints](../api/endpoints-v1.md)).
- El uptime de cada monitor en la lista.
- El recuento de checks por estado.
