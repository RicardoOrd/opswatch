# Módulos

Estado: diseño inicial · Última revisión: 2026-12-28 · Decisiones: [ADR-001](../adr/ADR-001-modular-monolith.md), [ADR-003](../adr/ADR-003-spring-modulith.md)

## 1. Criterios para definir un módulo

Un paquete de primer nivel se convierte en módulo si cumple todo lo siguiente:

1. **Tiene lenguaje propio.** "Check", "umbral de fallos" e "intervalo" pertenecen a `monitoring`. "Acknowledge" y "resolución" pertenecen a `incident`.
2. **Es dueño de sus datos.** Solo ese módulo escribe sus tablas.
3. **Cambia por razones propias.** Una mejora en las notificaciones no debería tocar el motor de checks.
4. **Tiene sentido como candidato a servicio.** No hace falta que se extraiga nunca, pero sus límites no deberían impedirlo.

## 2. De la lista original a la propuesta

| Propuesta original | Decisión | Por qué |
|---|---|---|
| `auth` + `users` | **Unidos en `identity`** | La autenticación sin el usuario no tiene datos propios y el usuario sin la autenticación apenas tiene comportamiento. Separarlos crearía una dependencia circular (el login necesita al usuario; el alta necesita el hash de la contraseña) o un módulo vacío |
| `organization` + `project` | **Unidos en `organization`** | El proyecto es una unidad de agrupación dentro de la jerarquía de tenancy (organización → proyecto). Su única regla de negocio seria es la autorización, que ya vive en `organization`. Como módulo aparte solo añadiría una arista de dependencia y un CRUD. Se separará si el proyecto gana comportamiento propio, por ejemplo entornos o configuración por proyecto |
| `monitoring` | Se mantiene | Es el núcleo y el primer candidato a extracción |
| `incident` | Se mantiene | Tiene ciclo de vida, reglas y consumidores propios |
| `notification` | Se mantiene | Integra con sistemas externos, tiene reintentos y es candidato a servicio |
| `shared` | **Se mantiene, restringido** | Solo contiene infraestructura técnica transversal sin reglas de negocio (ver sección 8) |
| — | **Nuevo: `egress`** | La protección SSRF es código crítico que usan dos módulos: `monitoring` para los checks y `notification` para los webhooks. Tenerlo en un solo sitio significa probarlo una vez y auditarlo una vez. Dentro de `monitoring` obligaría a `notification` a depender del motor de checks |
| — | **Nuevo: `audit`** (OW-040) | Quién hizo qué en una organización es un dato con reglas propias: se escribe en la transacción de cada acción, no se edita, se lee solo con un permiso propio y caduca a los 365 días. Repartirlo entre los módulos que actúan dejaría tres formatos y tres purgas. Como módulo aparte, ninguno depende de él: quitarlo solo hace perder el registro |

Resultado: **ocho módulos**: `shared`, `egress`, `identity`, `organization`, `monitoring`, `incident`, `notification` y `audit`.

## 3. Responsabilidades

### `identity`

- **Es dueño de:** `users`, `refresh_tokens` y `registration_settings` (el interruptor del registro, OW-061).
- **Hace:** registro (que consulta el interruptor antes de mirar el email o la contraseña), login, emisión y validación de JWT, refresh token con rotación, logout, perfil del usuario actual, rate limiting de autenticación y la configuración de Spring Security (`SecurityFilterChain`).
- **API pública:** `UserDirectory` (buscar usuario por id o email, resumen de usuario y `verifiedEmailOf`: el email de una cuenta activa que lo verificó, para decidir sobre algo que exige que el email sea suyo, como aceptar una invitación, OW-038, y `verifiedEmailsOf`: lo mismo para varias cuentas en una sola consulta, OW-046, y `disabledIds`: los ids de todas las cuentas `DISABLED` en una consulta que no carga entidades, para los módulos que detienen lo que esas cuentas tienen en marcha, OW-061).
- **Publica:** nada en V1.
- **Escucha:** nada.

### `organization`

- **Es dueño de:** `organizations`, `memberships`, `projects` e `invitations`.
- **Hace:** CRUD de organizaciones y proyectos, gestión de miembros y roles, invitaciones (crear, reenviar, revocar y aceptar: la única forma de sumar miembros, OW-038), invariante del último `OWNER` y **decisiones de autorización**.
- **API pública:** `AccessControl` (¿puede el usuario U ejercer el permiso P en la organización O o en el proyecto X?), `ProjectDirectory` (bloquear un proyecto no borrado mientras se le añade un monitor), `OrganizationDirectory` (`verifiedMemberEmails`: los emails de los miembros con la cuenta activa y el email verificado, y `nameOf`: el nombre de una organización no borrada; OW-046), los enums `Role` y `Permission`, y `AccountSuspensions` (OW-061): `current()` devuelve una `Suspensions` con las cuentas deshabilitadas y las organizaciones que se quedaron sin ningún `OWNER` activo, y `covers(organizationId, createdBy)` dice si algo de esa organización creado por esa cuenta está suspendido. Se calcula en cada llamada y no se guarda: reactivar una cuenta o sumar un `OWNER` levanta la suspensión al momento, y sin cuentas deshabilitadas, que es lo normal, es una sola consulta. Pasa por `organization` y no por `monitoring` porque solo ella conoce las membresías.
- **Publica:** `ProjectDeleted`, `OrganizationDeleted` e `InvitationEmailRequested`, y los de las acciones sensibles que escucha `audit` (OW-040): `OrganizationRenamed`, `InvitationCreated`, `InvitationRevoked`, `MemberJoined`, `MemberRoleChanged` y `MemberRemoved`. `OrganizationDeleted` y `ProjectDeleted` llevan además quién borró y, el segundo, el nombre y la causa ([eventos](events.md)).
- **Escucha:** `InvitationEmailRequested`, su propio evento: el listener (`InvitationEmailListener`) genera el token, guarda su hash y envía el email después del commit, fuera de toda transacción. Pasar por un evento y no llamar al envío desde el servicio mantiene el SMTP fuera de la transacción que bloquea la organización, y deja el reintento al registro de publicaciones ([eventos](events.md)).
- **Usa:** `UserDirectory` de `identity` (también `disabledIds`, para `AccountSuspensions`), `shared.mail` para enviar y `shared.token` para generar y resumir los tokens.
- **Por qué `OrganizationDirectory`:** `notification` necesita saber qué direcciones son de miembros verificados para decidir a quién envía, y `identity` no está entre sus dependencias permitidas. La pregunta pasa por `organization`, que sí conoce a los miembros y se apoya en `UserDirectory.verifiedEmailsOf` para resolver sus cuentas con una sola consulta, en lugar de una por miembro.

### `monitoring`

- **Es dueño de:** `monitors`, `monitor_state` y `monitor_checks`.
- **Hace:** CRUD de monitores, pausa y reanudación, programación de checks, ejecución, evaluación del resultado, máquina de estados del monitor, historial, uptime y percentiles, y retención de checks.
- **API pública:** `MonitorDirectory` (resúmenes de monitores para otros módulos) y los eventos.
- **Publica:** `MonitorWentDown`, `MonitorRecovered`, `MonitorPaused`, `MonitorResumed` y `MonitorDeleted`. `MonitorPaused` lleva la causa (`REQUEST` o `ACCOUNT_DISABLED`) y `pausedBy` nulo cuando pausa el sistema (OW-061). `MonitorResumed` solo lo escucha `audit`; `MonitorDeleted` lleva el nombre y la causa para el audit log (OW-040).
- **Escucha:** `ProjectDeleted`.
- **Usa:** `AccountSuspensions` de `organization` (OW-061), para pausar los monitores suspendidos (`SuspendedMonitorsJob`) y para rechazar crear o reanudar uno. **No gana dependencias:** ya dependía de `organization`, y `organization` de `identity`, así que cada módulo lee solo sus tablas y `monitoring` nunca llega a `UserDirectory`.

### `incident`

- **Es dueño de:** `incidents` e `incident_timeline`.
- **Hace:** abre y resuelve incidentes a partir de los eventos del monitor, acknowledge, timeline y consultas.
- **API pública:** `IncidentDirectory` (un incidente por id como `IncidentSummary`, para que `notification` componga sus avisos, OW-036) y los eventos.
- **Publica:** `IncidentOpened`, `IncidentAcknowledged` e `IncidentResolved`.
- **Escucha:** `MonitorWentDown`, `MonitorRecovered`, `MonitorPaused` y `MonitorDeleted`.
- **Usa:** `AccessControl` de `organization` y `UserDirectory` de `identity`.

### `notification`

- **Es dueño de:** `notification_channels`, `notification_deliveries`, `recipient_confirmations` y `channel_recipients`.
- **Hace:** CRUD de canales (email y webhook), creación de entregas a partir de eventos de incidentes, envío con reintentos y backoff, firma HMAC de webhooks y la confirmación de los destinatarios de los canales de email (OW-046): pedirla, enviarla, confirmarla, purgar las que nadie usa y decidir, antes de cada envío, a qué direcciones se puede enviar; y su baja (OW-049): los tokens `ous_` y `ouc_` (`UnsubscribeTokens`), `OPTED_OUT` y un mensaje por destinatario.
- **Publica:** `RecipientConfirmationRequested`, interno: no es API de otros módulos. Y, solo para `audit` (OW-040): `ChannelCreated`, `ChannelUpdated`, `ChannelDeleted`, `ChannelSecretRotated`, `RecipientConfirmed`, `RecipientOptedOut` y `RecipientOptedIn`. `ChannelDeleted` lo publica también `ChannelCleanupListener`, un evento por cada canal que borra con su proyecto o su organización.
- **Escucha:** `IncidentOpened` e `IncidentResolved`, y `RecipientConfirmationRequested`, su propio evento: el listener (`RecipientConfirmationListener`) genera el token, guarda su hash y envía el email después del commit, fuera de toda transacción ([eventos](events.md)).
- **Usa:** `AccessControl`, `ProjectDirectory` y `OrganizationDirectory` de `organization`, `TargetPolicy` de `egress`, `IncidentDirectory` de `incident`, y de `shared`, `shared.mail` para enviar, `shared.crypto.Fingerprints` para buscar direcciones sin descifrarlas y `shared.ratelimit.ClientAddressKey` para el límite por IP de `confirm`.

### `audit`

- **Es dueño de:** `audit_log_entries`.
- **Hace:** deja una entrada por cada acción sensible de una organización (quién, qué, sobre qué y cuándo), la sirve a quien tiene `AUDIT_READ` (`OWNER` y `ADMIN`) y purga las de más de 365 días (OW-040). El catálogo de acciones es cerrado y está en Java (`AuditAction`): una acción nueva no necesita migración. Los `details` de cada una son un record propio, de modo que ninguna URL, secreto, dirección de email ni token puede llegar a la tabla.
- **API pública:** ninguna. Nadie depende de `audit`, y solo se llega a él por `GET /api/v1/organizations/{orgId}/audit-log` ([endpoints](../api/endpoints-v1.md#audit-log-audit)).
- **Publica:** nada.
- **Escucha:** los eventos de las acciones sensibles de `organization`, `monitoring` y `notification` (la lista y el motivo, en [eventos](events.md#audit-el-audit-log-ow-040)). Lo hace `AuditEventsListener` con `@EventListener` síncrono y `@Transactional(MANDATORY)`, **no** con `@ApplicationModuleListener`: la entrada se escribe en la transacción de la acción. Si la acción se revierte, la entrada también, y si la entrada no se puede escribir, la acción falla (fail-closed). Con `MANDATORY`, un evento publicado fuera de una transacción hace fallar la acción en lugar de dejar una entrada que no es atómica con ella.
- **Usa:** `AccessControl` de `organization` (`AUDIT_READ`), `UserDirectory` de `identity` (el nombre de quien hizo cada acción, en lote para toda la página, como `incident`) y de `shared`, `IdGenerator`, `RequestIdFilter` y el cursor `(instante, id)` de la paginación.
- **Sin FK:** `audit_log_entries` no referencia `organizations` ni `users`. La entrada sobrevive a la organización, que se borra de forma lógica, hasta la purga, y no pierde quién actuó si algún día se borran cuentas ([por qué](../database/database-design.md#sin-clave-foránea-a-propósito-audit_log_entries)).

### `egress`

- **Es dueño de:** nada persistente.
- **Hace:** valida URLs de destino (`TargetPolicy`), clasifica IP, resuelve DNS con filtrado y fijación de la IP (`GuardedDnsResolver`), construye clientes HTTP salientes endurecidos y valida redirects.
- **API pública:** `TargetPolicy` con `TargetKind` (OW-020), `HeaderPolicy` con `RequestHeader` y `HeaderViolation` (OW-022), `EgressHttpClients` con `EgressClientSettings`, y `BlockedTargetException` (OW-024).
- Detalle en [Protección SSRF](../security/ssrf-protection.md).

### `shared`

- **Es dueño de:** nada persistente.
- **Contiene:** excepciones base y su traducción a Problem Details, `RequestIdFilter`, DTOs de paginación, `CurrentUser`, el bean `Clock`, `SecretCipher` (AES-GCM), `Fingerprints` (HMAC-SHA256 con clave propia, para buscar por un valor que se guarda cifrado: lo usa `notification` con las direcciones de los destinatarios, OW-046), los advisory locks de PostgreSQL con el registro único de sus espacios (`AdvisoryLocks`, `LockSpace`), el limitador de peticiones por clave (`KeyedRateLimiter`, que usan la autenticación y la prueba de canales) y `ClientAddressKey`, la clave por IP de esos límites (IPv4 tal cual, IPv6 por prefijo `/64`; la usan `identity` y `notification`, OW-046), el transporte de email (`shared.mail`: `MailTransport`, `MailMessage`, `MailProperties` y el ayudante de plantillas `MailTemplateEngines`, OW-037), los tokens opacos de un solo uso (`shared.token.OpaqueTokens`: generación, SHA-256 y forma; los usan `identity` para los de cuenta y `organization` para las invitaciones, OW-038) y el mantenimiento del registro de eventos (purga del archivo, gauge de pendientes y reintento de las publicaciones fallidas), que sirve a todos los módulos con listeners asíncronos.

## 4. Reglas de dependencia

```mermaid
flowchart BT
    shared
    egress --> shared
    identity --> shared
    organization --> identity
    organization --> shared
    monitoring --> organization
    monitoring --> egress
    monitoring --> shared
    incident --> monitoring
    incident --> organization
    incident --> identity
    incident --> shared
    notification --> incident
    notification --> organization
    notification --> egress
    notification --> shared
    audit --> organization
    audit --> monitoring
    audit --> notification
    audit --> identity
    audit --> shared
```

| Módulo | Puede depender de | No puede depender de |
|---|---|---|
| `shared` | — | ningún módulo |
| `egress` | `shared` | ningún módulo de negocio |
| `identity` | `shared` | `organization`, `monitoring`, `incident`, `notification`, `audit` |
| `organization` | `identity`, `shared` | `monitoring`, `incident`, `notification`, `audit` |
| `monitoring` | `organization`, `egress`, `shared` | `incident`, `notification`, `identity`, `audit` |
| `incident` | `monitoring`, `organization`, `identity` (solo `UserDirectory`), `shared` | `notification`, `audit` |
| `notification` | `incident`, `organization`, `egress`, `shared` | `monitoring`, `identity`, `audit` |
| `audit` | `organization`, `monitoring`, `notification`, `identity`, `shared` | `incident`, `egress` |

Consecuencias que importan:

- **`monitoring` no conoce a `incident` ni a `notification`.** Anuncia lo que pasa con eventos. Eso evita el acoplamiento `MonitoringService → IncidentRepository` y deja a `monitoring` listo para extraerse.
- **`organization` no conoce a `monitoring`.** Cuando se borra un proyecto, publica `ProjectDeleted` y `monitoring` reacciona.
- **Nadie lee las tablas de otro módulo.** Si `incident` necesita el nombre de un monitor, lo recibe en el evento o lo pide a `MonitorDirectory`.
- **El usuario actual no exige depender de `identity`.** `CurrentUser` vive en `shared` y solo lee el `sub` del JWT del `SecurityContext`.
- **Nadie depende de `audit`; él depende de los que auditan.** Es el único módulo que escucha a otros tres a la vez, y por eso los eventos viajan en la dirección contraria a la de la dependencia: `organization`, `monitoring` y `notification` publican lo que pasó y no saben quién lo registra. Quitar `audit` no cambia el comportamiento de ninguna acción, solo deja de haber registro.
- **`incident` lee nombres de `identity`** con `UserDirectory`, para mostrar quién hizo cada cosa en el timeline de un incidente (OW-033, decisión de Ricardo del 2026-10-05). Solo lectura, como `organization`. Pasar por `organization` dejaría sin nombre a quien ya no es miembro, y el timeline es historial.

## 5. Estructura interna de un módulo

La regla es **separar solo lo que aporta**. No se aplica Clean ni Hexagonal Architecture de forma dogmática:

- No hay puertos y adaptadores para JPA. Las entidades JPA **son** el modelo de dominio, con cuidado: constructores que validan invariantes, sin setters públicos innecesarios y comportamiento dentro de la entidad. Duplicar cada entidad en un modelo "puro" más un mapeo a JPA cuesta mucho y en este proyecto no compra nada.
- Sí hay una interfaz donde el dominio habla con algo **externo e inestable**: el cliente HTTP de los checks (`HttpMonitorClient`). Esa frontera se justifica porque permite probar la lógica sin red y cambiar la implementación (ver [ADR-007](../adr/ADR-007-http-client-and-concurrency.md)).

Estructura de referencia:

```text
src/main/java/io/github/ricardoord/opswatch/
├── OpsWatchApplication.java
├── shared/                          (módulo abierto)
│   ├── error/        DomainException, NotFoundException, ConflictException, ProblemDetailsHandler
│   ├── web/          RequestIdFilter, PageResponse, PageQuery, CursorPage, CursorQuery, Keyset, KeysetQuery (cursor por instante e id, OW-040)
│   ├── security/     CurrentUser, CurrentUserArgumentResolver, EmailHash
│   ├── token/        OpaqueTokens (token con prefijo, SHA-256 y comprobación de forma, OW-038)
│   ├── crypto/       SecretCipher (AES-256-GCM con key id), Fingerprints y FingerprintProperties (HMAC-SHA256 con clave propia, OW-046)
│   ├── events/       EventPublicationPurgeJob, IncompleteEventPublicationsMonitor, EventPublicationRetryJob
│   ├── mail/         MailTransport, MailMessage, MailProperties, MailSendException (transporte SMTP, OW-037)
│   ├── lock/         AdvisoryLocks, LockSpace (un número por espacio, nunca repetido)
│   ├── ratelimit/    KeyedRateLimiter, RateLimit (límites en memoria por clave, OW-036), ClientAddressKey (clave por IP, OW-046)
│   └── time/         ClockConfiguration
├── egress/
│   ├── TargetPolicy.java, TargetKind.java ← API pública
│   ├── HeaderPolicy.java, RequestHeader.java, HeaderViolation.java ← API pública (capa 4)
│   ├── EgressHttpClients.java, EgressClientSettings.java ← API pública (cliente saliente)
│   ├── BlockedTargetException.java       ← API pública
│   └── internal/     TargetUrlParser, IpRangeClassifier, HostResolver, GuardedDnsResolver, RedirectValidator
├── identity/
│   ├── UserDirectory.java, UserSummary.java          ← API pública (UserDirectory incluye verifiedEmailOf, verifiedEmailsOf y disabledIds)
│   ├── domain/       User, RefreshToken, UserRepository, RefreshTokenRepository
│   ├── application/  RegistrationService, RegistrationSwitch, RegistrationClosedException, AuthenticationService, RefreshTokenService
│   ├── security/     SecurityConfiguration, JwtConfiguration, AuthRateLimiter
│   └── web/          AuthController, MeController, DTOs
├── organization/
│   ├── AccessControl.java, Permission.java, Role.java  ← API pública
│   ├── ProjectDirectory.java, ProjectRef.java           ← API pública
│   ├── OrganizationDirectory.java                       ← API pública (OW-046; DefaultOrganizationDirectory en application)
│   ├── AccountSuspensions.java, Suspensions.java        ← API pública (OW-061; DefaultAccountSuspensions en application)
│   ├── ProjectDeleted.java, OrganizationDeleted.java,
│   │   InvitationEmailRequested.java                    ← eventos publicados
│   ├── OrganizationRenamed.java, InvitationCreated.java, InvitationRevoked.java,
│   │   MemberJoined.java, MemberRoleChanged.java, MemberRemoved.java   ← eventos publicados (los escucha audit, OW-040)
│   ├── domain/       Organization, Membership, Invitation, Project, repositorios (InvitationRepository, con JDBC)
│   ├── application/  OrganizationService, MembershipService, InvitationService, ProjectService, DefaultAccessControl,
│   │                 InvitationEmailListener, InvitationEmails, InvitationPurgeJob
│   └── web/          OrganizationController, MemberController, InvitationController, ProjectController, DTOs
├── monitoring/
│   ├── MonitorWentDown.java, MonitorRecovered.java,
│   │   MonitorPaused.java, MonitorResumed.java,
│   │   MonitorDeleted.java                              ← eventos publicados
│   ├── FailureReason.java                               ← tipo de la firma de MonitorWentDown
│   ├── MonitorDirectory.java, MonitorSummary.java       ← API pública
│   ├── domain/       Monitor, MonitorState, MonitorStatus, MonitorSettings, MonitorSnapshot,
│   │                 CheckStatus, CheckOutcome, StateTransition, StateChange,
│   │                 repositorios (MonitorCheckRepository, con JDBC)
│   ├── application/  MonitorService, MonitorAccess, CheckResultRecorder, MonitorStatsQueries, CheckRetentionJob,
│   │                 SuspendedMonitorsJob
│   ├── engine/       CheckDispatcher, CheckClaimer, ClaimedCheck, OverdueChecks, EngineMetrics, HttpMonitorClient,
│   │                 ProbeRequest, HttpObservation, CheckEvaluator, MonitoringEngineProperties
│   │   └── http/     ApacheHttpMonitorClient, Deadline, Redirects, Failures
│   └── web/          MonitorController, CheckController, DTOs
├── incident/
│   ├── IncidentOpened.java, IncidentAcknowledged.java,
│   │   IncidentResolved.java, Resolution.java           ← eventos publicados
│   ├── IncidentDirectory.java, IncidentSummary.java     ← API pública
│   ├── domain/       Incident, IncidentStatus, NewIncident, TimelineEntryType, repositorios
│   ├── application/  IncidentLifecycle, IncidentService, MonitorEventsListener, IncidentMetrics,
│   │                 DefaultIncidentDirectory
│   └── web/          IncidentController, DTOs
├── notification/
│   ├── ChannelCreated.java, ChannelUpdated.java, ChannelDeleted.java, ChannelSecretRotated.java,
│   │   RecipientConfirmed.java, RecipientOptedOut.java, RecipientOptedIn.java   ← eventos publicados (los escucha audit, OW-040)
│   ├── domain/       NotificationChannel, NotificationDelivery, RecipientConfirmation, ConfirmationStatus,
│   │                 DeliveryQueue (JDBC), repositorios (RecipientConfirmationRepository, con JDBC)
│   ├── application/  ChannelService, ChannelConfigs, ChannelCleanupListener, IncidentEventsListener,
│   │                 DeliveryService, DeliveryRetentionJob, DeliveryProperties, RecipientConfirmations,
│   │                 RecipientConfirmationRequested, RecipientConfirmationListener, RecipientConfirmationEmails,
│   │                 RecipientConfirmationPurgeJob, RecipientProperties
│   ├── delivery/     DeliveryWorker, ChannelSender, EmailSender, EmailTemplates, WebhookSender, WebhookSigner,
│   │                 WebhookPayloads, SendDeadline
│   └── web/          ChannelController, RecipientConfirmationController, DTOs
└── audit/                                               (OW-040; sin API pública: nadie depende de él)
    ├── domain/       AuditAction (el catálogo), AuditLogEntry, AuditLogRepository (JDBC: solo INSERT, la página y la purga)
    ├── application/  AuditEventsListener, AuditDetails, AuditLogQueries, AuditLogItem, AuditLogRetentionJob, AuditLogRetentionProperties
    └── web/          AuditLogController y su respuesta
```

Convenciones:

| Subpaquete | Qué contiene | Regla |
|---|---|---|
| raíz del módulo | API pública: interfaces de consulta, eventos y tipos que aparecen en sus firmas | Lo único visible para otros módulos |
| `domain` | Entidades, value objects, enums, reglas puras y repositorios Spring Data | Sin dependencias de `web`. La lógica pura (evaluación de checks, transiciones) no depende de Spring |
| `application` | Casos de uso, transacciones, autorización y listeners de eventos | `@Transactional` vive aquí, nunca en controladores |
| `web` | Controladores REST, DTOs de request y response, mapeo | No expone entidades. No contiene lógica de negocio |
| técnicos (`engine`, `delivery`, `security`, `internal`) | Infraestructura específica del módulo | Solo cuando el módulo la necesita |

¿Por qué `web` y no `api`? Porque en Spring Modulith "API del módulo" significa los tipos que expone a otros módulos. Llamar `api` a los controladores confundiría las dos cosas.

## 6. Spring Modulith

### Declaración de dependencias permitidas

Cada módulo declara sus dependencias en `package-info.java`. Así la regla vive en el código y no solo en este documento:

```java
@ApplicationModule(
        displayName = "Monitoring",
        allowedDependencies = {"organization", "egress", "shared"})
package io.github.ricardoord.opswatch.monitoring;

import org.springframework.modulith.ApplicationModule;
```

`shared` se declara como módulo abierto para que sus subpaquetes sean visibles:

```java
@ApplicationModule(type = ApplicationModule.Type.OPEN)
package io.github.ricardoord.opswatch.shared;
```

### Verificación en cada build

```java
class ModularityTests {

    static final ApplicationModules modules = ApplicationModules.of(OpsWatchApplication.class);

    @Test
    void verifiesModularStructure() {
        // Falla si hay ciclos, accesos a tipos internos o dependencias no declaradas
        modules.verify();
    }

    @Test
    void writesDocumentation() {
        new Documenter(modules)
                .writeModulesAsPlantUml()
                .writeIndividualModulesAsPlantUml()
                .writeModuleCanvases();
    }
}
```

- `verify()` corre en cada PR. Una dependencia no declarada o un acceso a `monitoring.domain` desde `incident` rompen el build.
- La documentación generada (PlantUML y canvases) se publica como artefacto del pipeline. No se versiona en Git para que no quede desactualizada.

### Tests por módulo

`@ApplicationModuleTest` arranca solo el módulo bajo prueba. Las dependencias de otros módulos se sustituyen con `@MockitoBean`. La API `Scenario` prueba flujos de eventos:

```java
@ApplicationModuleTest
class IncidentModuleTests {

    @Test
    void opensIncidentWhenMonitorGoesDown(Scenario scenario) {
        var event = MonitorEvents.wentDown(monitorId, organizationId, projectId);

        scenario.publish(event)
                .andWaitForEventOfType(IncidentOpened.class)
                .matching(opened -> opened.monitorId().equals(monitorId))
                .toArriveAndVerify(opened ->
                        assertThat(incidents.findActiveByMonitorId(monitorId)).isPresent());
    }
}
```

### Registro de publicación de eventos

Los listeners asíncronos (`@ApplicationModuleListener`) usan el Event Publication Registry de Spring Modulith: cada publicación se guarda en la tabla `event_publication` dentro de la misma transacción que la produce y se marca como completada cuando el listener termina. Si la aplicación cae antes, la publicación queda pendiente y se reintenta. Detalle en [Eventos internos](events.md).

## 7. Comunicación entre módulos

| Necesidad | Mecanismo | Ejemplo |
|---|---|---|
| Consultar datos de otro módulo en el momento | Llamada síncrona a una interfaz pública | `incident` pide nombres de monitores a `MonitorDirectory`. `monitoring` pregunta a `AccessControl` |
| Reaccionar a algo que ocurrió en otro módulo | Evento | `MonitorWentDown` → `incident` abre un incidente |
| Mantener una invariante entre dos módulos en la misma transacción | Evento con listener síncrono | Estado del monitor ↔ incidente activo ([ADR-005](../adr/ADR-005-internal-events.md)) |
| Dejar constancia de una acción sensible de forma atómica con ella | Evento con listener síncrono y `MANDATORY` | `OrganizationRenamed` → `audit` escribe su entrada en la transacción del cambio de nombre |
| Efecto lateral con I/O externo | Evento con listener asíncrono y registro persistente | Enviar un email cuando se abre un incidente |

Prohibido: repositorios de otro módulo, entidades de otro módulo en firmas públicas, SQL sobre tablas ajenas y joins JPA entre entidades de módulos distintos. Entre módulos, las relaciones se modelan por **id** (`UUID projectId`), no con `@ManyToOne`.

Las claves foráneas **a nivel de base de datos** entre tablas de módulos distintos sí existen en V1, por integridad. Están listadas en [Diseño de base de datos](../database/database-design.md#8-claves-foráneas-entre-módulos) porque se eliminarán si el módulo se extrae.

## 8. Qué entra en `shared` y qué no

Entra, si lo necesitan al menos dos módulos y no contiene reglas de negocio:

- el formato de error y las excepciones base;
- la paginación;
- el `Clock`;
- el cifrado simétrico de secretos;
- el transporte de email: el servidor SMTP y el remitente son de la instalación, y cada módulo conserva sus plantillas;
- `CurrentUser`;
- el filtro de request id.

No entra:

- tipos de dominio (`MonitorStatus`, `Role`);
- utilidades "por si acaso";
- DTOs de un módulo concreto;
- cualquier cosa que solo use un módulo.

`shared` crece con cuidado. Si empieza a acumular lógica, es señal de que falta un módulo o de que algo está mal ubicado.

## 9. Qué cambiaría estos límites

| Señal | Posible cambio |
|---|---|
| Los proyectos ganan comportamiento propio (entornos, configuración, límites por proyecto) | Separar `project` de `organization` |
| Llegan las páginas de estado públicas (Fase 8) | Nuevo módulo `statuspage`, que depende de `monitoring` e `incident` |
| El cálculo de uptime y SLA se vuelve complejo (rollups, informes) | Nuevo módulo `analytics`, que escucha eventos de `monitoring` e `incident` |
| Se extrae Monitoring (Fase 10) | `MonitorDirectory` y los eventos pasan a ser contratos HTTP y de mensajería ([evolución](evolution.md)) |
| `verify()` falla a menudo por dependencias legítimas | Revisar si dos módulos deberían ser uno |
