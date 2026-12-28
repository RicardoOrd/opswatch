# OpsWatch

> Nombre provisional.

OpsWatch es una plataforma SaaS para vigilar la disponibilidad de APIs y servicios HTTP. Registra endpoints, los comprueba periódicamente, mide su latencia, detecta caídas y recuperaciones, abre incidentes y avisa a quien corresponda.

Es un proyecto de portafolio de backend con **Java y Spring Boot**. La arquitectura empieza como un **monolito modular** y solo evoluciona hacia servicios independientes cuando las mediciones lo justifican.

---

## Estado actual

**v0.5.0 publicada** (Endurecimiento de seguridad): sobre los incidentes y notificaciones de la v0.4.0, una cuenta no inicia sesión hasta verificar su email, y ni el registro ni el reset de contraseña revelan si un email existe. Los miembros entran por invitación, y un destinatario externo de un canal de email no recibe avisos hasta confirmar su dirección y puede darse de baja desde el propio email. Las acciones sensibles quedan en un audit log; la API limita las peticiones por usuario y el motor, los checks en vuelo por host de destino. En CI se suman CodeQL, un escaneo autenticado con ZAP y la comparación de la especificación OpenAPI, y el threat model está revisado entero. Todavía no hay despliegue: llega con la v1.0.0.

| Qué | Estado |
|---|---|
| Arquitectura, ADR, modelo de dominio, seguridad, estrategia de pruebas, roadmap | **Implemented** (documentación) |
| Repositorio: `main` protegida, milestones, etiquetas, backlog en GitHub Issues | **Implemented** |
| Esqueleto Spring Boot con Java 25 y Maven Wrapper (OW-002) | **Implemented** |
| Módulos, errores, logging, seguridad base, PostgreSQL, Flyway, infraestructura de tests y Docker (OW-003 a OW-009) | **Implemented** |
| CI: build, secretos, imagen y Trivy, con checks obligatorios en `main` (OW-010) | **Implemented** |
| Registro de usuarios (OW-012) | **Implemented** |
| Login con access token JWT RS256 y `GET /api/v1/me` (OW-013) | **Implemented** |
| Refresh token en cookie con rotación, detección de reutilización y logout (OW-014) | **Implemented** |
| Rate limiting de login, registro y refresh, con la IP real solo desde el proxy de confianza (OW-015) | **Implemented** |
| Perfil: editar el nombre y cambiar la contraseña, que cierra todas las sesiones (OW-045) | **Implemented** |
| Organizaciones con `AccessControl`, roles en código, cuota por usuario, `ETag` e `If-Match` (OW-016) | **Implemented** |
| Miembros y roles con la invariante del último `OWNER` (OW-017) | **Implemented** |
| Matriz de autorización endpoint × rol probada en cada build, con test de completitud (OW-018) | **Implemented** |
| Event Publication Registry de Spring Modulith, con archivo y purga (OW-034) | **Implemented** |
| Proyectos con cuota, nombre único y borrado con su organización (OW-019) | **Implemented** |
| `TargetPolicy`: validación SSRF de las URL al guardar, con resolución DNS acotada (OW-020) | **Implemented** |
| Monitores: crear, listar con filtros, resumen por estado y edición, con cuota de 50 por organización (OW-021) | **Implemented** |
| Headers de monitor cifrados con AES-256-GCM y de solo escritura (OW-022) | **Implemented** |
| Pausa, reanudación, borrado y limpieza de monitores al borrar su proyecto (OW-044) | **Implemented** |
| Motor de checks: claim con `SKIP LOCKED` sin duplicados entre instancias, virtual threads con semáforo, cliente HTTP endurecido contra SSRF, registro de resultados y estado del monitor (OW-024 a OW-027) | **Implemented** |
| Historial de checks por cursor y estadísticas de 24 h, 7 d y 30 d: uptime, percentiles y fallos por causa (OW-028) | **Implemented** |
| Retención: purga diaria en lotes de los checks de más de 30 días y de los de monitores borrados, con su estado (OW-029) | **Implemented** |
| Métricas del motor en `/actuator/prometheus` (solo en el puerto de management): lag, duración, claim, checks en vuelo, vencidos, saturación, bloqueos SSRF y retención (OW-030) | **Implemented** |
| Incidentes: apertura y resolución automáticas en la misma transacción que el estado del monitor, con un solo incidente activo por monitor garantizado por la base de datos (OW-032) | **Implemented** |
| Incidentes por la API: listado con filtros, detalle con el timeline y acknowledge serializado con la resolución automática (OW-033) | **Implemented** |
| Canales de notificación (email y webhook) con la configuración cifrada y enmascarada, secreto de firma que se muestra una vez, SSRF en la URL y cuota de 10 por organización (OW-035) | **Implemented** |
| Avisos por email de la apertura y la resolución de cada incidente: entregas fiables tras el commit (sobreviven a un reinicio), reintentos con backoff, prueba de canales limitada a 5 por minuto e historial de entregas (OW-036) | **Implemented** |
| Webhooks firmados con HMAC-SHA256 y marca de tiempo, sin redirects, con la política SSRF en cada envío y un plazo de 5 s; guía de verificación para los receptores (OW-043) | **Implemented** |
| Rechazo de contraseñas comunes al registrarse y al cambiarla: 46 146 de una lista pública de filtraciones, dentro del jar y sin distinguir mayúsculas (OW-039) | **Implemented** |
| Registro sin enumeración: responde `202` exista o no el email, y una cuenta no inicia sesión hasta verificar su email con un token de un solo uso que llega por correo y nunca se guarda en claro (OW-037, v0.5.0 en curso) | **Implemented** |
| Reset de contraseña por email: la petición responde `202` exista o no la cuenta, el token caduca a los 30 minutos y el cambio cierra todas las sesiones (OW-047, v0.5.0 en curso) | **Implemented** |
| Invitaciones a organizaciones: un miembro entra solo si acepta la invitación que le llega por email, que caduca a los 7 días y no revela si el email tiene cuenta; sustituyen al alta directa por email (OW-038, v0.5.0 en curso) | **Implemented** |
| Los canales de email solo envían a direcciones que confirmaron que quieren los avisos o a miembros de la organización con el email verificado; la dirección se guarda cifrada y se busca por una huella con clave (OW-046) | **Implemented** |
| Baja de los destinatarios de los avisos por email: desde el propio email, sin cuenta, con un token para darse de baja y deshacerla y otro, solo de baja, para el clic de `List-Unsubscribe` (RFC 8058); un mensaje por destinatario y las bajas se guardan como lista de supresión (OW-049, v0.5.0 en curso) | **Implemented** |
| Audit log de las acciones sensibles de cada organización (roles y miembros, invitaciones, borrados, pausas, canales y destinatarios): una entrada con quien la hizo, escrita en la transacción de la propia acción, legible por `OWNER` y `ADMIN` por la API y conservada 365 días (OW-040, v0.5.0 en curso) | **Implemented** |
| Rate limiting general de la API: 300 peticiones por minuto por usuario autenticado (`sub` del JWT), en toda petición con JWT válido, además de los límites de cada endpoint; `429 rate-limited` con `Retry-After`, y un evento `api.rate_limited` por ráfaga (OW-041, v0.5.0 en curso) | **Implemented** |
| Límite de concurrencia por host de destino en el motor: 10 checks en vuelo por host y por instancia, con el resto aplazado 5 s dentro de la transacción del claim, y gauge y aviso de concentración de monitores por host (OW-041, v0.5.0 en curso) | **Implemented** |
| Reintento de las publicaciones de eventos: las fallidas se reenvían con esperas crecientes bajo un lock entre instancias, y las que llevan más de 5 minutos en vuelo pasan a fallidas para reintentarse; un arranque ya no reenvía nada (OW-037 y OW-048, v0.5.0 en curso) | **Implemented** |
| Los filtros de fecha `from` y `to` de checks, incidentes y audit log admiten los años 1 a 9999; fuera de ese rango responden `400 invalid-parameter` en lugar de `500` (OW-050, v0.5.0 en curso) | **Implemented** |
| CodeQL en cada PR (Java, `security-extended`, con un modelo propio de `JdbcClient`) y escaneo autenticado de la API con ZAP en CI contra la aplicación levantada con Compose, sin hallazgos altos ni medios en el primer escaneo (OW-042, v0.5.0 en curso) | **Implemented** |
| La especificación OpenAPI versionada en `docs/api/openapi.json`, que un test mantiene igual a la que sirve la aplicación, y su comparación con la rama base del PR: un cambio incompatible falla salvo con la etiqueta `breaking-change` (OW-042, v0.5.0 en curso) | **Implemented** |
| Threat model revisado entero: las 43 amenazas de las fases 0 a 5, cada una con el test o la configuración que prueba su control (OW-042, v0.5.0 en curso) | **Implemented** |
| Interfaz web base (OW-051): la aplicación sirve un Angular desde el propio jar, con el tema claro y oscuro, y una CSP con un nonce distinto en cada respuesta; la API conserva la suya. CodeQL sobre JavaScript y TypeScript, Dependabot `npm` y `npm audit` en CI | **Implemented** |
| Sesión y cuenta en la interfaz (OW-052): registro, verificación del email, login y reset de contraseña; el access token solo en memoria, con el refresh serializado entre pestañas, y un shell con organización, proyecto y tema. Pruebas E2E con Playwright en Chromium y en WebKit (iPhone 15) en cada PR | **Implemented** |
| Pantallas de organizaciones, proyectos y monitores (OW-053): las organizaciones y los proyectos, con alta, edición y borrado y el cambio de los activos desde el shell; los monitores, con la lista filtrable por estado y nombre, el detalle con el gráfico de los últimos 200 checks y las estadísticas, el alta y la edición con los errores de la API por campo (la política SSRF incluida), y pausa, reanudación y borrado con confirmación. Un `VIEWER` no ve las acciones que la API le negaría. Pruebas E2E contra el motor real, en Chromium y en WebKit (iPhone 15) | **Implemented** |
| Pantallas de incidentes y canales (OW-054): los incidentes, con la lista filtrable por estado, proyecto y monitor, el detalle con su timeline y el acknowledge con nota, y el aviso del incidente activo en las páginas de monitores; los canales de email y de webhook, con alta, edición, borrado, activación, prueba, entregas, destinatarios con su estado y el reenvío de las confirmaciones, y el secreto del webhook mostrado una sola vez y rotable; y las páginas públicas para que un destinatario confirme su dirección o se dé de baja desde el enlace del email. Pruebas E2E del recorrido de la demo de punta a punta, en Chromium y en WebKit (iPhone 15) | **Implemented** |
| Pantallas de miembros, audit log y cuenta (OW-055): los miembros con su rol, el cambio de rol, la baja y la salida, con las reglas de la API (el último `OWNER` no se va); las invitaciones, con alta, reenvío y revocación, y la página para aceptarlas desde el email, que pide iniciar sesión con la cuenta invitada y guarda el token solo en memoria; el audit log, con filtros por acción, actor y fechas; y la cuenta, con el nombre y el cambio de contraseña, que cierra todas las sesiones. Un `MEMBER` no invita ni lee el audit log, y un `ADMIN` solo gestiona `MEMBER` y `VIEWER`. Pruebas E2E con dos cuentas reales, en Chromium y en WebKit (iPhone 15) | **Implemented** |
| Paquete de despliegue (OW-056): staging y producción con Docker Compose detrás de Caddy, con los secretos como ficheros generados en el servidor y el SMTP con STARTTLS obligatorio. CI levanta los dos entornos en un runner y los comprueba; todavía no hay ningún servidor | **Implemented** |
| Cuentas suspendidas y cierre del registro (OW-061): deshabilitar una cuenta pausa en menos de un minuto los monitores que creó y los de las organizaciones que se quedan sin `OWNER` activo, y nadie los reanuda mientras siga así; el operador cierra y reabre el registro sin reiniciar la aplicación | **Implemented** |
| Resto de funcionalidades de producto | Planned |

**Qué se hace ahora:** el milestone [v1.0.0 — V1 desplegada](https://github.com/RicardoOrd/opswatch/milestone/7). La interfaz web está completa (OW-051 a OW-055); sigue el despliegue con CD y la V1 pública, según el [plan de la Fase 6](PLAN_FASE-6_2026-12-21.md): el paquete de despliegue está hecho (OW-056) y faltan el firewall de salida, las copias, el CD y el servidor (OW-057 a OW-060). El hosting sigue abierto. Siguientes pasos en el [roadmap](docs/roadmap/roadmap.md#foco-actual).

---

## Qué problema resuelve

Un equipo que opera varias APIs necesita enterarse de que una ha dejado de responder, o responde lento, antes de que se enteren sus usuarios. Además necesita un historial para calcular la disponibilidad y un registro de incidentes que diga cuándo empezó cada uno, quién lo reconoció y cuándo se cerró.

OpsWatch cubre ese ciclo para varias organizaciones, aisladas entre sí.

Ejemplo:

- Organización **CharityLink**
  - Proyecto **Production**: `Authentication API`, `Donations API`, `Payments API`, `Notifications API`
  - Proyecto **Staging**

Cada monitor hace algo como `GET https://api.example.com/health` cada 60 segundos. Cada monitor configura su intervalo, timeout, método HTTP, códigos de estado esperados, headers opcionales y si está activo o pausado.

---

## Características

| Característica | Estado | Fase |
|---|---|---|
| Registro de usuarios, login y access token JWT | **Implemented** | 1 |
| Refresh token con rotación y logout | **Implemented** | 1 |
| Organizaciones con roles por organización (`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`) y control de acceso | **Implemented** | 1 |
| Gestión de miembros y roles, con al menos un `OWNER` siempre | **Implemented** | 1 |
| Proyectos dentro de cada organización | **Implemented** | 2 |
| Monitores HTTP/HTTPS configurables, con headers cifrados, pausa y reanudación | **Implemented** | 2 |
| Motor de health checks periódicos con protección contra SSRF | **Implemented** | 3 |
| Historial de checks, uptime y percentiles de latencia | **Implemented** | 3 |
| Incidentes automáticos con reconocimiento (acknowledge) y resolución | **Implemented** | 4 |
| Notificaciones por email y por webhook firmado con HMAC | **Implemented** | 4 |
| Verificación de email, reset de contraseña, invitaciones, audit log y rate limiting de toda la API | **Implemented** | 5 |
| CodeQL, escaneo de la API con ZAP y comparación del OpenAPI en CI | **Implemented** | 5 |
| Interfaz web: base servida desde el jar, con CSP con nonce y tema claro y oscuro | **Implemented** | Frontend |
| Interfaz web: sesión, páginas de cuenta y navegación, con pruebas E2E en Chromium y WebKit | **Implemented** | Frontend |
| Interfaz web: organizaciones, proyectos y monitores, con el gráfico de checks y los permisos por rol | **Implemented** | Frontend |
| Interfaz web: pantallas de incidentes, canales, miembros y perfil | Planned | Frontend |
| Despliegue público en un VPS con CI/CD | Planned | 6 |
| Métricas en Prometheus, dashboards en Grafana y benchmarks reproducibles | Planned | 7 |
| Actualizaciones en tiempo real y páginas de estado públicas | Planned | 8 |
| Escalado basado en evidencia (cache, rollups, particionado) | Planned, condicionada | 9 |
| Monitoring como servicio independiente | Planned, condicionada a benchmarks | 10 |
| Broker de eventos y servicios de Notifications y Analytics | Planned, condicionada | 11–12 |

**Condicionada** significa que la fase solo se ejecuta si las métricas demuestran que hace falta. Los criterios están en [Evolución de la arquitectura](docs/architecture/evolution.md).

---

## Arquitectura

V1 es un **único backend Spring Boot** sobre **PostgreSQL**. Está dividido en módulos de dominio cuyos límites verifica Spring Modulith en cada build.

```mermaid
flowchart LR
    client["Cliente<br/>(interfaz web, Swagger UI, curl)"]
    subgraph app["opswatch (Spring Boot)"]
        identity
        organization
        monitoring
        incident
        notification
        audit
        egress
        shared
    end
    db[("PostgreSQL")]
    targets["Endpoints monitoreados"]
    client -->|"HTTPS / JSON"| app
    app --> db
    monitoring -->|"health checks vía egress"| targets
```

| Módulo | Responsabilidad |
|---|---|
| `identity` | Usuarios, credenciales, login y tokens |
| `organization` | Organizaciones, membresías, roles, permisos y proyectos |
| `monitoring` | Configuración de monitores, programación y ejecución de checks, historial y uptime |
| `incident` | Ciclo de vida de incidentes |
| `notification` | Canales de notificación y entrega con reintentos |
| `audit` | Audit log: quién hizo cada acción sensible de una organización, escrito en la transacción de la acción y legible por `OWNER` y `ADMIN` |
| `egress` | Cliente HTTP saliente protegido contra SSRF |
| `shared` | Formato de errores, paginación, `Clock` y cifrado de secretos. Sin lógica de negocio |

Más detalle en [Visión general](docs/architecture/overview.md) y [Módulos](docs/architecture/modules.md).

---

## Stack

**Stack actual:** el esqueleto compila y pasa `./mvnw verify` con Java 25 (Temurin 25.0.4), Spring Boot 4.2.1 y Spring Modulith 2.2.0. Arranca contra PostgreSQL 18 con Flyway, todavía sin migraciones. Lo demás de la tabla está planificado.

### V1 (planificado, fases 0 a 6 y el frontend)

| Tecnología | Por qué está | Decisión |
|---|---|---|
| Java 25 (LTS) | Records, sealed types y virtual threads. Desde el JDK 24, un `synchronized` ya no fija el virtual thread a su hilo portador (JEP 491) | [ADR-007](docs/adr/ADR-007-http-client-and-concurrency.md) |
| Spring Boot 4.2.x (4.2.1) | Base de la aplicación. Línea estable con soporte gratuito hasta el 31-12-2027; la 4.1 lo pierde el 31-07-2027 y la 4.0 el 31-12-2026 | — |
| Spring Modulith | Límites de módulo verificados y eventos internos con registro de publicación | [ADR-003](docs/adr/ADR-003-spring-modulith.md) |
| Spring Security + OAuth2 Resource Server | Validación estándar de JWT sin filtros escritos a mano | [ADR-004](docs/adr/ADR-004-security-strategy.md) |
| Spring Data JPA / Hibernate | Persistencia del modelo de dominio | — |
| PostgreSQL 18 | Integridad relacional, índices parciales, `SKIP LOCKED`, BRIN y `uuidv7()` | [ADR-002](docs/adr/ADR-002-postgresql.md) |
| Flyway | Migraciones versionadas | [Migraciones](docs/database/migrations.md) |
| Apache HttpClient 5 | Cliente de los checks: controla la resolución DNS, que es lo que exige la protección contra SSRF | [ADR-007](docs/adr/ADR-007-http-client-and-concurrency.md) |
| JUnit 5, Mockito, AssertJ, Testcontainers, WireMock | Pruebas contra PostgreSQL real y contra endpoints simulados | [Testing](docs/testing/testing-strategy.md) |
| Vitest, Playwright, axe | Pruebas de la interfaz: unitarias, y E2E contra la aplicación real en Chromium y WebKit, con la accesibilidad comprobada en cada página | [Testing](docs/testing/testing-strategy.md#e2e-de-la-interfaz) |
| Docker, Docker Compose | Entorno local y despliegue | [Docker](docs/devops/docker.md) |
| GitHub Actions | CI/CD | [CI/CD](docs/devops/ci-cd.md) |
| springdoc-openapi | Documentación OpenAPI generada desde el código | [Guía de API](docs/api/api-guidelines.md) |
| Angular 22 | Interfaz web, servida por la propia aplicación desde el jar. Implementada entera: la base, la sesión, las páginas de cuenta y las pantallas de organizaciones, proyectos, monitores, incidentes, canales, miembros, audit log y cuenta (OW-051 a OW-055) | [ADR-014](docs/adr/ADR-014-frontend-angular.md) |

### Futuro, condicionado a evidencia (V2 a V5)

Fuera de V1 a propósito. Ninguna de estas piezas entra sin que se cumpla su disparador medible:

| Tecnología | Dónde se decide |
|---|---|
| Prometheus, Grafana, OpenTelemetry | Fase 7 ([observabilidad](docs/devops/observability.md)): entran para medir, sin disparador |
| Redis | [ADR-009](docs/adr/ADR-009-redis.md), propuesto |
| SSE o WebSocket | [ADR-013](docs/adr/ADR-013-realtime-transport.md), propuesto |
| Monitoring como microservicio | [ADR-011](docs/adr/ADR-011-monitoring-extraction.md), propuesto |
| Kafka o RabbitMQ | [ADR-010](docs/adr/ADR-010-event-broker.md), propuesto |
| Servicios de Notifications y Analytics | [ADR-012](docs/adr/ADR-012-notifications-analytics-extraction.md), propuesto |
| Kubernetes, API gateway, TSDB, OpenSearch, service mesh | [Decisiones abiertas](docs/architecture/open-decisions.md) |
| WebFlux | Descartado para V1 en [ADR-007](docs/adr/ADR-007-http-client-and-concurrency.md); se reconsidera solo con benchmarks |

---

## Cómo ejecutarlo

Requisitos: JDK 25, Docker con Compose v2 y Bash (en Windows, Git Bash).

```bash
bash scripts/dev-keys.sh                  # crea .env y las claves de desarrollo en secrets/; no sobrescribe nada
docker compose up -d --wait postgres      # PostgreSQL 18 en 127.0.0.1:5432
./mvnw spring-boot:run -Dspring-boot.run.profiles=local
```

Comprobación:

```bash
curl localhost:8081/actuator/health/readiness   # {"status":"UP"}
curl -i localhost:8080/api/v1/anything           # 401 en application/problem+json, con X-Request-Id
curl -i localhost:8080/api/v1/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"ana@example.com","displayName":"Ana","password":"correct horse battery"}'   # 201; repetido, 409
curl -i localhost:8080/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"ana@example.com","password":"correct horse battery"}'                      # 200 con accessToken
curl -i localhost:8080/api/v1/me -H "Authorization: Bearer <accessToken>"                  # 200
```

Desde el IDE: `OpsWatchApplication` con el perfil `local` y la raíz del repositorio como directorio de trabajo, que es de donde se leen `.env` y `secrets/`.

Si el arranque falla con `Could not resolve placeholder 'jwt-dev-private.pem'`, falta la clave de firma de los access tokens: `bash scripts/dev-keys.sh` la crea en `secrets/`. Con `Could not resolve placeholder 'fingerprint-dev-key'` falta la clave de la huella de los destinatarios de email (OW-046): quien ya tenía `secrets/` corre `dev-keys.sh` otra vez, que crea la que falta y conserva las demás.

Si el arranque falla con `password authentication failed for user "opswatch"`, falta `.env` o su contraseña no es la del volumen, que PostgreSQL fija al crearlo. Para empezar de cero: `docker compose down -v` (**borra los datos locales**).

Tests: `./mvnw test` ejecuta los unitarios, sin Docker. `./mvnw verify` añade los de integración con Testcontainers.

Todo en contenedores, sin JDK en la máquina (después de `bash scripts/dev-keys.sh`):

```bash
docker compose --profile app up -d --build --wait   # PostgreSQL y la aplicación, los dos healthy
docker compose --profile app down                   # parar; down -v borra también los datos
```

---

## Testing

La estrategia pone el peso en tres sitios: tests unitarios de la lógica de dominio (máquina de estados del monitor, reglas de incidentes, clasificación de IP para SSRF, matriz de permisos), tests de integración contra **PostgreSQL real con Testcontainers** (sin H2) y tests de seguridad que prueban el aislamiento entre organizaciones endpoint por endpoint.

Detalle en [Estrategia de testing](docs/testing/testing-strategy.md).

---

## Seguridad

Tres riesgos guían el diseño:

1. **SSRF.** OpsWatch hace peticiones a URLs que escriben los usuarios. Se valida la URL al guardarla y se fija la IP resuelta en el momento de conectar, lo que corta el DNS rebinding. Cada redirect se vuelve a validar y se bloquean los rangos privados, loopback, link-local y los endpoints de metadata de los proveedores cloud. Ver [Protección SSRF](docs/security/ssrf-protection.md).
2. **Aislamiento multi-tenant.** Los roles pertenecen a la membresía, no al usuario. Cada recurso resuelve su organización en el servidor y quien no es miembro recibe `404`. Ver [Modelo de autorización](docs/security/authorization-model.md).
3. **Credenciales.** El access token dura 15 minutos. El refresh token es opaco, rota en cada uso y detecta reutilización. Las contraseñas se guardan con bcrypt y los headers secretos de los monitores se cifran con AES-GCM. Ver [Arquitectura de seguridad](docs/security/security-architecture.md) y [Threat model](docs/security/threat-model.md).

---

## Roadmap

| Fase | Contenido | Versión |
|---|---|---|
| 0 | Fundaciones (Sprint 0) | — |
| 1 | Identity y organizaciones | 0.1.0 |
| 2 | Proyectos y monitores | 0.2.0 |
| 3 | Motor de monitoreo | 0.3.0 |
| 4 | Incidentes y notificaciones | 0.4.0 |
| 5 | Endurecimiento de seguridad | 0.5.0 |
| — | Frontend web, con un ADR para el stack | **1.0.0 (V1)** |
| 6 | Despliegue y CD | **1.0.0 (V1)** |
| 7 | Observabilidad y benchmarks base | V2 |
| 8 | Tiempo real y páginas de estado | V2 |
| 9 | Escalado basado en evidencia | V2 |
| 10 | Extracción de Monitoring (si los datos lo justifican) | V3 |
| 11 | Broker de eventos (si los datos lo justifican) | V4 |
| 12 | Servicios de Notifications y Analytics (si los datos lo justifican) | V5 |

Detalle en [Roadmap](docs/roadmap/roadmap.md).

---

## Arquitectura futura

```text
V1  Monolito modular
 ↓  (métricas del motor, lag de scheduling, carga de la base de datos)
V2  Async + cache + observabilidad
 ↓  (el motor necesita escalar o aislarse, y los benchmarks lo demuestran)
V3  Monitoring extraído como servicio Spring Boot
 ↓  (varios consumidores de eventos, fan-out, replay)
V4  Arquitectura dirigida por eventos
 ↓
V5  Servicios adicionales Spring Boot (Notifications, Analytics)
```

Cada flecha tiene criterios medibles. Si los datos no los cumplen, la siguiente etapa no se ejecuta, y ese resultado también queda documentado. Ver [Evolución](docs/architecture/evolution.md).

---

## Decisiones importantes

| ADR | Decisión | Estado |
|---|---|---|
| [001](docs/adr/ADR-001-modular-monolith.md) | Monolito modular para V1 | Aceptado |
| [002](docs/adr/ADR-002-postgresql.md) | PostgreSQL como base de datos principal | Aceptado |
| [003](docs/adr/ADR-003-spring-modulith.md) | Spring Modulith para los límites de módulo | Aceptado |
| [004](docs/adr/ADR-004-security-strategy.md) | JWT de corta duración, refresh token opaco rotado y RBAC por organización | Aceptado |
| [005](docs/adr/ADR-005-internal-events.md) | Eventos internos: síncronos para invariantes, asíncronos para efectos | Aceptado |
| [006](docs/adr/ADR-006-check-scheduling.md) | Programación de checks sobre PostgreSQL con `SKIP LOCKED` | Aceptado |
| [007](docs/adr/ADR-007-http-client-and-concurrency.md) | Apache HttpClient 5 bloqueante sobre virtual threads | Aceptado |
| [008](docs/adr/ADR-008-check-results-storage.md) | Resultados de checks en una sola tabla con retención | Aceptado |
| [009](docs/adr/ADR-009-redis.md) | Redis | Propuesto, no adoptado |
| [010](docs/adr/ADR-010-event-broker.md) | Kafka frente a RabbitMQ | Propuesto |
| [011](docs/adr/ADR-011-monitoring-extraction.md) | Extracción de Monitoring | Propuesto |
| [012](docs/adr/ADR-012-notifications-analytics-extraction.md) | Extracción de Notifications y Analytics | Propuesto |
| [013](docs/adr/ADR-013-realtime-transport.md) | SSE frente a WebSocket | Propuesto |
| [014](docs/adr/ADR-014-frontend-angular.md) | Interfaz web en Angular, servida por la aplicación | Aceptado |

---

## Documentación

El índice completo, con un orden de lectura sugerido, está en [docs/README.md](docs/README.md).

## Capturas

Pendientes. Se añadirán cuando existan dashboards (Fase 7) o interfaz (antes de la 1.0.0).

## Licencia

Por definir.

## Autor

Ricardo · [@RicardoOrd](https://github.com/RicardoOrd)
