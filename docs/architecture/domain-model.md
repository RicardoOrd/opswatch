# Modelo de dominio

Estado: diseño inicial · Última revisión: 2026-12-28

Este documento define las entidades, su responsabilidad, campos, reglas y ciclo de vida. El DDL preliminar está en [Diseño de base de datos](../database/database-design.md). Los límites configurables (cuotas, rangos, TTL) están en el [catálogo de propiedades](../devops/environments.md#catálogo-de-propiedades).

## 1. Glosario

| Término | Significado |
|---|---|
| **Organization** | Tenant. Unidad de aislamiento de datos y de facturación futura |
| **Membership** | Relación entre un usuario y una organización, con un **rol**. Un usuario puede tener roles distintos en organizaciones distintas |
| **Role** | `OWNER`, `ADMIN`, `MEMBER` o `VIEWER`. Se traduce a un conjunto de **permisos** |
| **Project** | Agrupación de monitores dentro de una organización (por ejemplo, *Production* y *Staging*) |
| **Monitor** | Configuración de una comprobación periódica sobre una URL |
| **Check** (`MonitorCheck`) | Una ejecución de un monitor en un instante dado, con su resultado |
| **Check status** | Resultado de **un** check: `UP`, `DEGRADED` o `DOWN` |
| **Failure reason** | Causa de un check `DOWN`: `TIMEOUT`, `DNS_FAILURE`, etc. |
| **Monitor status** | Estado **agregado** del monitor, deducido de checks consecutivos: `PENDING`, `UP`, `DEGRADED`, `DOWN` o `PAUSED` |
| **Failure threshold** | Checks fallidos consecutivos necesarios para pasar a `DOWN` |
| **Recovery threshold** | Checks exitosos consecutivos necesarios para salir de `DOWN` |
| **Incident** | Periodo en que un monitor estuvo `DOWN`, con su ciclo de vida (`OPEN`, `ACKNOWLEDGED`, `RESOLVED`) |
| **Timeline entry** | Entrada del historial de un incidente (abierto, reconocido, resuelto) |
| **Domain event** | Hecho publicado por un módulo para que otros reaccionen (`MonitorWentDown`). No confundir con un timeline entry |
| **Notification channel** | Destino de notificaciones de una organización (email o webhook) |
| **Notification delivery** | Un envío concreto de una notificación a un canal, con sus reintentos |
| **Recipient confirmation** | Si una dirección de un canal de email aceptó recibir los avisos de una organización (OW-046). Hay una por organización y dirección, y la comparten todos sus canales |
| **Audit log entry** (`AuditLogEntry`) | Registro de una acción sensible de una organización: quién la hizo, sobre qué, cuándo y los detalles que su acción define (OW-040). Solo se escribe, nunca se edita. No confundir con un timeline entry (historial de un incidente) ni con un domain event (el audit log nace de varios) |
| **Uptime** | Porcentaje de checks exitosos (`UP` o `DEGRADED`) sobre el total en una ventana |
| **Lag de scheduling** | Diferencia entre el instante programado de un check y el instante en que empieza de verdad |

### Por qué `TIMEOUT` no es un estado

La especificación inicial listaba `UP`, `DOWN`, `DEGRADED` y `TIMEOUT` como resultados. `TIMEOUT` se modela como **causa** de un check `DOWN` (`failure_reason = TIMEOUT`) y no como un estado aparte:

- Para decidir si el servicio está disponible, un timeout y un connection refused significan lo mismo: no respondió.
- Un cuarto estado multiplicaría las transiciones de la máquina de estados sin cambiar ninguna decisión.
- La información no se pierde: `failure_reason` distingue timeout, DNS, TLS, código inesperado y los demás casos, y se puede filtrar y agregar por ella.

### Por qué `IncidentTimelineEntry` y no `IncidentEvent`

"Evento" ya significa *domain event* (`IncidentOpened`). Llamar `IncidentEvent` a una fila del historial provocaría confusiones en código y conversación ("¿el evento se publica o se guarda?"). El historial es un **timeline**.

## 2. Mapa de entidades

```mermaid
erDiagram
    USER ||--o{ MEMBERSHIP : "tiene"
    ORGANIZATION ||--o{ MEMBERSHIP : "tiene"
    ORGANIZATION ||--o{ INVITATION : "invita"
    ORGANIZATION ||--o{ PROJECT : "contiene"
    PROJECT ||--o{ MONITOR : "contiene"
    MONITOR ||--|| MONITOR_STATE : "tiene"
    MONITOR ||--o{ MONITOR_CHECK : "produce"
    MONITOR ||--o{ INCIDENT : "origina"
    INCIDENT ||--o{ INCIDENT_TIMELINE_ENTRY : "registra"
    ORGANIZATION ||--o{ NOTIFICATION_CHANNEL : "configura"
    NOTIFICATION_CHANNEL ||--o{ NOTIFICATION_DELIVERY : "recibe"
    ORGANIZATION ||--o{ RECIPIENT_CONFIRMATION : "confirma destinatarios"
    NOTIFICATION_CHANNEL ||--o{ CHANNEL_RECIPIENT : "lista"
    RECIPIENT_CONFIRMATION ||--o{ CHANNEL_RECIPIENT : "usa"
    INCIDENT ||--o{ NOTIFICATION_DELIVERY : "genera"
    ORGANIZATION ||..o{ AUDIT_LOG_ENTRY : "registra, sin FK"
    USER ||--o{ REFRESH_TOKEN : "posee"

    USER {
        uuid id PK
        text email UK
        text display_name
        text password_hash
        text status
    }
    ORGANIZATION {
        uuid id PK
        text name
        timestamptz deleted_at
    }
    MEMBERSHIP {
        uuid organization_id PK
        uuid user_id PK
        text role
    }
    INVITATION {
        uuid id PK
        uuid organization_id FK
        text email
        text role
        bytea token_hash UK
        timestamptz expires_at
    }
    PROJECT {
        uuid id PK
        uuid organization_id FK
        text name
    }
    MONITOR {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        text url
        int interval_seconds
        int timeout_ms
    }
    MONITOR_STATE {
        uuid monitor_id PK
        text status
        int consecutive_failures
        timestamptz next_check_at
    }
    MONITOR_CHECK {
        uuid monitor_id PK
        timestamptz checked_at PK
        text status
        int response_time_ms
        text failure_reason
    }
    INCIDENT {
        uuid id PK
        uuid monitor_id FK
        text status
        timestamptz opened_at
        timestamptz resolved_at
    }
    INCIDENT_TIMELINE_ENTRY {
        uuid id PK
        uuid incident_id FK
        text type
    }
    NOTIFICATION_CHANNEL {
        uuid id PK
        uuid organization_id FK
        text type
        bytea config_ciphertext
    }
    RECIPIENT_CONFIRMATION {
        uuid id PK
        uuid organization_id FK
        bytea address_fingerprint
        bytea address_ciphertext
        text status
        bytea token_hash UK
    }
    CHANNEL_RECIPIENT {
        uuid channel_id PK
        uuid confirmation_id PK
    }
    NOTIFICATION_DELIVERY {
        uuid id PK
        uuid channel_id FK
        uuid incident_id FK
        text status
        int attempts
    }
    REFRESH_TOKEN {
        uuid id PK
        uuid user_id FK
        uuid family_id
        bytea token_hash UK
    }
    AUDIT_LOG_ENTRY {
        uuid id PK
        uuid organization_id
        timestamptz occurred_at
        uuid actor_user_id
        text action
        text target_type
        uuid target_id
        jsonb details
    }
```

## 3. Convenciones comunes

- **Identificadores:** `UUID` versión 7, generados en la aplicación al construir la entidad (`IdGenerator`, en `shared`). Son ordenables por tiempo, lo que evita la fragmentación de índices de UUIDv4, y no revelan cuántos registros hay. La excepción es `monitor_checks`, que usa una clave compuesta natural. Justificación en [Diseño de base de datos](../database/database-design.md#3-uuid-o-bigint).
- **Tiempo:** `Instant` en Java y `timestamptz` en PostgreSQL, siempre en UTC. El instante actual sale de un `Clock` inyectado, no de `Instant.now()`, para que los tests controlen el tiempo.
- **Auditoría mínima:** `created_at` y `updated_at` en todas las entidades mutables. `created_by`, `acknowledged_by` y `resolved_by` donde el actor importa. Quién hizo cada acción sensible de una organización, incluidos los borrados físicos, queda en el [audit log](#9-módulo-audit).
- **Bloqueo optimista:** `version` (`@Version`) en las entidades que editan personas. Es un `Long` nulo hasta el primer guardado: con el id ya asignado, es lo que le dice a Spring Data que la entidad es nueva.
- **Borrado:** lógico (`deleted_at`) solo en `Organization`, `Project` y `Monitor`, porque tienen historial que debe sobrevivir. Físico en el resto.
- **Enums:** se guardan como `text` con `CHECK`. Se mapean con `@Enumerated(EnumType.STRING)`.

## 4. Módulo `identity`

### User

**Responsabilidad:** identidad de una persona y sus credenciales.

| Campo | Tipo Java | Tipo SQL | Restricciones |
|---|---|---|---|
| `id` | `UUID` | `uuid` | PK, UUIDv7 |
| `email` | `String` | `text` | Obligatorio, único, normalizado a minúsculas, solo ASCII imprimible, máximo 254 caracteres |
| `displayName` | `String` | `text` | Obligatorio, de 1 a 100 caracteres, sin caracteres de control ni de formato bidireccional |
| `passwordHash` | `String` | `text` | Obligatorio. Formato `{bcrypt}$2a$12$…` (`DelegatingPasswordEncoder`) |
| `status` | `UserStatus` | `text` | `ACTIVE` o `DISABLED` |
| `emailVerifiedAt` | `Instant` | `timestamptz` | Nulo hasta que llegue la verificación de email (Fase 5) |
| `createdAt`, `updatedAt` | `Instant` | `timestamptz` | Obligatorios |
| `version` | `Long` | `bigint` | Bloqueo optimista |

**Reglas:**
- El email se normaliza (trim y minúsculas) antes de validar la unicidad.
- La contraseña tiene entre 12 caracteres y 72 bytes UTF-8. El tope viene de bcrypt ([seguridad](../security/security-architecture.md#contraseñas)).
- `passwordHash` nunca sale del módulo, ni en DTOs ni en logs.
- Un usuario `DISABLED` no puede hacer login ni refresh. Sus refresh tokens se revocan al deshabilitarlo.

**Ciclo de vida:** registrado (`ACTIVE`) → `DISABLED`, que hace el operador con un `UPDATE` por SQL: no hay pantalla ni API de administración, y la aplicación no escribe `DISABLED` nunca ([runbook](../devops/runbook.md#78-queja-por-abuso)). Ese `UPDATE` sube `version`; si no, un guardado simultáneo de la cuenta la devuelve a `ACTIVE`. Se vuelve a `ACTIVE` con el `UPDATE` inverso. Desde OW-061, deshabilitar una cuenta pausa sus monitores ([suspensión](monitoring-engine.md#suspensión-de-las-cuentas-deshabilitadas)); reactivarla no los reanuda. El borrado de cuenta queda para después de V1: borra las membresías y pone a nulo las referencias de autoría.

### RefreshToken

**Responsabilidad:** permitir renovar el access token sin volver a pedir la contraseña, con rotación y detección de reutilización.

| Campo | Tipo SQL | Restricciones |
|---|---|---|
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK → `users`, `ON DELETE CASCADE` |
| `family_id` | `uuid` | Agrupa la cadena de rotaciones que nace en un login |
| `token_hash` | `bytea` | SHA-256 del token (32 bytes aleatorios). Único. El token en claro nunca se guarda |
| `issued_at`, `expires_at` | `timestamptz` | `expires_at = issued_at + 14 días` |
| `family_expires_at` | `timestamptz` | Tope absoluto de la familia: login + 30 días |
| `revoked_at` | `timestamptz` | Nulo mientras está activo |
| `revocation_reason` | `text` | `ROTATED`, `LOGOUT`, `REUSE_DETECTED`, `PASSWORD_CHANGED` o `USER_DISABLED` |
| `replaced_by_id` | `uuid` | Token que lo sustituyó al rotar |

**Reglas:**
- Cada refresh revoca el token presentado (`ROTATED`) y emite otro de la misma familia.
- Si llega un token ya rotado, se asume robo: se revoca **toda la familia** (`REUSE_DETECTED`) y se registra un evento de seguridad.
- Cambiar la contraseña revoca todas las familias del usuario.
- Un job purga los tokens vencidos hace más de 7 días.

### RegistrationSettings

**Responsabilidad:** si el registro está abierto (OW-061). No es una entidad JPA: `RegistrationSwitch` la lee con `JdbcClient` en cada registro y nunca la guarda en memoria, así que cerrarlo es un `UPDATE` con efecto inmediato en todas las instancias.

| Campo | Tipo SQL | Restricciones |
|---|---|---|
| `id` | `smallint` | PK, por defecto `1`; `CHECK (id = 1)`: solo puede haber una fila |
| `registration_open` | `boolean` | Obligatorio. La migración V16 inserta la fila con `true` |

**Reglas:**
- **Sin la fila, el registro cuenta como cerrado.**
- Cerrado es para todos, también para quien tiene una invitación y todavía no tiene cuenta. No afecta a quien ya la tiene.
- Lo cambia el operador por SQL ([runbook 7.4](../devops/runbook.md#74-emails-que-no-llegan)). La aplicación no lo escribe.

## 5. Módulo `organization`

### Organization

**Responsabilidad:** tenant. Todo dato de negocio pertenece a una organización.

| Campo | Tipo SQL | Restricciones |
|---|---|---|
| `id` | `uuid` | PK |
| `name` | `text` | De 1 a 100 caracteres. No tiene que ser único |
| `created_at`, `updated_at` | `timestamptz` | |
| `deleted_at` | `timestamptz` | Borrado lógico |
| `version` | `bigint` | |

**Reglas:**
- Quien la crea queda como `OWNER` en la misma transacción.
- Un usuario puede ser `OWNER` de como mucho `opswatch.limits.organizations-per-user` organizaciones no borradas. Se comprueba al crear una, serializado por usuario para que las creaciones simultáneas no superen el límite.
- Borrarla es borrado lógico: con su fila bloqueada (`SELECT … FOR UPDATE`, el mismo bloqueo que toma crear un proyecto), borra sus proyectos en la misma transacción (lo que publica `ProjectDeleted` por cada uno), publica `OrganizationDeleted` y deja de aparecer en todas las consultas. Ningún proyecto creado a la vez sobrevive a su organización. La purga física a los 30 días se deja para después de V1.

**Ciclo de vida:** creada → activa → borrada (lógicamente) → purgada (futuro).

### Membership

**Responsabilidad:** qué rol tiene un usuario en una organización.

| Campo | Tipo SQL | Restricciones |
|---|---|---|
| `organization_id` | `uuid` | PK compuesta, FK |
| `user_id` | `uuid` | PK compuesta, FK, `ON DELETE CASCADE` |
| `role` | `text` | `OWNER`, `ADMIN`, `MEMBER` o `VIEWER` |
| `created_at`, `updated_at` | `timestamptz` | |
| `version` | `bigint` | |

**Índices:** PK `(organization_id, user_id)`, más `(user_id)` para listar "mis organizaciones".

**Reglas:**
- **Siempre hay al menos un `OWNER`.** Cualquier cambio que pueda dejar la organización sin dueño (degradar, expulsar o abandonar) toma antes un bloqueo `SELECT … FOR UPDATE` sobre la fila de `organizations`. Así, dos `OWNER` que se degradan el uno al otro a la vez no pueden dejarla huérfana.
- Solo un `OWNER` asigna o retira los roles `OWNER` y `ADMIN`.
- Un `ADMIN` gestiona `MEMBER` y `VIEWER`: los invita, les cambia el rol entre esos dos y los expulsa.
- **Un `OWNER` deshabilitado no cuenta como dueño** (OW-061). Una organización con `OWNER` y ninguno activo queda suspendida: todos sus monitores se pausan, sean de quien sean. Con otro `OWNER` activo, solo caen los que creó la cuenta deshabilitada ([`AccountSuspensions`](modules.md#organization)).
- Cualquier miembro puede abandonar la organización, salvo el último `OWNER`. Por lo mismo, puede bajarse su propio rol sin permiso de gestión; subírselo, nunca.
- Máximo `opswatch.limits.members-per-organization` miembros. La cuota cuenta también las [invitaciones](#invitation) pendientes sin caducar.
- **Un miembro entra solo aceptando una invitación** (OW-038), o creando la organización. No hay alta directa por email: `POST …/members` se retiró porque su `404` decía si un email tenía cuenta ([T-06](../security/threat-model.md)).

La matriz completa de permisos está en [Modelo de autorización](../security/authorization-model.md).

### Invitation

**Responsabilidad:** ofrecer a un email un rol en una organización, hasta que la persona la acepte con su cuenta. Es la única forma de sumar miembros (OW-038).

| Campo | Tipo SQL | Restricciones |
|---|---|---|
| `id` | `uuid` | PK |
| `organization_id` | `uuid` | FK sin cascada, como `memberships` |
| `email` | `text` | Normalizado (sin espacios y en minúsculas), de 3 a 254 caracteres. Es el que debe tener verificado quien acepta |
| `role` | `text` | `OWNER`, `ADMIN`, `MEMBER` o `VIEWER` (`CHECK`) |
| `token_hash` | `bytea` | SHA-256 del token, único. Nulo hasta el primer envío y de nuevo tras un reenvío, hasta que sale el email nuevo. El token en claro no se guarda nunca |
| `invited_by` | `uuid` | FK a `users`, `ON DELETE CASCADE`: si se borra a quien invitó, la invitación desaparece |
| `created_at`, `expires_at` | `timestamptz` | `expires_at` = alta o último reenvío + `opswatch.organization.invitations.ttl` (7 días) |
| `accepted_at`, `accepted_by` | `timestamptz`, `uuid` | `accepted_by` es FK a `users`, `ON DELETE SET NULL` |
| `revoked_at`, `revoked_by` | `timestamptz`, `uuid` | Ídem. Un `CHECK` impide estar aceptada y revocada a la vez |

**Índices:** único parcial `(organization_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL`, que garantiza una sola invitación pendiente por email y sirve el listado; único sobre `token_hash`; y los de la purga (`expires_at`, `accepted_at` y `revoked_at`, estos dos parciales).

**Estado** (no se guarda, se deduce): `ACCEPTED` o `REVOKED` si tiene la marca; si no, `PENDING` mientras `expires_at` esté en el futuro y `EXPIRED` después. La API solo muestra las `PENDING` y las `EXPIRED`.

**Reglas:**
- **Una caducada sigue pendiente** hasta que alguien la reenvía (token nuevo y 7 días más) o la revoca: el índice impide invitar otra vez, y el `409` remite a reenviar. No cuenta para la cuota.
- Las transiciones (aceptar, revocar, reenviar) son `UPDATE … WHERE accepted_at IS NULL AND revoked_at IS NULL` con la fila de la organización bloqueada: una invitación acaba aceptada o revocada como mucho una vez. Orden de bloqueos: la organización antes que la invitación; el listener que genera el token solo toca la invitación y no forma ciclo.
- Aceptar exige una cuenta activa con ese email **verificado** (`UserDirectory.verifiedEmailOf`); si no, `invalid-token`. Después comprueba que no sea ya miembro (`409`) y la cuota otra vez, e inserta la membresía con el rol de la invitación.
- Se crea o se reenvía con el permiso para gestionar el rol invitado (`MembershipPolicy.toManage`): un `ADMIN` no invita a `ADMIN` ni a `OWNER`.
- **Una invitación no sobrevive al permiso de quien la hizo.** Al quitar a un miembro (expulsión o salida) o cambiarle el rol, `MembershipService` revoca en la misma transacción sus invitaciones abiertas, caducadas o no, cuyo rol su rol nuevo no puede dar (`MembershipPolicy.toManage`); todas si sale. `revoked_by` es quien hace el cambio. Cierra la escalada de un `OWNER` expulsado que deja invitado a un cómplice (T-11).
- Reenviar una caducada vuelve a contar para la cuota: comprueba que hay sitio, con la organización bloqueada, y da `422` si no.
- Una organización borrada deja sus invitaciones en la tabla, pero no se envían, no se aceptan y no se listan.
- Se borran 30 días después de caducar, aceptarse o revocarse (`opswatch.organization.invitations.retention`; [retención](../database/data-retention.md)).

**Ciclo de vida:** creada → (token enviado) → aceptada o revocada → purgada. O caducada → reenviada (vuelve a pendiente) o revocada.

### Project

**Responsabilidad:** agrupar monitores dentro de una organización.

| Campo | Tipo SQL | Restricciones |
|---|---|---|
| `id` | `uuid` | PK |
| `organization_id` | `uuid` | FK |
| `name` | `text` | De 1 a 100 caracteres, único por organización sin distinguir mayúsculas (entre los no borrados) |
| `description` | `text` | Opcional, máximo 500 caracteres |
| `created_at`, `updated_at`, `deleted_at` | `timestamptz` | |
| `version` | `bigint` | |

**Índices:** único `(organization_id, lower(name)) WHERE deleted_at IS NULL`, único `(id, organization_id)` (soporte de la FK compuesta de `monitors`) e `(organization_id) WHERE deleted_at IS NULL`.

**Reglas:**
- Máximo `opswatch.limits.projects-per-organization` proyectos no borrados por organización. Se comprueba al crear uno con la fila de la organización bloqueada (`SELECT … FOR UPDATE`), igual que el nombre: dos creaciones simultáneas se turnan.
- `name` y `description` siguen las reglas de caracteres del nombre de la organización.
- Borrarlo publica `ProjectDeleted`, y `monitoring` borra lógicamente sus monitores de forma asíncrona.
- Un monitor solo se crea con su proyecto bloqueado (`ProjectDirectory.lockActive`, `FOR SHARE`): sin eso, un monitor creado mientras se borra el proyecto podría quedar vivo después de la limpieza.

## 6. Módulo `monitoring`

La configuración (`Monitor`) y el estado de ejecución (`MonitorState`) están en **tablas separadas** porque se escriben con patrones opuestos:

- **Configuración:** la editan personas, pocas veces, con bloqueo optimista.
- **Estado:** lo escribe el motor en cada check, muchas veces por minuto.

En una sola fila, cada check incrementaría `version` y casi toda edición humana fallaría con un conflicto. Separadas, cada una tiene la estrategia de concurrencia adecuada.

### Monitor

**Responsabilidad:** qué comprobar, cada cuánto y qué se considera correcto.

| Campo | Tipo Java | Tipo SQL | Restricciones y valor por defecto |
|---|---|---|---|
| `id` | `UUID` | `uuid` | PK |
| `organizationId` | `UUID` | `uuid` | Denormalizado para autorizar en un solo salto. Coherencia garantizada por FK compuesta con `projects` |
| `projectId` | `UUID` | `uuid` | FK compuesta `(project_id, organization_id)` |
| `name` | `String` | `text` | De 1 a 100 caracteres, único por proyecto (entre los no borrados) |
| `url` | `URI` | `text` | Máximo 2048 caracteres. Tiene que pasar `TargetPolicy` ([SSRF](../security/ssrf-protection.md)) |
| `httpMethod` | `ProbeMethod` | `text` | `GET` (por defecto) o `HEAD` |
| `expectedStatusMin` / `expectedStatusMax` | `int` | `smallint` | Rango de 100 a 599, `min ≤ max`. Por defecto 200–299 |
| `intervalSeconds` | `int` | `integer` | De 30 a 3600. Por defecto 60 |
| `timeoutMs` | `int` | `integer` | De 1000 a 30000, y menor que `intervalSeconds × 1000`. Por defecto 10000 |
| `degradedThresholdMs` | `Integer` | `integer` | Opcional, de 1 a `timeoutMs`. Si la respuesta es correcta pero más lenta, el check es `DEGRADED` |
| `followRedirects` | `boolean` | `boolean` | Por defecto `true`. Máximo 5 saltos |
| `failureThreshold` | `int` | `smallint` | De 1 a 10. Por defecto 3 |
| `recoveryThreshold` | `int` | `smallint` | De 1 a 10. Por defecto 2 |
| `requestHeaders` | `byte[]` | `bytea` | Máximo 10 headers, cifrados con AES-256-GCM (OW-022). Los valores nunca se devuelven por la API |
| `createdBy` | `UUID` | `uuid` | FK → `users`, `ON DELETE SET NULL` |
| `createdAt`, `updatedAt`, `deletedAt` | `Instant` | `timestamptz` | |
| `version` | `Long` | `bigint` | |

**Reglas:**
- No hay campo `enabled`: si un monitor está pausado lo dice `MonitorState.status = PAUSED`, la única fuente. Dos campos para lo mismo podrían contradecirse.
- Máximo `opswatch.limits.monitors-per-organization` monitores no borrados (pausados incluidos) por organización. Se comprueba al crear uno, serializado por organización con un advisory lock (espacio `MONITORS_OF_ORGANIZATION` de `LockSpace`).
- Las invariantes se comprueban sobre el estado resultante de cada cambio, no solo sobre los campos que llegan.
- La URL se valida al crear y al editar: sintaxis, esquema, puerto y resolución DNS actual. La validación de seguridad definitiva ocurre en cada conexión.
- Los nombres de header no pueden estar en la lista de bloqueados (`Host`, `Content-Length`, `Connection`, `Transfer-Encoding`, `Proxy-*`, `Cookie` y los de metadata cloud; ver [SSRF](../security/ssrf-protection.md#capa-4-restricciones-de-la-petición)). Nombres y valores no pueden contener `CR` ni `LF`.
- **Suspendido (OW-061):** un monitor está suspendido cuando su `createdBy` tiene la cuenta `DISABLED` o su organización no tiene ningún `OWNER` activo. `SuspendedMonitorsJob` lo pausa solo; mientras la suspensión dure, `resume` da `409 business-rule-violation`. Si `createdBy` es nulo (la cuenta se borró), solo cuenta la organización. Reactivar la cuenta no lo reanuda.
- Cambiar `intervalSeconds` reprograma `next_check_at`, salvo si el monitor está pausado. Cambiar la URL no reinicia el estado: los siguientes checks lo corrigen de forma natural.
- Los headers se cifran con el id del monitor en el dato asociado, de forma explícita en el servicio y no con un `AttributeConverter`, que al leer no conoce el id ([cifrado](../security/security-architecture.md#cifrado-de-datos-sensibles-en-la-base-de-datos)).

**Ciclo de vida:**

```mermaid
stateDiagram-v2
    [*] --> Active: crear
    Active --> Paused: pause
    Paused --> Active: resume
    Active --> Deleted: delete
    Paused --> Deleted: delete
    Deleted --> [*]: purga de checks y fila (job)
```

### MonitorState

**Responsabilidad:** estado de ejecución del monitor. Solo lo escribe `monitoring` (el motor y las acciones de pausa, reanudación y borrado), siempre con la fila bloqueada (`SELECT … FOR UPDATE`).

| Campo | Tipo SQL | Notas |
|---|---|---|
| `monitor_id` | `uuid` | PK y FK → `monitors` |
| `status` | `text` | `PENDING`, `UP`, `DEGRADED`, `DOWN` o `PAUSED` |
| `status_changed_at` | `timestamptz` | Instante de la última transición |
| `consecutive_failures` | `integer` | Se pone a cero con cada éxito |
| `consecutive_successes` | `integer` | Se pone a cero con cada fallo |
| `last_checked_at` | `timestamptz` | |
| `last_check_status` | `text` | `UP`, `DEGRADED` o `DOWN` |
| `last_http_status` | `smallint` | |
| `last_response_time_ms` | `integer` | |
| `last_failure_reason` | `text` | |
| `next_check_at` | `timestamptz` | **Nulo significa no programado** (pausado o borrado) |
| `updated_at` | `timestamptz` | |

**Índice clave:** `(next_check_at) WHERE next_check_at IS NOT NULL`. Es el índice que usa el scheduler ([motor](monitoring-engine.md#algoritmo-de-programación)).

**Máquina de estados del monitor:**

```mermaid
stateDiagram-v2
    [*] --> PENDING: crear o reanudar
    PENDING --> UP: check UP
    PENDING --> DEGRADED: check DEGRADED
    UP --> DEGRADED: check DEGRADED
    DEGRADED --> UP: check UP
    PENDING --> DOWN: fallos consecutivos >= failureThreshold
    UP --> DOWN: fallos consecutivos >= failureThreshold
    DEGRADED --> DOWN: fallos consecutivos >= failureThreshold
    DOWN --> UP: éxitos consecutivos >= recoveryThreshold (último UP)
    DOWN --> DEGRADED: éxitos consecutivos >= recoveryThreshold (último DEGRADED)
    PENDING --> PAUSED: pause
    UP --> PAUSED: pause
    DEGRADED --> PAUSED: pause
    DOWN --> PAUSED: pause
    PAUSED --> PENDING: resume
```

| Estado actual | Resultado del check | Condición | Nuevo estado | Evento |
|---|---|---|---|---|
| `PENDING`, `UP` o `DEGRADED` | `UP` | — | `UP` | — |
| `PENDING`, `UP` o `DEGRADED` | `DEGRADED` | — | `DEGRADED` | — |
| `PENDING`, `UP` o `DEGRADED` | `DOWN` | `consecutive_failures < failure_threshold` | sin cambio | — |
| `PENDING`, `UP` o `DEGRADED` | `DOWN` | `consecutive_failures ≥ failure_threshold` | `DOWN` | `MonitorWentDown` |
| `DOWN` | `DOWN` | — | `DOWN` | — |
| `DOWN` | `UP` o `DEGRADED` | `consecutive_successes < recovery_threshold` | `DOWN` | — |
| `DOWN` | `UP` o `DEGRADED` | `consecutive_successes ≥ recovery_threshold` | `UP` o `DEGRADED` | `MonitorRecovered` |
| cualquiera | pause | — | `PAUSED` | `MonitorPaused` (`cause = REQUEST`, con `pausedBy`) |
| cualquiera menos `PAUSED` | monitor suspendido (OW-061) | su creador está deshabilitado, o su organización no tiene `OWNER` activo | `PAUSED` | `MonitorPaused` (`cause = ACCOUNT_DISABLED`, sin `pausedBy`) |
| `PAUSED` | resultado de un check que ya estaba en vuelo | — | `PAUSED` | — (el check se guarda y el estado no cambia) |
| cualquiera | resultado de un check que empezó antes de `status_changed_at` | en vuelo durante una pausa y una reanudación | sin cambio | — (el check se guarda; pertenece al monitor de antes de reanudarlo) |

Notas:
- `UP` ↔ `DEGRADED` cambia de inmediato y no genera incidentes. La degradación se ve en el dashboard pero no despierta a nadie en V1.
- Un monitor nuevo que falla sus primeros checks pasa de `PENDING` a `DOWN` y abre un incidente. Es intencional: una URL mal escrita es un problema que el usuario tiene que ver.
- La comparación usa `≥`: si se baja el umbral mientras el monitor está fallando, la transición ocurre en el siguiente check.
- Esta lógica es una función pura (`StateTransition.apply(status, failures, successes, result, settings)`), probada con tests unitarios exhaustivos.
- El instante de una transición (`status_changed_at`) es el inicio del check que la provoca, igual que `checked_at` y `last_checked_at`.

### MonitorCheck

**Responsabilidad:** registro inmutable de una ejecución.

| Campo | Tipo SQL | Notas |
|---|---|---|
| `monitor_id` | `uuid` | PK compuesta, FK → `monitors` |
| `checked_at` | `timestamptz` | PK compuesta. Instante en que empezó el check |
| `status` | `text` | `UP`, `DEGRADED` o `DOWN` |
| `http_status` | `smallint` | Nulo si no hubo respuesta |
| `response_time_ms` | `integer` | Tiempo hasta recibir los headers de la respuesta final. Nulo si no hubo respuesta |
| `failure_reason` | `text` | Nulo si el check fue `UP` o `DEGRADED` |
| `error_detail` | `text` | Máximo 255 caracteres, genérico, sin datos del cuerpo de la respuesta |

**Índices:** PK `(monitor_id, checked_at)`, que sirve para "los últimos checks de un monitor" y para las ventanas de uptime, y BRIN sobre `checked_at` para la retención.

**Reglas:** solo se inserta (append-only). Nunca se actualiza. Se purga según la [política de retención](../database/data-retention.md).

**`FailureReason`:**

| Valor | Cuándo |
|---|---|
| `TIMEOUT` | No hubo respuesta completa de headers antes de `timeoutMs` |
| `DNS_FAILURE` | El nombre no resolvió |
| `CONNECTION_FAILED` | Conexión rechazada, sin ruta, reseteada |
| `TLS_FAILURE` | Handshake fallido, certificado inválido o caducado, nombre no coincide |
| `UNEXPECTED_STATUS` | Hubo respuesta, pero con un código fuera del rango esperado |
| `TOO_MANY_REDIRECTS` | Más de 5 redirects, o un bucle |
| `TARGET_BLOCKED` | El destino, o un redirect, resolvió a una IP bloqueada por la política SSRF |
| `PROTOCOL_ERROR` | Respuesta HTTP malformada, headers demasiado grandes, `Location` inválido |

Un error **interno** de OpsWatch (un bug, la base de datos caída al guardar) **no** es un check `DOWN`. Se registra como métrica y en el log, sin tocar el estado del monitor. Culpar al servicio monitoreado de un fallo propio abriría incidentes falsos.

## 7. Módulo `incident`

### Incident

**Responsabilidad:** representar un periodo de caída con su ciclo de vida humano (reconocer y resolver).

| Campo | Tipo SQL | Notas |
|---|---|---|
| `id` | `uuid` | PK |
| `organization_id` | `uuid` | FK. Denormalizado para autorizar y listar |
| `project_id` | `uuid` | FK compuesta con `organization_id` |
| `monitor_id` | `uuid` | FK → `monitors` |
| `monitor_name` | `text` | Copia del nombre al abrir. El historial se lee bien aunque el monitor se renombre o se borre |
| `status` | `text` | `OPEN`, `ACKNOWLEDGED` o `RESOLVED` |
| `cause` | `text` | `FailureReason` del check que provocó la transición |
| `cause_http_status` | `smallint` | Si aplica |
| `opened_at` | `timestamptz` | Instante de la transición a `DOWN` |
| `acknowledged_at`, `acknowledged_by` | `timestamptz`, `uuid` | |
| `resolved_at`, `resolved_by` | `timestamptz`, `uuid` | `resolved_by` es el usuario que pausó o borró el monitor. Es nulo en la recuperación automática |
| `resolution` | `text` | `AUTO_RECOVERED`, `MONITOR_PAUSED` o `MONITOR_DELETED`. No hay resolución manual en V1 ([por qué](incident-lifecycle.md#por-qué-no-hay-resolución-manual-r6)) |
| `created_at`, `updated_at` | `timestamptz` | |
| `version` | `bigint` | |

**Índices:**
- Único parcial `(monitor_id) WHERE status <> 'RESOLVED'`. **Como mucho un incidente activo por monitor**, garantizado por la base de datos.
- `(organization_id, opened_at DESC)` y `(monitor_id, opened_at DESC)`.

**Reglas, estados y casos límite:** en [Ciclo de vida de incidentes](incident-lifecycle.md).

### IncidentTimelineEntry

| Campo | Tipo SQL | Notas |
|---|---|---|
| `id` | `uuid` | PK |
| `incident_id` | `uuid` | FK |
| `type` | `text` | `OPENED`, `ACKNOWLEDGED` o `RESOLVED` |
| `actor_user_id` | `uuid` | Nulo si el actor es el sistema |
| `occurred_at` | `timestamptz` | |
| `note` | `text` | Opcional, máximo 500 caracteres. El acknowledge acepta una nota |

**Índice:** `(incident_id, occurred_at)`.

## 8. Módulo `notification`

### NotificationChannel

| Campo | Tipo SQL | Notas |
|---|---|---|
| `id` | `uuid` | PK |
| `organization_id` | `uuid` | FK |
| `project_id` | `uuid` | Opcional. Nulo significa que el canal recibe los incidentes de todos los proyectos. FK compuesta con `organization_id` |
| `name` | `text` | De 1 a 100 caracteres |
| `type` | `text` | `EMAIL` o `WEBHOOK` |
| `config_ciphertext` | `bytea` | JSON cifrado. EMAIL: `{"recipients": [...]}` (máximo 10). WEBHOOK: `{"url": "...", "signingSecret": "..."}` |
| `enabled` | `boolean` | |
| `created_at`, `updated_at` | `timestamptz` | |
| `version` | `bigint` | |

**Reglas:**
- Máximo `opswatch.limits.channels-per-organization` canales.
- La URL de un webhook pasa `TargetPolicy` y **tiene que ser `https`**.
- El secreto de firma lo genera el servidor (32 bytes), se muestra una sola vez al crear el canal y se puede rotar.
- Hay un endpoint que envía una notificación de prueba: crea una entrega `TEST` que procesa el mismo worker (OW-036). Con un canal de email rige la misma regla de entrega que con un aviso: sin ningún destinatario entregable, la prueba acaba `FAILED` con `no confirmed recipients`.
- **Un canal de email solo envía a los destinatarios entregables** (OW-046, T-35): ver [`RecipientConfirmation`](#recipientconfirmation). Las direcciones siguen cifradas dentro de `config_ciphertext`; `channel_recipients` solo relaciona el canal con su confirmación.
- Un canal limitado a un proyecto se borra, con sus entregas, cuando se borra el proyecto (listener de `ProjectDeleted`, OW-035); todos los de una organización, cuando se borra la organización (`OrganizationDeleted`).
- El borrado es físico, con sus entregas: no hay `deleted_at`. Todos los canales cuentan para la cuota, también los deshabilitados.
- La API devuelve la configuración enmascarada a todo lector: los destinatarios como `{ "address": "o***@example.com", "confirmed": true, "optedOut": false }` y la URL solo con su origen (`https://hooks.example.com/…`). `confirmed` es «entregable ahora», no un estado guardado, y es `false` para una baja; `optedOut` sí es el estado de la fila (OW-049). El tipo no cambia nunca, y una URL nueva conserva el secreto.

### RecipientConfirmation

**Responsabilidad:** saber si una dirección de un canal de email aceptó recibir los avisos de una organización, para que OpsWatch no sirva de relé de correo a direcciones ajenas (T-35). Se crea con la primera aparición de la dirección en un canal de la organización y la comparten todos los canales que la listen.

| Campo | Tipo SQL | Restricciones |
|---|---|---|
| `id` | `uuid` | PK |
| `organization_id` | `uuid` | FK sin cascada, como `notification_channels` |
| `address_fingerprint` | `bytea` | HMAC-SHA256 de la dirección normalizada, con `opswatch.security.fingerprint.key` y el propósito `notification.recipient`. Es por lo que se busca la fila sin descifrar nada |
| `address_ciphertext` | `bytea` | La dirección, cifrada con `SecretCipher` y como dato asociado `recipient_confirmations.address:` + `id`: movida a otra fila, no descifra |
| `status` | `text` | `PENDING`, `CONFIRMED` u `OPTED_OUT` (`CHECK`, `ck_recipient_confirmations_status`; `OPTED_OUT` es de OW-049) |
| `token_hash` | `bytea` | SHA-256 del token, único. Nulo mientras no hay un envío en curso: al pedir la confirmación, al confirmar y hasta que sale el email. El token en claro no se guarda nunca |
| `requested_at`, `requested_by` | `timestamptz`, `uuid` | La última vez que se pidió la confirmación y quién. `requested_by` es FK a `users`, `ON DELETE SET NULL`. Sobre ellas se cuentan el límite de 24 h y los presupuestos por hora |
| `expires_at` | `timestamptz` | Hasta cuándo vale el token: el envío + `opswatch.notification.recipients.ttl` (7 días) |
| `confirmed_at` | `timestamptz` | Un `CHECK` exige que `CONFIRMED` lo lleve |
| `opted_out_at` | `timestamptz` | Cuándo se dio de baja. Un `CHECK` (`ck_recipient_confirmations_opted_out`) exige que `OPTED_OUT` lo lleve. Al deshacer la baja se conserva, como rastro de la última |
| `created_at` | `timestamptz` | |

**Índices:** único `(organization_id, address_fingerprint)`, que garantiza una confirmación por organización y dirección; único sobre `token_hash`; y `(organization_id, requested_at)` y `(requested_by, requested_at)` para los presupuestos.

**`channel_recipients`** (`channel_id`, `confirmation_id`, PK de las dos, `ON DELETE CASCADE` hacia el canal y hacia la confirmación) dice qué canal usa qué confirmación. Responde si algo usa todavía una dirección sin descifrar la configuración de todos los canales, que es lo que necesita la purga.

**Regla de entrega.** Una dirección es **entregable** si **tiene fila**, **no está `OPTED_OUT`** y su confirmación está `CONFIRMED` o ahora es de un miembro de la organización con la cuenta `ACTIVE` y el email verificado (`OrganizationDirectory.verifiedMemberEmails`). Los miembros **no se guardan**: se calculan al enviar y al listar. Un `CONFIRMED` guardado al detectar al miembro seguiría valiendo después de que saliera. `OPTED_OUT` gana a todo, también a la pertenencia. La consulta devuelve la dirección con el id de su confirmación, porque con él se calculan los tokens de baja de su mensaje. Sin fila no hay id ni token, así que un miembro de un canal anterior a OW-046 que no pasó por `sync` no recibe hasta un `resend` o un `PATCH`. El `DeliveryWorker` la comprueba justo antes de enviar, fuera de transacción, y envía solo a los entregables, en el orden del canal, un mensaje por destinatario.

**Reglas:**
- **Pedir la confirmación** ocurre en la transacción que crea el canal, cambia sus destinatarios o reenvía (`RecipientConfirmations.sync`): fija `requested_at` y `requested_by`, pone `token_hash` a nulo (el token anterior deja de servir) y publica `RecipientConfirmationRequested` ([eventos](events.md)). Solo se pide a las `PENDING` que no son de un miembro verificado.
- **Límites.** Una petición por dirección y organización cada 24 h (`request-interval`), con un `UPDATE` condicionado a `requested_at`. Además, 20 por hora por organización y 20 por hora por usuario, compartidos por crear, cambiar y reenviar, contados en la base con el bloqueo de la organización tomado. Si se agota el presupuesto, el canal se guarda igual y las direcciones que no caben quedan pendientes, sin pedir.
- **Enviar** lo hace el listener después del commit: genera el token, guarda su hash y envía, solo si la confirmación sigue `PENDING` con ese mismo `requested_at` y el canal la sigue listando. Un reintento de la misma petición envía con un token nuevo; el de una petición anterior no envía nada.
- **Confirmar** (`POST /api/v1/notification-recipients/confirm`) es un `UPDATE` sobre `token_hash`, `PENDING` y `expires_at` futuro: pasa a `CONFIRMED`, fija `confirmed_at` y borra el hash, así que el token sirve una vez.
- **Darse de baja** (`POST …/unsubscribe` y `POST …/one-click-unsubscribe`, OW-049) es un `UPDATE … RETURNING` condicionado sobre una fila: `PENDING` o `CONFIRMED` pasa a `OPTED_OUT`, fija `opted_out_at` y deja `token_hash` y `expires_at` en `NULL`, así que una confirmación en curso deja de servir. Sobre una que ya es `OPTED_OUT` no cambia nada y responde igual. Un `OPTED_OUT` no recibe peticiones de confirmación (`request` solo actúa sobre `PENDING`) ni lo toca `resend`.
- **Deshacer la baja** (`POST …/resubscribe`) pasa `OPTED_OUT` a `CONFIRMED` con `confirmed_at = now`, y no hace nada en cualquier otro estado. Deja la dirección `CONFIRMED` aunque fuera de un miembro: equivale a confirmar, porque quien lo hace tiene un token que solo llega a su buzón.
- **Los tokens de baja no se guardan.** `ous_` y `ouc_` se derivan del id con `Fingerprints` y un propósito propio cada uno (`notification.recipient.unsubscribe` y `notification.recipient.one-click`): `UnsubscribeTokens`. `ouc_` solo da de baja ([guía](../api/email-notices.md)).
- **Orden de bloqueos:** el bloqueo `CHANNELS_OF_ORGANIZATION`, después las filas de `recipient_confirmations` y al final la fila del canal, que `update` escribe en el `flush` (`@Version`). Confirmar, dar de baja, deshacerla y el listener tocan cada uno una sola fila con un `UPDATE` y no esperan nada más, así que no forman ciclo. Una baja que confirma mientras el listener adjunta un token gana: el `UPDATE` del listener exige `PENDING`. Si confirma mientras el worker ya leyó los entregables, ese aviso puede salir una vez más: se acepta, como en cualquier lista de supresión con lectura previa al envío.
- Borrar un canal borra sus referencias en cascada, y las confirmaciones que ya no usa nadie caen con la purga: a las 24 h de su última petición, **también las `CONFIRMED`** pero **nunca las `OPTED_OUT`**, que son una lista de supresión y se guardan hasta que se borra la organización (si la purga las borrara, quitar la dirección y volver a añadirla reabriría los envíos). Quitar una dirección confirmada y volver a añadirla más tarde pide confirmar otra vez ([retención](../database/data-retention.md)). Borrar la organización las borra al momento (`OrganizationDeleted`), y el listener no envía por una organización borrada.
- La dirección nunca sale de la base en claro, ni en los logs: los eventos de seguridad llevan `EmailHash` ([observabilidad](../devops/observability.md#eventos-de-seguridad)).
- Los canales que ya existían antes de OW-046 no tienen filas: sus direcciones salen con `confirmed: false` hasta que alguien cambia los destinatarios o reenvía.

**Ciclo de vida:** creada (`PENDING`, sin pedir) → pedida → token enviado → `CONFIRMED`; o pedida otra vez (24 h después) → purgada si ningún canal la usa. Desde `PENDING` o `CONFIRMED` se puede pasar a `OPTED_OUT` (baja), y de `OPTED_OUT` solo se sale a `CONFIRMED` (deshacerla); la purga no la toca.

### NotificationDelivery

| Campo | Tipo SQL | Notas |
|---|---|---|
| `id` | `uuid` | PK |
| `channel_id` | `uuid` | FK, `ON DELETE CASCADE` |
| `incident_id` | `uuid` | FK. Nulo solo en las entregas `TEST` |
| `event_type` | `text` | `INCIDENT_OPENED`, `INCIDENT_RESOLVED` o `TEST` (prueba del canal, sin incidente) |
| `status` | `text` | `PENDING`, `SENT` o `FAILED` |
| `attempts` | `integer` | |
| `next_attempt_at` | `timestamptz` | |
| `last_attempt_at` | `timestamptz` | |
| `last_error` | `text` | Máximo 255 caracteres |
| `created_at`, `sent_at` | `timestamptz` | |

**Índices:** único `(channel_id, incident_id, event_type)`, que da la idempotencia ante eventos duplicados (las entregas `TEST` tienen `incident_id` nulo y no chocan entre sí), y parcial `(next_attempt_at) WHERE status = 'PENDING'`.

**Reglas:** como mucho 6 intentos, con backoff de 0 s, 30 s, 2 min, 10 min, 30 min y 1 h. Después, `FAILED`. Un canal deshabilitado no envía: su entrega pasa a `FAILED` con `channel disabled`. Un canal de email sin ningún destinatario entregable tampoco: `FAILED` con `no confirmed recipients` en el primer intento y sin reintentos, como `channel disabled`. Si hay entregables, solo se envía a ellos y el resto se omite sin error. La entrega es at-least-once: el webhook lleva el id de la entrega para que el receptor descarte duplicados.

## 9. Módulo `audit`

### AuditLogEntry

Una fila de `audit_log_entries`: quién hizo qué, sobre qué y cuándo (OW-040, T-07). Es un `record` de `audit.domain` que se escribe con `JdbcClient` (el repositorio solo inserta, lee la página y purga), no una entidad JPA: nunca se carga para modificarla.

| Campo | Tipo SQL | Notas |
|---|---|---|
| `id` | `uuid` | PK, UUIDv7 de `IdGenerator` |
| `organization_id` | `uuid` | **Sin FK.** La entrada sobrevive a la organización, que se borra de forma lógica, hasta la purga |
| `occurred_at` | `timestamptz` | El `occurredAt` del evento, truncado a microsegundos al escribir |
| `actor_user_id` | `uuid` | **Sin FK.** Nulo si no hubo usuario: el titular de un buzón que confirma o se da de baja no tiene cuenta, o la pausa de un monitor suspendido (`monitor.paused` con `cause` `account-disabled`) |
| `action` | `text` | Del catálogo cerrado (`AuditAction`), con la forma `^[a-z]+\.[a-z_]+$`: `member.role_changed` |
| `target_type` | `text` | `organization`, `invitation`, `member`, `project`, `monitor`, `channel` o `recipient` |
| `target_id` | `uuid` | El id del objeto. Para `member.*`, el del usuario; para `recipient.*`, el de la confirmación (que representa la dirección) |
| `details` | `jsonb` | Un objeto con lo que define cada acción. `{}` si la acción lo dice todo |
| `request_id` | `text` | El `X-Request-Id` de la petición, de hasta 64 caracteres. Nulo fuera de una petición HTTP, como en las bajas en cascada |

**Índices:** `(organization_id, occurred_at DESC, id DESC)` para leer, y `(occurred_at)` para la purga.

**Reglas:**
- **Atómica con la acción** (fail-closed): se escribe en la transacción de la acción con un listener síncrono. Si la acción se revierte, la entrada también, y si la entrada falla, la acción falla ([eventos](events.md#audit-el-audit-log-ow-040)).
- **Una entrada por objeto afectado, y solo si algo cambió.** Un `PATCH` que deja el nombre igual, un cambio de rol al mismo rol o una baja repetida no dejan entrada. Borrar una organización deja la suya y una por cada proyecto, monitor y canal que se va con ella, cada una con su causa.
- **Solo se añade.** Nada edita ni borra entradas, salvo la purga por antigüedad (365 días, [retención](../database/data-retention.md)). No hay endpoint de escritura.
- **El actor es quien hizo la acción.** En una cascada, quien borró el proyecto o la organización. En `member.joined`, el que se une; en `member.left`, el que se va (`member.removed` y `member.left` son un mismo evento, `MemberRemoved`, y se distinguen porque en el segundo el actor es el propio miembro).
- **`details` nunca lleva un secreto, una URL, una dirección de email ni un token.** Cada acción tiene su `record` de detalles, y lo que no está en él no llega a la tabla. Lo que sí lleva son nombres (de proyectos, monitores y canales borrados, de canales creados, y el nombre anterior y el nuevo de la organización): son etiquetas que ven todos los miembros, y una entrada con solo el id no le sirve a quien la lee después del borrado. Se guardan 365 días después de borrar lo nombrado.
- **`request_id` es un dato, no una prueba:** lo elige el cliente.
- **Solo lo leen `OWNER` y `ADMIN`** (`AUDIT_READ`). Las entradas de una organización borrada no se leen por la API (`404`); se conservan hasta la purga, para soporte.
- El catálogo de acciones, con sus `details`, y el endpoint están en el [catálogo de endpoints](../api/endpoints-v1.md#audit-log-audit).

## 10. Entidades evaluadas y aplazadas

| Entidad | Para qué | Etapa | Por qué no ahora |
|---|---|---|---|
| `AlertRule` | Condiciones de aviso más ricas que "incidente → todos los canales": avisar solo si la caída dura más de N minutos, escalado, horarios | Fase 9 o posterior, si hay demanda | En V1 la regla es implícita y cubre el caso principal. Un motor de reglas sin casos reales es abstracción prematura |
| `MaintenanceWindow` | No abrir incidentes y excluir del uptime durante un mantenimiento planificado | Fase 8 | Afecta al cálculo del uptime y a las páginas de estado, que llegan en esa fase |
| `StatusPage` | Página pública de una organización con slug propio | Fase 8 | Exige lectura anónima, cache y consideraciones de privacidad |
| `StatusPageComponent` | Qué monitores aparecen en una página de estado y con qué nombre público | Fase 8 | Depende de `StatusPage` |
| `MonitorCheckRollup` | Agregados por hora para el uptime de ventanas largas | Fase 9, si los benchmarks lo piden | Con 30 días de datos crudos y la PK adecuada, las consultas de V1 son baratas ([retención](../database/data-retention.md)) |
| `ApiKey` | Acceso programático por organización | Después de V1 | Con JWT basta para la API de V1 |
