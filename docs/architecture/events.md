# Eventos internos

Estado: diseño inicial · Última revisión: 2026-12-28 · Decisión: [ADR-005](../adr/ADR-005-internal-events.md)

## 1. Para qué hay eventos

Sirven para que un módulo reaccione a lo que pasa en otro **sin que el que publica sepa quién escucha**. El caso que motiva el diseño es este:

```text
Evitar:   MonitoringService → IncidentRepository
Preferir: MonitoringService → publica MonitorWentDown → incident abre el incidente
```

Con la llamada directa, `monitoring` dependería de `incident`. Cada consumidor nuevo (notificaciones, analytics, tiempo real) obligaría a modificar el motor. Con eventos, la dependencia se invierte: `incident` depende del contrato de `monitoring`, y `monitoring` sigue siendo independiente y extraíble.

Los eventos de V1 son **eventos de aplicación de Spring** dentro de un solo proceso. No se diseñan pensando en Kafka. Sí siguen algunas reglas baratas (payload autocontenido, ids en lugar de entidades, nombres en pasado) que facilitarán distribuirlos si algún día hace falta.

## 2. Catálogo

Todos los eventos son `record` inmutables en el paquete raíz del módulo que los publica, que es su API pública.

### `monitoring`

```java
public record MonitorWentDown(
        UUID monitorId,
        UUID organizationId,
        UUID projectId,
        String monitorName,
        Instant occurredAt,          // instante de la transición a DOWN: el inicio del check que la provoca
        FailureReason cause,         // causa del último check fallido
        @Nullable Integer httpStatus,
        int consecutiveFailures) {}

public record MonitorRecovered(
        UUID monitorId,
        UUID organizationId,
        UUID projectId,
        String monitorName,
        Instant occurredAt,
        Instant downSince) {}

public record MonitorPaused(
        UUID monitorId, UUID organizationId, UUID projectId, Instant occurredAt,
        @Nullable UUID pausedBy,     // nulo cuando pausa el sistema (ACCOUNT_DISABLED): no hay quien lo pida (OW-061)
        Cause cause) {               // REQUEST o ACCOUNT_DISABLED
    public enum Cause { REQUEST, ACCOUNT_DISABLED }
}

public record MonitorResumed(UUID monitorId, UUID organizationId, UUID projectId, Instant occurredAt, UUID resumedBy) {}

public record MonitorDeleted(
        UUID monitorId, UUID organizationId, UUID projectId, Instant occurredAt, UUID deletedBy,
        String name,                 // el nombre del monitor: tras borrarlo, la API ya no lo muestra (OW-040)
        Cause cause) {               // REQUEST o PROJECT_DELETED
    public enum Cause { REQUEST, PROJECT_DELETED }
}
```

`FailureReason` se expone en el paquete raíz de `monitoring` porque aparece en la firma de un evento público. `MonitorResumed` (OW-040) solo lo escucha `audit`. `name` y `cause` de `MonitorDeleted` también son para `audit`: `incident` no los lee. `deletedBy` es quien borró el monitor o, con `PROJECT_DELETED`, quien borró el proyecto.

`MonitorPaused` (OW-061) lleva la causa. Con `REQUEST` lo publica `MonitorService.pause`, con `pausedBy` el usuario que pidió la pausa. Con `ACCOUNT_DISABLED` lo publica `MonitorService.pauseSuspended`, que llama `SuspendedMonitorsJob` cuando el creador del monitor está deshabilitado o su organización se quedó sin `OWNER` activo ([motor](monitoring-engine.md#suspensión-de-las-cuentas-deshabilitadas)), y `pausedBy` es `null`: no hay nadie que lo pidiera. Solo lo escuchan listeners síncronos (`incident` y `audit`), así que no se guarda en `event_publication` y el cambio de forma no deja publicaciones pendientes con la anterior.

### `incident`

```java
public record IncidentOpened(
        UUID incidentId, UUID organizationId, UUID projectId, UUID monitorId,
        String monitorName, Instant openedAt, String cause, @Nullable Integer httpStatus) {}

public record IncidentAcknowledged(
        UUID incidentId, UUID organizationId, UUID projectId, UUID monitorId,
        Instant acknowledgedAt, UUID acknowledgedBy) {}

public record IncidentResolved(
        UUID incidentId, UUID organizationId, UUID projectId, UUID monitorId,
        String monitorName, Instant openedAt, Instant resolvedAt, Resolution resolution) {}
```

### `identity`

```java
public record VerificationEmailRequested(UUID userId) {}

public record RegistrationAttemptedForExistingAccount(UUID userId) {}

public record PasswordResetRequested(UUID userId) {}

public record PasswordChanged(UUID userId) {}
```

Solo llevan el `userId`: ni el email, ni el token. El registro de eventos guarda una copia hasta que el listener completa, y ahí no deben quedar ni la dirección ni un secreto. El listener lee la cuenta al enviar y emite el token justo antes ([detalle](#identity-emails-de-cuenta-ow-037)).

### `organization`

```java
public record ProjectDeleted(
        UUID projectId, UUID organizationId, Instant occurredAt, UUID deletedBy,
        @Nullable String name,       // OW-040: el nombre, para el audit log
        @Nullable Cause cause) {     // OW-040: REQUEST u ORGANIZATION_DELETED
    public enum Cause { REQUEST, ORGANIZATION_DELETED }
}

public record OrganizationDeleted(UUID organizationId, Instant occurredAt, @Nullable UUID deletedBy) {}

public record InvitationEmailRequested(UUID invitationId) {}

// OW-040: solo los escucha `audit`
public record OrganizationRenamed(UUID organizationId, String previousName, String name, Instant occurredAt, UUID renamedBy) {}

public record InvitationCreated(UUID invitationId, UUID organizationId, Role role, Instant occurredAt, UUID invitedBy) {}

public record InvitationRevoked(
        UUID invitationId, UUID organizationId, Reason reason, Instant occurredAt, UUID revokedBy) {
    public enum Reason { MANUAL, INVITER_LOST_PERMISSION }
}

public record MemberJoined(UUID organizationId, UUID userId, Role role, UUID invitationId, Instant occurredAt) {}

public record MemberRoleChanged(UUID organizationId, UUID userId, Role from, Role to, Instant occurredAt, UUID changedBy) {}

public record MemberRemoved(UUID organizationId, UUID userId, Role role, Instant occurredAt, UUID removedBy) {}
```

`InvitationEmailRequested` solo lleva el id de la invitación, por lo mismo que los de `identity`: ni el email ni el token pasan por el registro de eventos. El listener lee la invitación al enviar y genera el token justo antes ([detalle](#organization-emails-de-invitación-ow-038)).

Los campos que OW-040 añade a `OrganizationDeleted` (`deletedBy`) y a `ProjectDeleted` (`name` y `cause`) son `@Nullable` porque los dos eventos se guardan en `event_publication`: los escuchan listeners asíncronos (`ChannelCleanupListener` y `ProjectDeletedListener`), y una publicación pendiente de antes de OW-040 se lee sin ellos. Al publicar, siempre van. Ningún listener existente los lee, y `audit` solo ve eventos recién publicados ([detalle](#audit-el-audit-log-ow-040)). `MonitorDeleted` y `MonitorPaused` solo los escucha un listener síncrono, así que no se guardan, y sus campos nuevos no son nulos.

`InvitationCreated` no lleva el email invitado: quien lea el audit log no aprende nada de la persona invitada. `MemberRemoved` cubre dos acciones: si `removedBy` es el propio `userId`, el miembro salió (`member.left`); si no, lo expulsaron (`member.removed`).

### `notification`

```java
public record RecipientConfirmationRequested(UUID confirmationId, UUID channelId, Instant requestedAt) {}

// OW-040: públicos en la raíz de `notification`, y solo los escucha `audit`
public record ChannelCreated(
        UUID channelId, UUID organizationId, @Nullable UUID projectId, String name, String type,
        Instant occurredAt, UUID createdBy) {}

public record ChannelUpdated(
        UUID channelId, UUID organizationId, Set<Field> changed, Instant occurredAt, UUID updatedBy) {
    public enum Field { NAME, ENABLED, PROJECT_ID, EMAIL, WEBHOOK }
}

public record ChannelDeleted(
        UUID channelId, UUID organizationId, String name, String type, Cause cause, Instant occurredAt,
        @Nullable UUID deletedBy) {
    public enum Cause { REQUEST, PROJECT_DELETED, ORGANIZATION_DELETED }
}

public record ChannelSecretRotated(UUID channelId, UUID organizationId, Instant occurredAt, UUID rotatedBy) {}

public record RecipientConfirmed(UUID confirmationId, UUID organizationId, Instant occurredAt) {}

public record RecipientOptedOut(UUID confirmationId, UUID organizationId, Via via, Instant occurredAt) {
    public enum Via { LINK, ONE_CLICK }
}

public record RecipientOptedIn(UUID confirmationId, UUID organizationId, Instant occurredAt) {}
```

Es interno de `notification`, en `notification.application`: ningún otro módulo lo escucha ni forma parte de su API. No lleva la dirección ni el token, por lo mismo que los de `identity` y `organization`: el registro de eventos guarda una copia hasta que el listener completa, y ahí no deben quedar. `requestedAt` identifica la petición: el listener solo envía si es la vigente ([detalle](#notification-emails-de-confirmación-de-destinatarios-ow-046)).

Los siete de OW-040 sí son API: `audit` los importa. Por eso `type` de `ChannelCreated` y `ChannelDeleted` es un `String` (`EMAIL` o `WEBHOOK`) y no el enum `ChannelType`, que es interno de `notification.domain`: con el enum, la verificación de Modulith fallaría. `ChannelUpdated` nombra los campos que cambiaron y nunca sus valores. Ningún evento de los dos módulos lleva una dirección de email, una URL ni un secreto, y su `toString` tampoco: `RecipientConfirmed`, `RecipientOptedOut` y `RecipientOptedIn` solo llevan el id de la confirmación, que representa la dirección.

### Nombres

- En **pasado** y en lenguaje de dominio: `MonitorWentDown`, no `MonitorDownEvent` ni `NotifyIncident`.
- `IncidentOpened` en lugar de `IncidentCreated`, porque un incidente se abre y se resuelve, no se crea y se borra.
- La especificación inicial mencionaba `NotificationRequested`. En V1 no existe: `notification` reacciona directamente a los eventos de incidentes. Un evento que es en realidad una orden ("haz X") solo tiene sentido cuando haya varios productores de notificaciones distintos de los incidentes.

### Eventos que **no** existen en V1

`MonitorCheckCompleted` (uno por check) no se publica en V1 porque nadie lo consume. Cuando lo necesiten el tiempo real (Fase 8) o analytics, se publicará **sin** el registro persistente: con 10 000 monitores a 60 s serían unas 167 filas por segundo en `event_publication`, un costo que no se justifica para información que se puede reconstruir desde `monitor_checks`.

## 3. Publicadores y listeners

| Evento | Publica | Escucha | Modo | Motivo |
|---|---|---|---|---|
| `MonitorWentDown` | `monitoring` | `incident` | **Síncrono, misma transacción** | Invariante: estado `DOWN` ⇔ incidente activo |
| `MonitorRecovered` | `monitoring` | `incident` | **Síncrono, misma transacción** | Ídem |
| `MonitorPaused` | `monitoring` | `incident`, `audit` (OW-040) | **Síncrono, misma transacción** | Resolver el incidente activo al pausar, a petición o por suspensión de la cuenta (`cause`, OW-061). Se publica desde OW-044 y lo escucha `MonitorEventsListener` desde OW-032 |
| `MonitorResumed` | `monitoring` (`MonitorService.resume`) | `audit` | **Síncrono, misma transacción** | Dejar constancia de quién reanudó el monitor (OW-040). Nadie más lo necesita |
| `MonitorDeleted` | `monitoring` | `incident`, `audit` (OW-040) | **Síncrono, misma transacción** | Ídem al borrar, también cuando lo borra la limpieza de un proyecto. Se publica desde OW-044 y lo escucha `MonitorEventsListener` desde OW-032. `audit` deja la entrada con el nombre y la causa |
| `IncidentOpened` | `incident` | `notification` | **Asíncrono, después del commit, con registro** | Efecto lateral con I/O externo y reintentos |
| `IncidentResolved` | `incident` | `notification` | **Asíncrono, después del commit, con registro** | Ídem |
| `IncidentAcknowledged` | `incident` | — (Fase 8: tiempo real) | — | Se publica ya por consistencia del catálogo |
| `VerificationEmailRequested` | `identity` (el registro con un email nuevo y `POST /auth/verify-email/resend`) | `identity` | **Asíncrono, después del commit, con registro** | El email no puede salir antes del commit ni hacer esperar a la petición, y un SMTP caído tiene que dejar la publicación `FAILED` para el reintento (OW-037) |
| `RegistrationAttemptedForExistingAccount` | `identity` (el registro con un email ya registrado, como mucho uno por cuenta y hora) | `identity` | **Asíncrono, después del commit, con registro** | Ídem: el aviso al dueño del email (OW-037) |
| `PasswordResetRequested` | `identity` (`POST /auth/password-reset`, solo para una cuenta activa, verificada o no) | `identity` | **Asíncrono, después del commit, con registro** | Ídem: el listener emite el token y envía el email; solo lleva el id de la cuenta (OW-047) |
| `PasswordChanged` | `identity` (el reset de contraseña y `POST /me/password`, dentro de la transacción del cambio) | `identity` | **Asíncrono, después del commit, con registro** | Ídem: el aviso al dueño de que su contraseña cambió, sin token; un cambio que se deshace no avisa (OW-047) |
| `InvitationEmailRequested` | `organization` (crear y reenviar una invitación, dentro de la transacción) | `organization` | **Asíncrono, después del commit, con registro** | Ídem: el email sale después del commit y sin hacer esperar a la petición, un SMTP caído deja la publicación `FAILED` para el reintento, y el envío no retiene el bloqueo de la organización (OW-038). Se usa un evento y no una llamada porque el listener es lo que da el commit previo y el reintento |
| `RecipientConfirmationRequested` | `notification` (crear un canal de email, cambiar sus destinatarios y `POST …/recipients/resend`, dentro de la transacción, una vez por dirección pedida) | `notification` | **Asíncrono, después del commit, con registro** | Ídem: el email sale después del commit y sin hacer esperar a la petición, y un SMTP caído deja la publicación `FAILED` para el reintento. El envío no retiene el bloqueo de los canales de la organización (OW-046) |
| `ProjectDeleted` | `organization` | `monitoring`, `notification` (OW-035), `audit` (OW-040) | **Asíncrono, después del commit, con registro**; `audit`, síncrono y en la misma transacción | Limpieza que puede tardar y no tiene que bloquear la petición. Borra cada monitor por el mismo camino que `DELETE`, así que cada uno publica su `MonitorDeleted` con el `deletedBy` del proyecto (OW-044). `notification` borra los canales limitados al proyecto, con sus entregas (OW-035). `audit` registra el borrado del proyecto con su nombre y su causa |
| `OrganizationDeleted` | `organization` | `notification` (OW-035), `audit` (OW-040) | **Asíncrono, después del commit, con registro**; `audit`, síncrono y en la misma transacción | `notification` borra todos los canales de la organización, también los de todos los proyectos: si no, les llegaría la resolución de los incidentes que cierra el borrado de sus monitores. Los proyectos no se borran escuchándolo: `OrganizationService` llama a `ProjectService` en la misma transacción (OW-019). Dentro de un módulo, un evento solo añadiría indirección. `audit` registra quién la borró |
| `OrganizationRenamed`, `InvitationCreated`, `InvitationRevoked`, `MemberJoined`, `MemberRoleChanged` y `MemberRemoved` | `organization` (dentro de la transacción de cada acción) | `audit` | **Síncrono, misma transacción** | Dejar constancia de la acción de forma atómica con ella, y solo si algo cambió (OW-040) |
| `ChannelCreated`, `ChannelUpdated`, `ChannelDeleted`, `ChannelSecretRotated`, `RecipientConfirmed`, `RecipientOptedOut` y `RecipientOptedIn` | `notification` (los de canales, en `ChannelService` y `ChannelCleanupListener`; los de destinatarios, en `RecipientConfirmations`) | `audit` | **Síncrono, misma transacción** | Ídem (OW-040) |

## 4. Semántica transaccional

### Síncrono en la misma transacción: `monitoring` → `incident`

```java
// incident/application/MonitorEventsListener.java
@Component
class MonitorEventsListener {

    @EventListener            // se ejecuta dentro de la transacción del publicador
    void on(MonitorWentDown event) {
        lifecycle.open(event);   // INSERT … ON CONFLICT DO NOTHING sobre el índice único parcial: idempotente
    }

    @EventListener
    void on(MonitorRecovered event) {
        lifecycle.resolve(event.monitorId(), Resolution.AUTO_RECOVERED, event.occurredAt(), null);   // FOR UPDATE
    }
}
```

**Por qué síncrono:** la regla "un monitor `DOWN` tiene exactamente un incidente activo" involucra datos de dos módulos. En la misma transacción es trivialmente correcta:

- **Orden garantizado.** Las transiciones de un monitor se serializan porque la transacción del resultado bloquea su fila de `monitor_state`. Un `MonitorRecovered` nunca se procesa antes que el `MonitorWentDown` que lo precede.
- **Atomicidad.** O se guardan el check, el nuevo estado y el incidente, o no se guarda nada.
- **Sin ventanas de inconsistencia** entre el estado del monitor y el incidente.

**Costo:**
- Si la lógica de `incident` falla, se revierte también el resultado del check. Ese check se pierde (queda en la métrica de errores) y **el siguiente check vuelve a evaluar la transición**, porque los contadores tampoco se guardaron. El sistema converge solo.
- Hay acoplamiento **en tiempo de ejecución** (misma transacción), aunque no en el código (`monitoring` no importa nada de `incident`).
- Este modo **no sobrevive a la extracción de Monitoring**. Separados en dos procesos, la comunicación pasa a ser asíncrona y el orden y la idempotencia hay que resolverlos de forma explícita. Es un costo conocido de la Etapa 3 ([evolución](evolution.md#etapa-3-monitoring-extraído)).

### Asíncrono después del commit, con registro: `incident` → `notification`

```java
// notification/application/IncidentEventsListener.java
@Component
class IncidentEventsListener {

    @ApplicationModuleListener   // @Async + @Transactional(REQUIRES_NEW) + @TransactionalEventListener(AFTER_COMMIT)
    void on(IncidentOpened event) {
        deliveries.scheduleFor(event);   // crea una NotificationDelivery PENDING por canal aplicable
    }
}
```

**Por qué asíncrono:**
- Enviar un email o un webhook es I/O externo, lento y falible. Dentro de la transacción del check, bloquearía una conexión a la base de datos durante segundos y un SMTP caído revertiría incidentes.
- Solo debe notificarse lo que **se confirmó**: si la transacción que abre el incidente hace rollback, no se avisa de un incidente que no existe. Eso es lo que da `AFTER_COMMIT`.

**Garantía:** Spring Modulith guarda la publicación en `event_publication` **dentro de la transacción del publicador** (patrón transactional outbox). Si la aplicación cae entre el commit y la ejecución del listener, la publicación sigue pendiente y la recupera la detección de `EventPublicationRetryJob` (OW-048): cuando su intento lleva más de `opswatch.events.retry.stale-after` la pasa a `FAILED`, y el job la reenvía con sus esperas. Un arranque ya no reenvía nada. El primer listener que lo usa es el de `ProjectDeleted` en `monitoring` (OW-044):

- **Listener:** `ProjectDeletedListener` llama a `MonitorService.deleteAllOf`. Esta lista los ids de los monitores no borrados del proyecto y borra cada uno por el camino de `DELETE`: bloquea su estado, lo lee bloqueado, lo borra y publica su `MonitorDeleted` con el `deletedBy` del proyecto.
- **Idempotente:** un `ProjectDeleted` repetido no encuentra nada que borrar.
- **Pruebas:** `ProjectCleanupRestartIT` lo comprueba con dos contextos, dejando en el primero la publicación pendiente como la dejaría una caída. El segundo no la ejecuta al arrancar (OW-048): el test adelanta el reloj más allá de `opswatch.events.retry.stale-after` y llama a `EventPublicationRetryJob`, que la detecta como atascada y la reenvía, y la limpieza ocurre una sola vez. `MonitoringModuleIT` lo comprueba con `@ApplicationModuleTest` y `Scenario`.
- **Cuidado al renombrar:** la clase o el método del listener forman su `listener_id`, y renombrarlos con publicaciones pendientes las deja `FAILED`.

**Registro (OW-034):** JDBC (`spring-modulith-starter-jdbc`), con el esquema v2 de Spring Modulith 2.2.0 (idéntico al de 2.1.1) en la migración `V4__modulith_create_event_publication` (`spring.modulith.events.jdbc.schema-initialization.enabled=false`: Flyway es el dueño del esquema, y una versión de Spring Modulith que lo cambie necesita una migración nueva). Con `spring.modulith.events.completion-mode=archive`, una publicación completada pasa a `event_publication_archive` en lugar de borrarse: queda rastro de qué se entregó durante `opswatch.retention.event-publications` (7 días).

- **Purga:** `EventPublicationPurgeJob` (en `shared.events`, con el cron de retención) llama a `CompletedEventPublications.deletePublicationsOlderThan`. En modo `archive`, Spring Modulith 2.2.0 lo ejecuta contra `event_publication_archive` y solo sobre filas completadas (comprobado en su código). Ningún proceso borra de `event_publication`: lo que hay ahí es trabajo pendiente y no caduca. `EventPublicationPurgeJobIT` lo comprueba con una publicación pendiente de hace un año que sobrevive a la purga.
- **Vigilancia:** `IncompleteEventPublicationsMonitor` cuenta las pendientes cada `opswatch.events.incomplete-check-interval` (30 s), publica el gauge `opswatch_event_publications_incomplete` y escribe un `WARN` (`event.action=event_publications.overdue`) mientras alguna lleve más de `opswatch.events.incomplete-alert-after` (15 min). Cuenta y fechas, nunca el payload.
- **Reenvío al arrancar (retirado en OW-048):** `spring.modulith.events.republish-outstanding-events-on-restart` vale `false`, y un arranque no reenvía nada. Ese camino no pasaba por el job de reintento: no respetaba las esperas, ni `max-attempts`, ni el lock. En cada arranque reenviaba las `FAILED` que agotaron sus intentos y las que otra instancia tenía en vuelo (`PROCESSING`). Con cada despliegue repetía los emails de cuenta e invalidaba sus tokens: el listener emite uno nuevo y el del email anterior deja de servir. Ahora todo reenvío pasa por `EventPublicationRetryJob`. Renombrar o borrar un listener con publicaciones pendientes sigue exigiendo migrarlas o completarlas antes: Spring Modulith no encuentra su listener y las deja `FAILED`.
- **Reintento (OW-037):** `EventPublicationRetryJob` (en `shared.events`) reenvía las publicaciones `FAILED` con esperas crecientes, con `FailedEventPublications.resubmit(ResubmissionOptions)` de Spring Modulith 2.2.0. Corre en todas las instancias cada `opswatch.events.retry.interval` (1 min) y reenvía una publicación si tiene menos de `opswatch.events.retry.max-attempts` intentos (`completion_attempts`, que cuenta el original: 5 son cuatro reintentos) y su último intento (`last_resubmission_date`, que Spring Modulith fija a la fecha de publicación al guardarla y a la del reclamo en cada reenvío) es más antiguo que la espera que le toca, `opswatch.events.retry.backoff` (1 min, 5 min, 30 min y 2 h; la última vale para los intentos que sigan). Nunca reenvía una `PROCESSING` ni una `RESUBMITTED`: otra instancia, o este mismo proceso, la tiene en vuelo, salvo que la detección de abajo la haya marcado `FAILED`. Las que agotan los intentos se quedan en `event_publication` para el operador, con el `WARN` del monitor. `opswatch.events.retry.enabled=false` lo apaga (el perfil `test` lo hace).
  - **Publicaciones atascadas (OW-048):** al empezar cada turno, antes de reenviar, el job pasa a `FAILED` las `PUBLISHED`, `PROCESSING` y `RESUBMITTED` cuyo intento en curso empezó hace más de `opswatch.events.retry.stale-after` (5 min). Es una sola sentencia: `UPDATE event_publication SET status = 'FAILED' WHERE status IN ('PUBLISHED', 'PROCESSING', 'RESUBMITTED') AND last_resubmission_date < ahora − stale-after`. Se confirma en autocommit, como los reclamos de Spring Modulith. Las recién marcadas pasan por el mismo filtro de esperas y `max-attempts` que cualquier `FAILED`.
    - **Por qué 5 min:** el listener más lento envía un email por publicación, y con los timeouts de SMTP (5 s para conectar, 10 s de lectura y 10 s de escritura) tarda unos 25 s en el peor caso. 5 min es más de diez veces eso. Una publicación abandonada en su primer intento se entrega unos 6 min después: el plazo, la espera de 1 min que ya habrá vencido y el siguiente turno del job.
    - **Por qué se mide desde `last_resubmission_date`:** es el inicio del intento en curso (la fecha de publicación al guardarla y la del reclamo en cada reenvío). Medir desde `publication_date` marcaría `FAILED` un reintento en vuelo de una publicación antigua.
    - **Dentro del lock:** la detección corre con `LockSpace.EVENT_PUBLICATION_RETRY` tomado, así que en cada turno detecta y reenvía una sola instancia, y con el lock ajeno no marca nada.
    - **Log:** si marca alguna, un `WARN` con `event.action=event_publications.stale`, el número y los `listener_id`. Nunca el contenido del evento. El `WARN` de `IncompleteEventPublicationsMonitor` no cambia.
    - **Entrega at-least-once:** un listener colgado más de 5 min puede terminar después de que su publicación se reenvíe. Los listeners lo soportan.
    - **Por qué no la detección de Spring Modulith** (`spring.modulith.events.staleness.*`, `StalenessMonitorConfiguration` y `DefaultEventPublicationRegistry.markStalePublicationsFailed`, 2.2.0):
      - Corre en todas las instancias cada minuto, sin coordinarse entre ellas ni con el reintento. El `UPDATE` es idempotente, pero no está bajo el lock del job.
      - Lee enteras, sin límite, las filas de cada estado (`findByStatus`) y las marca una a una. La del job es una sola sentencia.
      - Escribe a `INFO` en cada comprobación y en cada instancia: una línea por estado aunque no encuentre nada, y los ids de las que marca.
      - Hasta la 2.1.1 medía desde `publication_date`, y un reintento en vuelo de una publicación antigua se marcaba `FAILED` en cada comprobación. Ese era el primer motivo de OW-048. Desde la 2.2 (y la 2.1.2) mide desde el último reenvío (`EventPublication.getLastPublicationDate`), como el job. Además, una duración sin configurar apaga ese estado, así que el perfil `test` ya no tendría que ponerlas a cero. Ninguno de esos dos motivos vale ya.
    - **Esquema:** la sentencia escribe en la tabla de Spring Modulith y depende del esquema v2, como ya depende el job. Si una versión de Spring Modulith lo cambia, los IT con `EventPublicationRows` lo detectan.
  - **Varias instancias:** el reclamo de Spring Modulith (`JdbcEventPublicationRepositoryV2.markResubmitted` en 2.2.0: `UPDATE … SET status = 'RESUBMITTED', completion_attempts = completion_attempts + 1 … WHERE id = ? AND completion_date IS NULL AND (status IS NULL OR status != 'RESUBMITTED')`) es atómico mientras la publicación está `RESUBMITTED`, pero lee, filtra y reclama en pasos separados y no exige `status = 'FAILED'`: una instancia con una lectura anterior al reclamo de otra reenvía de nuevo una publicación que el listener ya dejó en `PROCESSING` o `FAILED`, sin esperar. Por eso cada ejecución toma el advisory lock `LockSpace.EVENT_PUBLICATION_RETRY` (4) durante toda la lectura, el filtro y los reclamos; la instancia que lo encuentra tomado se salta ese turno. Es un lock de transacción (`pg_try_advisory_xact_lock`) en una transacción propia, sobre una conexión que el job pide al pool y que nunca se asocia a la gestión de transacciones de Spring. Esa transacción solo retiene el lock, y los reclamos de Spring Modulith se confirman en sus propias conexiones. Al terminar la transacción se libera el lock, pase lo que pase. Un lock de sesión necesitaría un `unlock` explícito, y si fallara la conexión volvería al pool con el lock tomado: todas las instancias se saltarían el turno sin que nadie lo notara.
  - **Límite de lectura:** Spring Modulith lee las `opswatch.events.retry.batch-size` (500) `FAILED` más antiguas **antes** del filtro del job, y las que agotaron los intentos cuentan: con más de ese número agotadas, las más nuevas no se reintentarían hasta que el operador las atienda.
  - **Los listeners soportan el reenvío:** la entrega es at-least-once (los de `monitoring` y `notification` son idempotentes, ver abajo). Un email de cuenta repetido lleva otro token, que invalida el anterior.
  - **Pruebas:** `EventPublicationRetryJobIT` (una reciente no se reenvía, una vencida sí, una `PROCESSING` nunca, una sin intentos se queda, dos ejecuciones a la vez reenvían una vez y una con el lock ajeno no hace nada; y, de OW-048, la detección: `PUBLISHED`, `PROCESSING` y `RESUBMITTED` con un intento de hace más de `stale-after` pasan a `FAILED` y se reenvían, con un intento reciente no se tocan aunque la publicación sea antigua, y el `WARN` sale con el número y los listeners), `EventPublicationRegistryIT` (lo pendiente al cerrar un contexto no se ejecuta al arrancar el siguiente, y con el reloj adelantado más allá de `stale-after` el job lo entrega una vez) y `EventPublicationRetryJobTest` (las esperas y el filtro).

La entrega es **at-least-once**, así que el listener tiene que ser idempotente:

- `notification_deliveries` tiene la clave única `(channel_id, incident_id, event_type)`, y un evento duplicado no crea entregas nuevas.
- El envío real lo hace el `DeliveryWorker`, que reintenta con backoff. El listener solo encola trabajo en la base de datos.

**Implementado en OW-036:**

- **Listener:** `IncidentEventsListener` escucha `IncidentOpened` e `IncidentResolved` y añade una entrega `PENDING` por canal habilitado de la organización que cubre el proyecto (los de todos los proyectos y los de ese). Toma los canales con `FOR KEY SHARE`: uno que se borra a la vez espera y borra sus entregas con él.
- **Worker:** `DeliveryWorker` reclama con `FOR UPDATE OF d SKIP LOCKED`, cuenta el intento y aparta la entrega durante `opswatch.notification.delivery.lease`; envía cada una en un hilo virtual, fuera de toda transacción, y registra el resultado solo si la entrega sigue en ese intento. Lee el incidente con `IncidentDirectory`: la entrega no guarda el contenido.
- **Pruebas:** `NotificationModuleIT` (`@ApplicationModuleTest` con `Scenario`, también el evento repetido), `DeliveryRestartIT` (reinicio con la publicación pendiente: el segundo contexto no la ejecuta al arrancar, y con el reloj adelantado más allá de `stale-after` el job la detecta y la reenvía, con las entregas creadas una sola vez, como `ProjectCleanupRestartIT`) y `DeliveryWorkerIT` (de la caída del monitor al email, contra GreenMail).

### `identity`: emails de cuenta (OW-037)

- **Publicación.** `RegistrationService` publica dentro de la transacción del registro: `VerificationEmailRequested` con un email nuevo, y `RegistrationAttemptedForExistingAccount` con uno registrado. En el segundo caso solo si la escritura de `registration_notices` (`INSERT … ON CONFLICT (user_id) DO UPDATE … WHERE notified_at <= ahora − 1 h`) cambió la fila: la decisión de «un aviso por cuenta y hora» la toma la base, así que vale entre instancias y de dos peticiones simultáneas solo una publica. `EmailVerificationService.resend` publica el primero si la cuenta existe, está `ACTIVE` y sin verificar.
- **Listener.** `AccountEmailListener` (`@ApplicationModuleListener`). El de verificación lee la cuenta, termina sin hacer nada si no existe, no está `ACTIVE` o ya está verificada, emite el token con `AccountTokens.issue` (su propia transacción corta, que invalida los anteriores) y envía el email. El del aviso solo envía. Si el envío falla, la excepción sube: la publicación queda `FAILED` y `EventPublicationRetryJob` la reenvía; el listener emite otro token, así que el del email que pudo salir antes deja de servir y solo cuenta el último.
- **Sin transacción al enviar.** `@ApplicationModuleListener` envuelve el método en una transacción nueva; los dos métodos llevan además `@Transactional(propagation = NOT_SUPPORTED)`, que la quita: un intercambio SMTP dura segundos y no debe retener una conexión. El registro sigue funcionando porque cuelga del `@TransactionalEventListener` de la anotación.
- **Cuidado al renombrar:** la clase o los métodos del listener forman su `listener_id`, y renombrarlos con publicaciones pendientes las deja `FAILED` sin listener.
- **Pruebas:** `AccountEmailListenerIT` (las decisiones), `AccountEmailDeliveryIT` (después del commit, en otro hilo y sin transacción; con el SMTP caído el email llega en el reintento con otro token y el primero da `invalid-token`) y `RegistrationApiIT` (un aviso por hora, el token en ninguna tabla ni log).

### `identity`: reset de contraseña (OW-047)

- **Publicación.** `PasswordResetService.request` publica `PasswordResetRequested` si la cuenta existe y está `ACTIVE`, verificada o no. `PasswordResetService.confirm` y `ProfileService.changePassword` publican `PasswordChanged` dentro de la transacción del cambio: si esta se deshace, no hay aviso.
- **Listeners.** Dos métodos nuevos de `AccountEmailListener`, con las mismas anotaciones que los demás. `on(PasswordResetRequested)` lee la cuenta, termina sin enviar si no existe o no está `ACTIVE`, emite el token `RESET_PASSWORD` con `AccountTokens.issue` (que invalida los anteriores del mismo propósito) y envía el email. `on(PasswordChanged)` envía el aviso, sin token, si la cuenta existe. Si el envío falla, la publicación queda `FAILED` y el reintento vuelve a correr el listener: el reset emite otro token y solo cuenta el último.
- **Orden de bloqueos.** `AccountTokens.issue` bloquea la fila de `users` y luego actualiza los tokens; `consume` hace lo mismo desde OW-047 (lee de quién es el token sin bloquear, bloquea `users` y entonces gasta el token). Si `consume` gastara primero el token, un reset que coincidiera con una nueva petición de la misma cuenta podría quedar en deadlock con el `issue` del listener.
- **Cuidado al renombrar:** igual que en OW-037; los métodos nuevos son sobrecargas `on(...)` por tipo de evento.

### `organization`: emails de invitación (OW-038)

- **Publicación.** `InvitationService.create` y `resend` publican `InvitationEmailRequested` dentro de su transacción, con la organización bloqueada. Reenviar, en esa misma transacción, pone `token_hash = NULL` y fija la caducidad nueva: el token del email anterior deja de servir antes de que exista el siguiente.
- **Listener.** `InvitationEmailListener` (`@ApplicationModuleListener` con `@Transactional(NOT_SUPPORTED)`, como `AccountEmailListener`). Genera el token (`oit_…`) y lo guarda, solo su SHA-256, con un `UPDATE invitations SET token_hash = … WHERE id = … AND pendiente AND expires_at > ahora RETURNING …` que también lee la organización activa. Si no devuelve fila (aceptada, revocada, caducada, de una organización borrada), no envía. Después envía fuera de toda transacción. Si el envío falla, la excepción sube y `EventPublicationRetryJob` lo reintenta con otro token, que sustituye al del intento fallido.
- **Orden de bloqueos.** El listener solo toca la fila de la invitación y no espera a la organización: el `UPDATE` lee `organizations` sin bloquearla, así que no forma ciclo con crear, reenviar, revocar y aceptar, que toman la organización y luego la invitación.
- **Cuidado al renombrar:** como en OW-037, la clase y el método del listener forman su `listener_id`.
- **Pruebas:** `InvitationApiIT` (el email llega con el token, y el token no está en ninguna columna de `invitations` ni en `event_publication`), `InvitationAcceptApiIT` (reenviar mata el token anterior) y `InvitationEmailsTest` (la plantilla).

### `notification`: emails de confirmación de destinatarios (OW-046)

- **Publicación.** `RecipientConfirmations.sync` (lo llaman crear, cambiar y reenviar un canal) publica un `RecipientConfirmationRequested` por cada dirección que pide, dentro de su transacción y con `CHANNELS_OF_ORGANIZATION` tomado. Pedir, en esa misma transacción, fija `requested_at` y pone `token_hash = NULL`: el token del email anterior deja de servir antes de que exista el siguiente.
- **Listener.** `RecipientConfirmationListener` (`@ApplicationModuleListener` con `@Transactional(NOT_SUPPORTED)`). Genera el token (`oct_…`) y lo guarda, solo su SHA-256, con un `UPDATE recipient_confirmations … WHERE id = … AND status = 'PENDING' AND requested_at = <el del evento>` que además exige que el canal del evento siga listando la dirección, y que devuelve lo que el email necesita. Si no devuelve fila (la petición la sustituyó otra más reciente, la dirección ya se confirmó, se dio de baja (OW-049) o el canal se borró), no envía y la publicación completa. Después consulta `OrganizationDirectory.nameOf`: con la organización borrada no envía. El email lleva el pie de baja: el `ous_` se calcula de nuevo con el id de la confirmación (no se guarda, así que un reintento lleva el mismo), y con `opswatch.api.base-url`, las cabeceras `List-Unsubscribe` con el `ouc_`. Si el envío falla, la excepción sube y `EventPublicationRetryJob` lo reintenta con otro token, que sustituye al del intento fallido. Un reintento de la misma petición vuelve a enviar; el de una petición anterior no envía nada.
- **`requested_at` por igualdad.** El `UPDATE` compara el `requested_at` del evento con el de la fila, así que ambos tienen que ser el mismo valor. PostgreSQL guarda microsegundos y `Instant` guarda nanosegundos: `RecipientConfirmations` trunca su reloj a microsegundos, para que lo que se escribe y lo que se compara después coincidan.
- **Orden de bloqueos.** El listener solo toca la fila de la confirmación, con un `UPDATE`, y no espera nada más: no forma ciclo con crear, cambiar y reenviar, que toman el bloqueo de los canales de la organización y luego las confirmaciones.
- **Cuidado al renombrar:** la clase y el método del listener forman su `listener_id`.
- **Pruebas:** `RecipientConfirmationApiIT` (el email llega con el token y el token no está en `recipient_confirmations` ni en `event_publication`) y `RecipientConfirmationListenerIT` (una petición sustituida no envía, un reintento envía con un token nuevo, una organización borrada no envía; llama al listener sin su proxy, porque con él `@ApplicationModuleListener` es asíncrono y los casos de «no envía nada» no probarían nada).

### `audit`: el audit log (OW-040)

La entrada de cada acción sensible se escribe **en la transacción de la acción**, con un listener síncrono. Es la misma forma que `IncidentLifecycle` (`monitoring` → `incident`), con una razón distinta: aquí no es una invariante entre datos de dos módulos, sino que no puede haber una acción sin su entrada ni una entrada sin su acción (T-07).

- **Listener.** `AuditEventsListener` (en `audit.application`) tiene un `@EventListener` por evento, y la clase lleva `@Transactional(propagation = MANDATORY)`. Cada método traduce el evento a una acción del catálogo (`AuditAction`), un objetivo y unos `details`: un record por forma, escrito con un `JsonMapper` propio del módulo, para que lo guardado no cambie con la configuración de Jackson de la capa web.
- **Por qué no `@ApplicationModuleListener`.** Ese corre después del commit y en otra transacción: la acción podría confirmarse y su entrada no escribirse. Con `@EventListener` y `MANDATORY` pasa lo contrario, y es deliberado (**fail-closed**): si la acción se revierte, la entrada también, y si la entrada no se puede escribir, la acción falla. Un evento publicado fuera de una transacción hace fallar la acción con `IllegalTransactionStateException`, en lugar de dejar una entrada que no es atómica con ella.
- **No pasan por `event_publication`.** Los `@EventListener` síncronos no usan el registro, así que los eventos que solo escucha `audit` no se guardan ahí y no hay reintento: el mecanismo es la propia transacción. `OrganizationDeleted` y `ProjectDeleted` sí se guardan, por sus listeners asíncronos, y al reenviar una publicación pendiente Spring Modulith invoca solo a su listener de destino: `audit` nunca recibe un evento viejo, y uno recién publicado siempre lleva los campos nuevos.
- **Publicación.** Dentro de la transacción de la acción y solo si algo cambia: un `PATCH` que deja el nombre igual, un cambio de rol al mismo rol o una baja repetida no publican nada. En los métodos que abren la transacción con `TransactionOperations` (`InvitationService.createLocked` y `acceptLocked`, `MonitorService.pause`, `pauseSuspended`, `resume` y `delete`, y `ChannelService.create`, `update` y `rotateSecret`), la publicación va dentro de la lambda.
- **Destinatarios.** `RecipientConfirmations.confirm`, `unsubscribe` y `resubscribe` no tenían transacción de servicio, solo la del `UPDATE … RETURNING`. Ahora abren una con `TransactionOperations` que envuelve el `UPDATE` y la publicación. El límite por IP, la forma y la firma del token y los logs siguen fuera. El actor es nulo: quien confirma o se da de baja es el titular de un buzón y no tiene cuenta.
- **`monitor.paused` y su causa (OW-061).** `AuditEventsListener.on(MonitorPaused)` guarda `{ "projectId", "cause" }`, con `request` o `account-disabled` según `MonitorPaused.Cause`, en su propio record de detalles (`AuditDetails.MonitorPaused`; `monitor.resumed` conserva `MonitorProject`). Con `account-disabled` la entrada va sin actor, porque `pausedBy` es nulo: ver `actor_user_id` en el [modelo de dominio](domain-model.md#auditlogentry). Las entradas anteriores a OW-061 no llevan `cause` y siguen siendo válidas: quien las lee no debe suponer que existe.
- **Bajas en cascada.** Borrar una organización o un proyecto también deja una entrada por cada cosa que se va con él, con su causa:
  - los proyectos que borra `ProjectService.deleteAllOf` llevan `ORGANIZATION_DELETED`;
  - los monitores que borra `MonitorService.deleteAllOf`, en la transacción del listener asíncrono, llevan `PROJECT_DELETED`;
  - los canales que borra `ChannelCleanupListener` hoy desaparecían sin rastro. Ahora el `DELETE` es `DELETE … RETURNING id, organization_id, name, type` (en `NotificationChannelCleanup`, con `JdbcClient`) y publica un `ChannelDeleted` por canal.
  - En todos, el actor es quien borró el proyecto o la organización, y `occurredAt` es el del evento que provoca la baja, no el reloj del listener: la entrada queda junto a la del proyecto o la organización.
- **Causa de un canal borrado en cascada.** Los listeners de `ProjectDeleted` y de `OrganizationDeleted` corren en paralelo, y un canal de un proyecto puede borrarlo cualquiera de los dos. La regla es una sola para que la causa no dependa de quién llegue antes: `ProjectDeleted.Cause.ORGANIZATION_DELETED` da `organization-deleted` (el proyecto se fue con su organización), y `REQUEST` o `null` (una publicación anterior a OW-040) da `project-deleted`.
- **Un evento sin lo que debe llevar falla.** Un `ProjectDeleted` sin `name` o sin `cause` lanza `NullPointerException`: el audit log no adivina. Un `deletedBy` nulo (organización o canal) da un actor nulo.
- **Compatibilidad en un despliegue.** Con `spring.jackson.deserialization.fail-on-unknown-properties: true`, una instancia anterior a OW-040 que lea una publicación de `OrganizationDeleted` o `ProjectDeleted` escrita por la nueva puede fallar al deserializar los campos nuevos, si Modulith usa el mapper de la aplicación. La publicación queda fallida y la reintenta la instancia nueva (`EventPublicationRetryJob`). El peor caso es que la limpieza de canales llegue tarde, y se acepta esa ventana.
- **Pruebas.** `AuditModuleIT` (`@ApplicationModuleTest` con `Scenario`: un evento dentro de una transacción deja su entrada, y uno fuera falla), `AuditActionsIT` (cada acción del catálogo, hecha por la API de su módulo, con las cascadas y lo que no cambia nada), `AuditAtomicityIT` (una acción revertida no deja entrada y un `INSERT` que falla hace fallar la acción), `AuditLogSecretsIT` (recorre las 19 acciones con una URL de webhook con token, secretos, direcciones y tokens de prueba y no los encuentra en ninguna columna) y `ChannelCleanupListenerIT` (la causa de la cascada y una publicación anterior a OW-040 que se lee sin los campos nuevos).

## 5. Cuándo usar cada tipo de listener

| Tipo | Úsalo cuando | No lo uses cuando |
|---|---|---|
| `@EventListener` (síncrono, misma transacción) | Hay una invariante entre módulos que debe cumplirse de forma atómica y el listener es rápido y sin I/O externo. También el audit log, que debe ser atómico con la acción (con `MANDATORY`) | El listener hace I/O externo o puede tardar |
| `@TransactionalEventListener(phase = BEFORE_COMMIT)` | Igual que el anterior, pero el listener debe ver todos los cambios de la transacción antes de confirmarla | Casi nunca hace falta en este proyecto |
| `@ApplicationModuleListener` (asíncrono, `AFTER_COMMIT`, registro) | Efectos laterales, integración externa, trabajo que puede reintentarse o limpieza no urgente | Se necesita el resultado del listener en la misma petición |
| `@TransactionalEventListener(AFTER_COMMIT)` **sin** registro | Casi nunca. Si el proceso cae después del commit, el evento se pierde sin dejar rastro | — |

## 6. Problemas de consistencia y cómo se tratan

| Problema | Dónde puede ocurrir | Tratamiento |
|---|---|---|
| **Duplicados** | Listeners asíncronos: reintentos del registro, publicaciones atascadas que se reenvían (OW-048) | Idempotencia con claves únicas (`notification_deliveries`) y operaciones del tipo "abrir si no hay uno activo" |
| **Desorden** | Listeners asíncronos concurrentes | En V1 la cadena crítica (monitor ↔ incidente) es síncrona. Las notificaciones incluyen su instante (`openedAt` y `resolvedAt`), y el receptor ve dos mensajes con fecha aunque lleguen desordenados |
| **Evento perdido** | Caída entre el commit y el listener | Event Publication Registry (outbox). La publicación pendiente la recupera la detección de `EventPublicationRetryJob` pasado `opswatch.events.retry.stale-after` (OW-048), no el arranque |
| **Listener que falla siempre** | Bug o dato imposible | La publicación queda incompleta y visible en `event_publication`. Métrica y alerta sobre las publicaciones incompletas más antiguas que N minutos |
| **Doble escritura** (guardar y publicar fuera de la transacción) | — | No existe: la publicación se registra en la misma transacción que el cambio |
| **Crecimiento de `event_publication`** | Publicaciones completadas acumuladas | Modo de finalización `archive`: las completadas pasan a `event_publication_archive`, y un job purga del archivo las de más de 7 días. Las pendientes nunca se purgan; se vigilan con la métrica `opswatch_event_publications_incomplete` |

## 7. Flujo de eventos

```mermaid
sequenceDiagram
    autonumber
    participant E as Motor (monitoring)
    participant DB as PostgreSQL
    participant I as incident
    participant R as event_publication
    participant N as notification
    participant W as DeliveryWorker
    participant X as SMTP / webhook

    E->>DB: BEGIN, SELECT monitor_state FOR UPDATE
    E->>DB: INSERT monitor_checks, UPDATE monitor_state (DOWN)
    E->>I: publish MonitorWentDown (síncrono)
    I->>DB: INSERT incidents (OPEN), INSERT incident_timeline
    I->>R: publish IncidentOpened, se registra la publicación
    E->>DB: COMMIT
    R-->>N: AFTER_COMMIT, en otro hilo
    N->>DB: BEGIN, INSERT notification_deliveries (PENDING), COMMIT
    N->>R: publicación completada
    loop cada 5 s
        W->>DB: SELECT … WHERE status = PENDING FOR UPDATE SKIP LOCKED
        W->>X: enviar
        W->>DB: UPDATE status = SENT, o reprogramar con backoff
    end
```

## 8. Evolución hacia eventos distribuidos

Lo que se hace ya, porque cuesta poco:

- Payload autocontenido. `monitorName` viaja en el evento para que el consumidor no tenga que volver a preguntar.
- Solo ids y tipos simples, nunca entidades JPA.
- Nombres estables en pasado.
- Idempotencia en los consumidores asíncronos.

Lo que **no** se hace en V1:

- No hay un campo de versión de esquema en cada evento: el compilador protege los contratos dentro de un proceso.
- No hay serialización a JSON ni Avro, ni registro de esquemas.
- No hay partition keys ni metadatos de broker.

Cuándo y cómo cambiaría (Etapa 3 y Etapa 4):

1. **Externalización.** Spring Modulith puede publicar hacia un broker los eventos marcados con `@Externalized`, a partir del mismo registro (outbox). Se añaden el envelope (`eventId`, `eventType`, `schemaVersion`, `occurredAt`, `producer`) y la serialización JSON.
2. **Orden por monitor.** Al perder la transacción compartida, los eventos del monitor necesitan un número de secuencia (`transitionSeq`, que se guardaría en `monitor_state`) y el consumidor ignora los que llegan con una secuencia menor que la última aplicada. Con un broker, la clave de partición o de routing sería `monitorId`.
3. **Contratos versionados.** Cambios aditivos compatibles y un tipo nuevo de evento para los cambios incompatibles ([versionado](../development/versioning.md#eventos)).

La elección de broker está en [ADR-010](../adr/ADR-010-event-broker.md).
