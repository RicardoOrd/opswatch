# Observabilidad

Estado: diseño inicial · Última revisión: 2026-12-28

Sin mediciones, la evolución de la arquitectura sería opinión. Por eso las métricas del motor existen **desde la Fase 3**, aunque el stack de Prometheus y Grafana llegue en la Fase 7.

| Pilar | V1 (Fases 0–6) | Fase 7 | Etapa 3 y posteriores |
|---|---|---|---|
| Logs | JSON estructurado con `requestId`, a stdout, con rotación de Docker | Igual. Loki opcional | Agregación centralizada |
| Métricas | Micrometer y `/actuator/prometheus` en el puerto de management | Prometheus y Grafana en Compose, dashboards y alertas | Por servicio |
| Trazas | No | OpenTelemetry con muestreo bajo, para practicar y ver las consultas | **Imprescindibles** entre servicios |
| Salud | `liveness` y `readiness` de Actuator | Igual | Igual por servicio |

## Logs

### Formato

- `local` y `test`: texto legible.
- `staging` y `production`: **JSON** con el logging estructurado nativo de Spring Boot (`logging.structured.format.console=ecs`), sin dependencias extra. Se escribe en stdout y Docker se encarga de la rotación (`max-size: 10m`, `max-file: 5`).

### Campos de contexto (MDC)

| Campo | De dónde sale | Cuándo |
|---|---|---|
| `requestId` | `RequestIdFilter` (lo reutiliza de `X-Request-Id` si es válido o lo genera) | Toda petición HTTP |
| `userId` | `CurrentUser`, después de autenticar | Peticiones autenticadas |
| `organizationId` | Caso de uso, después de resolver el tenant | Cuando aplica |
| `monitorId` | Motor de checks | Cada ejecución de check |
| `traceId`, `spanId` | Micrometer Tracing | Desde la Fase 7 |
| `event.category` | Explícito | `security` en los eventos de seguridad |

En los virtual threads del motor, el MDC se fija al principio de cada tarea y se limpia en un `finally`: no se hereda del dispatcher.

### Niveles

| Nivel | Uso |
|---|---|
| `ERROR` | Algo que requiere actuar: fallo inesperado, error interno en un check, publicación de evento que falla una y otra vez |
| `WARN` | Anomalía recuperable: un reintento de entrega, un bloqueo de SSRF, un rate limit alcanzado |
| `INFO` | Hitos del ciclo de vida: arranque, migraciones, transiciones de monitor (`DOWN` y recuperado), incidentes, despliegues |
| `DEBUG` | Diagnóstico en local. Nunca activo por defecto en producción |

**No** se registra un `INFO` por cada check: a 167 checks por segundo sería ruido caro. Los checks individuales están en `monitor_checks` y en las métricas.

### Lo que nunca aparece en un log

Contraseñas, hashes, tokens (access y refresh), cookies, valores de headers de monitores, configuración de canales (URL de webhooks, secretos, destinatarios), cuerpos de peticiones de autenticación y la query string de las URL de monitores. Detalle y tests en [Arquitectura de seguridad](../security/security-architecture.md#9-logs-y-datos-sensibles).

### Eventos de seguridad

Se registran con `event.category=security` para poder filtrarlos:

- `auth.register.requested` (`event.outcome` `new` o `existing`, email con hash e IP: el único sitio donde queda dicho cuál de los dos fue, nunca en la respuesta), `auth.email.verified` (usuario, email con hash e IP), `auth.email.verification_failed` (IP: un token inválido, usado, caducado o sustituido), `auth.email.verification_resent` (usuario, email con hash e IP; solo cuando se encoló un email) y `auth.login.unverified` (usuario, email con hash e IP: la contraseña correcta de una cuenta sin verificar). Nunca llevan el token (OW-037);
- `auth.register.rejected` (nivel `INFO`, OW-061), con `event.outcome=closed` y `client.address`: alguien intentó registrarse con el registro cerrado ([runbook 7.4](runbook.md#74-emails-que-no-llegan)). Lleva la IP y nada más: el email no se llegó a leer. Uno por petición rechazada, y las peticiones pasan antes por el límite de registro por IP. Una ráfaga es el abuso que motivó cerrarlo, o un cliente que no sabe que está cerrado;
- `auth.login.failed` (email con hash, IP), `auth.refresh.reuse_detected`, `auth.rate_limited` (límite, IP y, según el límite, el hash del email o el id del usuario; uno por ráfaga, no por petición rechazada);
- `auth.password.changed` (usuario, IP y sesiones revocadas) y `auth.password.change_failed` (usuario e IP, con la contraseña actual incorrecta);
- `auth.password.reset_requested` (`event.outcome` `requested` o `no-active-account`, email con hash, IP y usuario si hay cuenta: el único sitio donde queda dicho cuál de los dos fue, nunca en la respuesta), `auth.password.reset` (usuario, email con hash, IP y sesiones revocadas) y `auth.password.reset_failed` (IP: un token inválido, usado, caducado, sustituido o de una cuenta deshabilitada). Nunca llevan el token ni la contraseña (OW-047);
- `org.invitation.created`, `org.invitation.resent` y `org.invitation.revoked` (el usuario que actúa, la organización, la invitación, el rol invitado y el email con hash), `org.invitation.accepted` (lo mismo; el usuario es quien acepta) y `org.invitation.rate_limited` (`event.reason` `invitations-per-user` o `invitations-per-organization`, usuario y organización: uno por ráfaga y clave, no por petición rechazada, nivel `WARN`). Nunca llevan el token ni el email en claro (OW-038). `org.invitation.revoked` lleva `event.reason=inviter-lost-permission` cuando no la revoca nadie a mano sino la organización, al expulsar a quien la hizo, al salir él o al bajarle el rol a uno que ya no puede dar el rol invitado (el usuario del evento es quien hace el cambio; hay un evento por invitación revocada); la revocación manual no lleva `event.reason`;
- `org.invitation.accept_failed` (usuario). Su `event.reason` dice por qué no sirvió el token, y es **interno: nunca sale en la respuesta**, que es siempre el mismo `400 invalid-token`. Valores: `malformed` (no tiene la forma de un token de invitación), `unknown` (ningún hash coincide), `organization-gone` (organización borrada), `replaced` (un reenvío cambió el token mientras tanto), `not-pending` (caducada, revocada o ya aceptada) y `email-mismatch` (la cuenta no tiene verificado el email invitado). Una ráfaga de `unknown` o `malformed` desde un mismo usuario es alguien probando tokens; `email-mismatch`, un token reenviado a otra persona;
- `notification.recipient.confirmation_requested` (usuario que pide, organización, canal, id de la confirmación como `confirmation.id` y la dirección como `recipient.email.hash`, nunca en claro: uno por dirección pedida, al crear un canal, cambiar sus destinatarios o reenviar), `notification.recipient.confirmed` (organización, `confirmation.id` e IP; sin la dirección, que quien confirma no ha revelado) y `notification.recipient.confirm_failed` (IP, y un `event.reason` **interno: nunca sale en la respuesta**, que es siempre el mismo `400 invalid-token`). Valores: `malformed` (no tiene la forma de un token de confirmación), `unknown` (ningún hash coincide: desconocido, ya usado o sustituido por una petición nueva) y `expired` (el token existe pero caducó). Una ráfaga de `unknown` o `malformed` desde una IP es alguien probando tokens. Nunca llevan el token (OW-046);
- `notification.recipient.rate_limited` (nivel `WARN`), con `event.reason` `per-organization` o `per-user` (se agotó el presupuesto de 20 por hora al crear, cambiar o reenviar un canal con direcciones por pedir: lleva usuario, organización y canal, y sale en cada petición que se queda sin cupo) o `per-ip` (más de 10 intentos por minuto en `confirm`, `unsubscribe` o `resubscribe`, o más de 60 en `one-click-unsubscribe`: lleva la IP, y sale una vez por ráfaga y dirección, no por petición rechazada). Una ráfaga de `per-organization` o `per-user` es alguien intentando usar los canales para mandar emails a terceros (T-35);
- `notification.recipient.unsubscribed` (nivel `INFO`; organización, `confirmation.id` e IP; sin la dirección, que quien se da de baja no ha revelado), con `event.reason` `link` (el `ous_` del pie, por `unsubscribe`) u `one-click` (el `ouc_` de `List-Unsubscribe`, por `one-click-unsubscribe`), y `notification.recipient.resubscribed` (los mismos campos, sin `event.reason`). Solo salen cuando algo cambia: repetir la baja o deshacer lo que no estaba dado de baja no emite nada. `notification.recipient.unsubscribe_failed` (IP, y un `event.reason` **interno: nunca sale en la respuesta**, que es siempre el mismo `400 invalid-token`). Valores: `malformed` (no tiene la forma del token que ese endpoint espera: otro prefijo, como un `ouc_` en `resubscribe` o un `oct_`, largo o alfabeto), `forged` (tiene la forma pero la firma no cuadra) y `unknown` (la firma es válida pero la confirmación ya no existe). Una ráfaga de `forged` o `malformed` desde una IP es alguien probando tokens; una de `unknown`, un token viejo de una organización borrada o de una confirmación purgada. Nunca llevan la dirección ni el token (OW-049);
- `authz.denied` (usuario, organización, permiso);
- `notification.test_rate_limited` (usuario y canal; uno por ráfaga, OW-036);
- `egress.blocked` (monitor, host y rango, sin la query string);
- `api.rate_limited` (nivel `WARN`, OW-041), con `event.reason=api-per-user`, `user.id` y `client.address`: un usuario autenticado pasó de 300 peticiones por minuto. Uno por ráfaga, no por petición rechazada. Una ráfaga sostenida es un cliente roto o alguien usando la API como saturador;
- `monitor.host_concentration` (OW-041), con el host (la misma clave que `egress.blocked`, sin la query string) y el número de monitores programados contra él: `WARN` cuando un host pasa de `opswatch.monitoring.engine.host-concentration-warning` (50) e `INFO` cuando vuelve a bajar. Solo sale al cruzar el umbral, no en cada recálculo del minuto. Lo emiten las instancias con motor, cada una por su cuenta. Un `WARN` es alguien (o varias cuentas) apuntando muchos monitores a un tercero (T-26);
- `monitor.suspended` (nivel `INFO`, OW-061), con `monitor.id` y `organization.id`, sin nombre ni URL: `SuspendedMonitorsJob` pausó un monitor porque su creador está deshabilitado o su organización se quedó sin `OWNER` activo. Uno por monitor pausado, y solo después de confirmar la transacción: la vuelta siguiente del job no repite los ya pausados. Lo emite cada instancia que corre el job (`opswatch.monitoring.suspension.enabled`). Es la señal de que `UPDATE users SET status = 'DISABLED'` surtió efecto ([runbook 7.8](runbook.md#78-queja-por-abuso)); la pausa queda además en el audit log como `monitor.paused` con la causa `account-disabled`;
- `membership.role_changed` y `membership.removed` (nivel `INFO`, OW-040; `MembershipService`). Los dos llevan `user.id` (quien actúa, como en los de invitaciones), `organization.id` y `member.id` (el miembro afectado). `membership.role_changed` lleva además `member.role.from` y `member.role.to`, y solo sale cuando el rol cambia de verdad. `membership.removed` lleva `member.role` (el que tenía) y un `event.reason`: `removed` si lo expulsan y `left` si se va (`user.id` y `member.id` coinciden). Sin emails ni nombres. Se escriben dentro de la transacción, como los de `revokeBeyondRole`: una línea ya emitida no se retira si la transacción se revierte después. **No sustituyen al [audit log](../architecture/events.md#audit-el-audit-log-ow-040)**: los logs sirven para alertar y para investigar, y se rotan con el log; el audit log es el registro que la propia organización consulta, atómico con la acción y conservado 365 días.

### Fallo parcial de una entrega de email

Cada aviso y cada prueba sale como un mensaje por destinatario, en una sola conexión SMTP (OW-049, [guía](../api/email-notices.md)). Si falla alguno y sale otro, la entrega queda `SENT` y no se reintenta. Sale un `WARN` por entrega, de `EmailSender`, con `delivery.id`, a cuántos destinatarios llegó de cuántos y el motivo clasificado del primer fallo (`SMTP server rejected the message or a recipient`, `SMTP server timed out`…). **Nunca lleva la dirección ni el token.** Si el mismo canal repite ese `WARN` con un motivo de rechazo, es que el servidor no acepta alguna de sus direcciones. Si no sale ninguno, no es un fallo parcial: la entrega falla con el motivo del primero y se reintenta según la política de siempre.

## Métricas

### Exposición

- `/actuator/prometheus` en el **puerto de management 8081**, que no se publica fuera del host. Prometheus (Fase 7) lo alcanza por la red interna.
- Endpoints de Actuator expuestos: `health`, `info` y `prometheus`. Nada más (`env`, `heapdump`, `configprops` y el resto, desactivados). Implementado en OW-030 con `io.micrometer:micrometer-registry-prometheus` (versión del BOM de Boot); `ApplicationStartupIT` comprueba que el puerto de la API no lo sirve.

### Métricas incluidas por Spring Boot

- **JVM:** memoria por región, GC, hilos (incluidos los virtual threads si la versión los expone), clases cargadas.
- **HTTP servidor:** `http_server_requests_seconds` por URI plantilla, método y estado.
- **Pool de base de datos:** `hikaricp_connections_active`, `_idle`, `_pending` y `_acquire_seconds`.
- **Proceso:** CPU y descriptores de fichero.
- **Tareas programadas:** `tasks_scheduled_execution_seconds`.

### Métricas propias

| Métrica | Tipo | Etiquetas | Fase |
|---|---|---|---|
| `opswatch_monitor_checks_total` | counter | `outcome`, `reason` | 3 |
| `opswatch_monitor_check_duration_seconds` | histogram | `outcome` | 3 |
| `opswatch_monitor_check_lag_seconds` | histogram | — | 3 |
| `opswatch_monitor_checks_in_flight` | gauge | — | 3 |
| `opswatch_monitor_checks_overdue` | gauge | — | 3 |
| `opswatch_scheduler_claim_duration_seconds` | histogram | — | 3 |
| `opswatch_scheduler_dispatcher_saturated_total` | counter | — | 3 |
| `opswatch_monitor_checks_deferred_total` | counter | — | 5 |
| `opswatch_monitor_hosts_max_monitors` | gauge | — | 5 |
| `opswatch_egress_blocked_total` | counter | `reason` | 3 |
| `opswatch_retention_deleted_rows_total` | counter | `table` | 3 |
| `opswatch_retention_duration_seconds` | histogram | `table` | 3 |
| `opswatch_incidents_active` | gauge | — | 4 |
| `opswatch_incidents_opened_total` | counter | — | 4 |
| `opswatch_notification_deliveries_total` | counter | `channel_type`, `result` | 4 |
| `opswatch_event_publications_incomplete` | gauge | — | 2 |
| `opswatch_auth_login_total` | counter | `result` | 1 |

`opswatch_monitor_checks_deferred_total` (OW-041) suma los checks que el claim aplazó porque su host ya tenía `max-concurrent-per-host` checks en vuelo, y arranca en cero. El lag de un aplazado se cuenta desde el aplazamiento: la espera por host se ve aquí, no en `opswatch_monitor_check_lag_seconds`. `opswatch_monitor_hosts_max_monitors` (OW-041) es el número de monitores programados contra el host más concentrado, sin etiqueta de host (regla de cardinalidad, abajo); lo recalcula `MonitorHostConcentration` cada minuto, solo en las instancias con motor. Ver el [motor](../architecture/monitoring-engine.md#límite-por-host-de-destino).

`opswatch_notification_deliveries_total` cuenta un valor por intento (OW-036): `result` es `SENT`, `RETRY` (falló y habrá otro intento) o `FAILED` (no habrá más: falló el último o el canal está deshabilitado).

Correspondencia con los ejemplos de la especificación inicial:

- `opswatch_monitor_checks_total` y `opswatch_incidents_active` se mantienen tal cual.
- `opswatch_monitor_check_duration` es `opswatch_monitor_check_duration_seconds`: la convención de Prometheus pide la unidad en el nombre.
- `opswatch_monitor_failures_total` **no se crea**: es `opswatch_monitor_checks_total{outcome="DOWN"}`. Duplicar el contador sería otra cosa que mantener sincronizada.

Los gauges que consultan la base de datos (`overdue`, `incidents_active`, `event_publications_incomplete`) se recalculan cada 15 a 30 s con una tarea programada. No se calculan en cada scrape.

### Reglas de cardinalidad

- **Nunca** se etiqueta con `monitorId`, `organizationId`, `userId`, URL ni host de destino. Con miles de valores, Prometheus se degrada y el costo crece.
- Las etiquetas solo toman valores de conjuntos pequeños y cerrados: `outcome`, `reason`, `channel_type`, `result`, `table`.
- Para investigar un monitor concreto se usa la API o SQL, no las métricas.

### Histogramas

Se configuran con buckets explícitos (SLO buckets de Micrometer) en lugar de percentiles precalculados en el cliente, para poder agregarlos entre instancias en Prometheus:

- lag: 0,1 · 0,25 · 0,5 · 1 · 2 · 5 · 10 · 30 · 60 s;
- duración de los checks: 0,05 · 0,1 · 0,25 · 0,5 · 1 · 2,5 · 5 · 10 · 30 s.
- claim: 0,005 · 0,01 · 0,025 · 0,05 · 0,1 · 0,25 · 0,5 · 1 s (ADR-006 se reconsidera con un p95 de más de 50 ms);
- purgas de retención: 0,1 · 1 · 10 · 60 · 300 · 900 s.

Los buckets viven en `application.yml` (`management.metrics.distribution.slo`), no en el código (OW-030).

## Salud

| Grupo | Incluye | Uso |
|---|---|---|
| `liveness` | Solo el estado interno de la aplicación | Healthcheck de Docker: si falla, se reinicia el contenedor |
| `readiness` | La aplicación más PostgreSQL | Caddy y los smoke tests: si falla, no se envía tráfico |

La base de datos **no** entra en `liveness`: si PostgreSQL cae, reiniciar la aplicación no lo arregla y provocaría reinicios en cascada.

## Trazas (Fase 7 en adelante)

- Micrometer Tracing con el puente de OpenTelemetry y exportación OTLP (el starter concreto depende de la versión de Spring Boot fijada) a un backend ligero en Compose: Grafana Tempo o Jaeger.
- En el monolito aportan poco más que los logs con `requestId`. Muestreo al 10 %, para aprender el stack y ver el tiempo en base de datos frente al tiempo en HTTP de los checks.
- En la Etapa 3 pasan a ser **requisito previo** a la extracción: el paso 1 del plan de extracción incluye la propagación de contexto (`traceparent`) por HTTP y, después, por el broker ([evolución](../architecture/evolution.md)).

## Dashboards y alertas (Fase 7)

| Dashboard | Paneles |
|---|---|
| Motor | Checks por segundo por `outcome`, lag p50/p95/p99, en vuelo contra el límite, vencidos, saturación del dispatcher, bloqueos de egress |
| API | Peticiones por segundo, p95 por endpoint, errores 4xx/5xx, rate limits |
| JVM | Heap, GC, hilos, CPU |
| Base de datos | Pool (activas, pendientes, tiempo de adquisición), tamaño de `monitor_checks` y consultas más lentas desde `pg_stat_statements` |
| Negocio | Incidentes activos, incidentes abiertos por hora, entregas fallidas |

| Alerta | Condición | Por qué |
|---|---|---|
| Lag del motor | p95 > 5 s durante 10 min | El motor no da abasto |
| Saturación | Checks en vuelo ≥ 90 % del límite durante 10 min | A punto de acumular retraso |
| Errores internos del motor | `outcome="ERROR"` > 0,1 % durante 5 min | Bug propio |
| Pool de base de datos | `pending` > 0 sostenido 5 min | Transacciones largas o pool pequeño |
| Publicaciones de eventos atascadas | Incompletas de más de 10 min > 0 | Listener que falla una y otra vez |
| Entregas fallidas | `result="FAILED"` crece | Canal roto |
| Bloqueos de SSRF | Tasa anómala | Posible abuso |

## ¿Quién vigila al vigilante?

Si OpsWatch cae, sus propias alertas no se envían. Mitigación barata: un monitor externo gratuito de otro proveedor contra `/actuator/health/readiness`, publicado por Caddy con una ruta restringida, o contra la home. Se configura en la Fase 6.
