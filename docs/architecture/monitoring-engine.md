# Motor de monitoreo

Estado: diseño inicial · Última revisión: 2026-12-28 (OW-061) · Decisiones: [ADR-006](../adr/ADR-006-check-scheduling.md), [ADR-007](../adr/ADR-007-http-client-and-concurrency.md), [ADR-008](../adr/ADR-008-check-results-storage.md)

Es la pieza central de OpsWatch y la que decide si el producto es correcto. Este documento cubre la programación, la concurrencia, el cliente HTTP, la evaluación, la persistencia, la presión de carga y los modos de fallo.

## 1. Requisitos

### Funcionales

- Ejecutar cada monitor activo cada `intervalSeconds` (de 30 a 3600 s), con una desviación pequeña y medida.
- Hacer la petición HTTP configurada, medir la latencia y clasificar el resultado (`UP`, `DEGRADED` o `DOWN`, más la causa).
- Guardar cada resultado, actualizar el estado del monitor y disparar las transiciones (`MonitorWentDown` y `MonitorRecovered`).
- No ejecutar monitores pausados ni borrados.
- No permitir nunca que un check alcance destinos internos ([SSRF](../security/ssrf-protection.md)).

### No funcionales (objetivos iniciales, a validar con [benchmarks](../performance/benchmark-plan.md))

| Métrica | Objetivo V1 |
|---|---|
| Lag de scheduling p95 (1 000 monitores a 60 s, 2 vCPU) | < 2 s |
| Checks duplicados del mismo monitor en el mismo intervalo | 0, incluso con varias instancias |
| Conexiones a la base de datos retenidas durante una petición HTTP | 0 |
| Checks en vuelo por instancia | Limitado por configuración (200 por defecto; 10 por host de destino, OW-041) |
| Tiempo máximo de un check | `timeoutMs` más un margen pequeño, aunque el destino no coopere |

### Aritmética de carga

| Monitores | Intervalo | Checks/s | Checks/min | Concurrencia media necesaria* | Filas por día en `monitor_checks` |
|---|---|---|---|---|---|
| 100 | 60 s | 1,7 | 100 | < 1 | 144 000 |
| 1 000 | 60 s | 16,7 | 1 000 | ~5 | 1,44 M |
| 5 000 | 60 s | 83 | 5 000 | ~25 | 7,2 M |
| 10 000 | 60 s | 167 | 10 000 | ~50 | 14,4 M |
| 10 000 | 30 s | 333 | 20 000 | ~100 | 28,8 M |

\* Por la ley de Little, `L = λ × W`, con una latencia media supuesta de 300 ms. Los timeouts pesan mucho: si el 5 % de 167 checks/s se queda 10 s esperando, eso añade unos 83 checks en vuelo. Por eso el límite por defecto (200) tiene holgura.

## 2. Vista de componentes

```mermaid
flowchart LR
    subgraph monitoring
        subgraph engine
            dispatcher["CheckDispatcher<br/>@Scheduled cada 1 s"]
            claimer["CheckClaimer<br/>claim con SKIP LOCKED"]
            executor["Executor de virtual threads<br/>+ Semaphore(maxConcurrentChecks)"]
            client["HttpMonitorClient<br/>(interfaz)"]
            apache["ApacheHttpMonitorClient"]
        end
        subgraph domain
            evaluator["CheckEvaluator<br/>(función pura)"]
            transition["StateTransition<br/>(función pura)"]
        end
        recorder["CheckResultRecorder<br/>(transacción corta)"]
    end
    egress["egress<br/>GuardedDnsResolver,<br/>TargetPolicy"]
    db[("PostgreSQL")]
    target["Endpoint"]
    incident["incident<br/>(listener síncrono)"]

    dispatcher --> claimer --> db
    dispatcher --> executor
    executor --> client
    client -.implementa.- apache
    apache --> egress
    apache --> target
    executor --> evaluator
    executor --> recorder
    recorder --> transition
    recorder --> db
    recorder -->|"MonitorWentDown / MonitorRecovered"| incident
```

## 3. Programación (scheduling)

### Alternativas evaluadas

| Alternativa | Ventajas | Desventajas |
|---|---|---|
| Una tarea en memoria por monitor (`TaskScheduler.scheduleAtFixedRate`) | Muy simple con una sola instancia | Estado en memoria: hay que resincronizar cada alta, baja o edición. No funciona con varias instancias sin locks. Al reiniciar se pierde la fase de cada monitor |
| Quartz con JobStore JDBC en clúster | Maduro, admite clúster | Esquema propio de 11 tablas, un job por monitor y demasiada ceremonia para "ejecuta esto cada N segundos" |
| ShedLock y un bucle único | Muy simple | Solo una instancia ejecuta a la vez, así que no escala horizontalmente |
| JobRunr | Buena interfaz, reintentos | Otra dependencia con su propio almacenamiento y panel. Sus reintentos no encajan con la semántica de los checks |
| **Polling de la base de datos con `FOR UPDATE SKIP LOCKED`** | Estado en PostgreSQL. Funciona con N instancias sin coordinación extra. La base de datos hace de cola. Fácil de observar con SQL | Una consulta por segundo y por instancia. Hay que diseñar bien el índice |
| Cola externa (Redis sorted sets, colas con retardo de RabbitMQ) | Muy escalable | Infraestructura nueva sin un problema medido que la justifique |

**Decisión:** polling con `SKIP LOCKED` ([ADR-006](../adr/ADR-006-check-scheduling.md)).

### Algoritmo de programación

1. Cada monitor activo tiene `monitor_state.next_check_at`. Si es nulo, no está programado.
2. Al crearlo o reanudarlo: `next_check_at = now + aleatorio[0, min(interval, 30 s))`. Este **jitter inicial** reparte la carga: sin él, 1 000 monitores creados de golpe con un script dispararían a la vez para siempre.
3. Cada segundo, el `CheckDispatcher` de cada instancia reclama los monitores vencidos:

```sql
WITH due AS (
    SELECT s.monitor_id, s.next_check_at AS scheduled_for, m.interval_seconds
    FROM monitor_state s
    JOIN monitors m ON m.id = s.monitor_id
    WHERE s.next_check_at <= :now
        AND m.deleted_at IS NULL
    ORDER BY s.next_check_at
    LIMIT :max
    FOR UPDATE OF s SKIP LOCKED
)
UPDATE monitor_state s
SET next_check_at = CASE
        WHEN due.scheduled_for + make_interval(secs => due.interval_seconds) > :now
            THEN due.scheduled_for + make_interval(secs => due.interval_seconds)
        ELSE :now + make_interval(secs => due.interval_seconds)
    END,
    updated_at = :now
FROM due
WHERE s.monitor_id = due.monitor_id
RETURNING s.monitor_id, due.scheduled_for;
```

4. En esa misma transacción corta se cargan las configuraciones de los monitores reclamados y se descifran sus headers. Se hace commit y los checks se entregan al executor. Un monitor cuya petición no se puede construir (sus headers no se descifran) queda reclamado y cuenta como error propio (`outcome="ERROR"`), después del commit: espera a su siguiente intervalo y nunca frena al resto del lote (OW-026).
5. Antes de descifrar los headers de cada monitor, el claim pide el permiso de su host (ver [Límite por host de destino](#límite-por-host-de-destino)). Si no lo hay, el monitor no se ejecuta: se aplaza con un segundo `UPDATE` en esa misma transacción (OW-041):

```sql
UPDATE monitor_state
SET next_check_at = LEAST(:deferTo, next_check_at),   -- :deferTo = :now + host-defer
    updated_at = :now
WHERE monitor_id IN (:ids);
```

Propiedades:

- **Sin duplicados entre instancias.** `SKIP LOCKED` hace que dos instancias nunca reclamen la misma fila, y al reclamarla `next_check_at` avanza un intervalo completo.
- **Solo se bloquea la fila del estado** (`FOR UPDATE OF s`). Sin el `OF s`, el claim bloquearía también la fila de `monitors` y un `PATCH` tendría que esperarlo. La del monitor se lee sin bloquear: todo el que cambia su configuración o lo borra bloquea antes la del estado, y el claim la salta.
- **Un monitor borrado no se reclama** aunque su estado siguiera programado (`deleted_at IS NULL`, como defensa: el borrado ya deja `next_check_at` en `NULL`).
- **Fixed-rate sin catch-up.** El siguiente check se programa desde el instante programado anterior (`scheduled_for + interval`), no desde que terminó, así que no hay deriva. Si el sistema va retrasado más de un intervalo, **no** se ejecutan los checks perdidos en ráfaga: se salta al siguiente. Recuperar checks del pasado no aporta información y agrava la sobrecarga.
- **Tolerante a caídas.** Si la instancia muere tras reclamar y antes de ejecutar, ese check se pierde y el monitor se ejecuta en el siguiente intervalo. No hay locks huérfanos que limpiar.
- **Un aplazamiento no es un check.** No deja fila en `monitor_checks`, no cambia el estado del monitor y no suma en `opswatch_monitor_checks_total`. El `LEAST` evita que el aplazamiento pase del siguiente check normal: el claim ya había dejado `next_check_at` en `scheduled_for + intervalo` (o `now + intervalo`), y un `host-defer` mayor que el intervalo no lo alarga.
- **Índice.** `ix_monitor_state_due ON monitor_state (next_check_at) WHERE next_check_at IS NOT NULL`. La consulta solo toca filas vencidas.
- **Reloj.** `:now` sale del `Clock` de la aplicación, lo que permite tests deterministas. Las instancias deben tener el reloj sincronizado con NTP (en un solo host, comparten reloj).

### Pausa, reanudación, borrado y edición

| Acción | Efecto sobre `monitor_state` |
|---|---|
| Pausar | `status = PAUSED`, `next_check_at = NULL`, contadores a cero. Publica `MonitorPaused` (`cause = REQUEST`) |
| Suspender (OW-061) | Igual que pausar, por [`SuspendedMonitorsJob`](#suspensión-de-las-cuentas-deshabilitadas). Publica `MonitorPaused` con `cause = ACCOUNT_DISABLED` y sin `pausedBy` |
| Reanudar | `status = PENDING`, `next_check_at = now + jitter`. Contadores a cero. Un monitor suspendido no se reanuda (`409`) |
| Borrar | Igual que pausar, más `monitors.deleted_at`. Publica `MonitorDeleted` |
| Cambiar el intervalo | `next_check_at = min(next_check_at, now + nuevo intervalo)`. Si está pausado, sigue en `NULL` |
| Borrar el proyecto | `monitoring` recibe `ProjectDeleted` y borra sus monitores |

Todas bloquean la fila de `monitor_state` (`FOR UPDATE`) antes de escribir, y leen el monitor después, ya con el bloqueo tomado: un borrado que se adelantó se ve como `404`. El borrado bloquea también la fila de `monitors` (`FOR UPDATE`, siempre después de la de `monitor_state`, el orden que sigue el `PATCH`) y la lee como quedó confirmada, así que no falla por la versión que acaba de escribir un `PATCH` (OW-044). Si hay un check en vuelo cuando se pausa, su resultado se guarda al volver, pero no cambia el estado: la transacción del resultado ve `PAUSED` y no aplica ninguna transición. Si además se reanudó antes de que volviera, tampoco: el check empezó antes de `status_changed_at` (OW-027).

### Suspensión de las cuentas deshabilitadas

**El problema (OW-061).** Deshabilitar una cuenta le impide entrar, pero sus monitores seguían enviando peticiones: `CLAIM` no mira la cuenta, solo la programación. Y nada en el código escribe `DISABLED`: lo hace el operador por SQL ([runbook](../devops/runbook.md#78-queja-por-abuso)), y un `UPDATE` no publica eventos.

**Qué se suspende.** Los monitores que creó una cuenta `DISABLED`, en cualquier organización, y todos los de una organización que se quedó sin ningún `OWNER` activo. Con otro `OWNER` activo, solo caen los que creó la cuenta deshabilitada. Quién es quién lo decide `organization` ([`AccountSuspensions`](modules.md#organization)): `monitoring` no lee `users` ni `memberships`.

**Un job que reconcilia, no un listener.** `SuspendedMonitorsJob` compara cada `opswatch.monitoring.suspension.interval` (30 s) lo que hay con lo que debe haber:

1. `AccountSuspensions.current()`. Sin cuentas deshabilitadas, que es lo normal, la vuelta termina aquí: una consulta.
2. `MonitorRepository.findScheduledIdsSuspendedBy`: los ids de los monitores no borrados y no pausados que esas cuentas u organizaciones cubren. Las consultas reciben los ids como `uuid[]` (`= ANY`), no como una lista `IN`: el driver admite 65 535 parámetros por sentencia, y deshabilitar cuentas en masa tras un registro abusivo no debe poder romper el job.
3. Para cada id, `MonitorService.pauseSuspended(id)`, **en su transacción propia**: bloquea `monitor_state` (`FOR UPDATE`) y después lee el monitor, el orden de siempre. Un monitor ya pausado o borrado entretanto no se toca y no publica nada. Si una pausa falla, el job registra un `WARN` con el id y sigue con las demás; la vuelta siguiente la repite.
4. Después del commit, el evento de seguridad `monitor.suspended` ([observabilidad](../devops/observability.md#eventos-de-seguridad)): ids, nunca el nombre ni la URL.

**Por qué reconcilia.** También corrige lo que una cuenta deshabilitada haga con un access token que aún no caducó (15 minutos): si reanuda un monitor, la vuelta siguiente lo vuelve a pausar. Un evento al deshabilitar no lo habría hecho, y de todos modos no existe.

**Por qué pausa y no se salta.** Un monitor que el motor ignorara seguiría diciendo `UP` sin comprobar nada. `PAUSED` es la verdad, y como toda pausa resuelve el incidente abierto (como `MONITOR_PAUSED`, [sin actor](incident-lifecycle.md#3-estados)). El motor no cambia: comprobar la cuenta dentro del `CLAIM` metería las escrituras del incidente y del audit log en su transacción, y un solo monitor con problemas lo detendría entero.

**Idempotente y sin coordinación.** Dos instancias a la vez pausan cada monitor una vez: con el bloqueo tomado, la segunda lo encuentra pausado y no hace nada.

**Por qué `fixedRate` y no `fixedDelay`.** Con hilos virtuales, Spring ejecuta **todas** las tareas `fixedDelay` en un solo hilo, el mismo del dispatcher del motor (cada segundo). Pausar cientos de monitores ahí frenaría los checks de todos. Las tareas `fixedRate` van a su propio hilo. El precio es que una vuelta más lenta que el intervalo se solaparía con la siguiente, y por eso `pauseSuspended` lleva una guarda (`AtomicBoolean`): una vuelta que encuentra otra en curso en la misma instancia sale al momento, porque la que corre ya tiene en la mano los mismos monitores. La regla vale para todo job que pueda tardar: `fixedRate` con esa guarda, o `cron`.

**Cuánto tarda.** Unos 30 s hasta la pausa, más el check que ya estuviera en vuelo (30 s de tope): menos de un minuto para dejar de empezar checks. Ese resultado se guarda y no cambia el estado, como en cualquier pausa.

**Reactivar la cuenta no reanuda nada:** los monitores siguen en `PAUSED` y los reanuda su dueño. Mientras la suspensión dure, `resume` da `409 business-rule-violation`, y también `create` si la organización no tiene un `OWNER` activo ([endpoints](../api/endpoints-v1.md#monitores-monitoring)).

Se desactiva con `opswatch.monitoring.suspension.enabled=false` ([propiedades](../devops/environments.md#motor-de-monitoreo)): lo hace el perfil `test` y todo contexto de test sin ese perfil. Es independiente del motor.

## 4. Modelo de concurrencia

### Alternativas evaluadas

| Alternativa | Ventajas | Desventajas |
|---|---|---|
| Pool fijo de hilos de plataforma (por ejemplo, 200) | Conocido, predecible | Cada hilo reserva su propia pila. Dimensionar el pool y la cola es delicado |
| **Virtual threads (un hilo por check) + `Semaphore`** | Código bloqueante simple y legible. Miles de checks en vuelo baratos. El semáforo da un límite explícito | Hay que vigilar el pinning (el JDK 24 y posteriores ya no fija un virtual thread por `synchronized`) y las llamadas nativas bloqueantes (DNS) |
| Reactivo (WebClient con Reactor Netty) | Máxima eficiencia en I/O | Introduce el modelo reactivo en la aplicación por un solo componente. Depuración y trazas más difíciles. No es necesario para los volúmenes previstos |

**Decisión:** virtual threads con un semáforo ([ADR-007](../adr/ADR-007-http-client-and-concurrency.md)).

### Dispatcher

Simplificado de `CheckDispatcher` (OW-026):

```java
@Component
@ConditionalOnBooleanProperty(name = "opswatch.monitoring.engine.enabled", matchIfMissing = true)
class CheckDispatcher implements SmartLifecycle, DisposableBean {

    private final Semaphore permits;                 // maxConcurrentChecks, 200 por defecto
    private final HostPermits hostPermits;           // maxConcurrentPerHost, 10 por defecto (OW-041)
    private ExecutorService checks;                  // virtual threads, uno nuevo en cada start()

    @Scheduled(fixedDelayString = "${opswatch.monitoring.engine.dispatch-interval:1s}")
    void dispatch() {
        synchronized (lock) {                        // el apagado nunca encuentra un dispatch a medias
            int free = permits.availablePermits();
            if (!running || free == 0) {
                return;                              // presión de carga: los vencidos esperan en la BD
            }
            List<String> taken = new ArrayList<>();      // permisos de host de este dispatch: si el claim falla, se devuelven
            Claim claim = claimer.claim(Math.min(free, maxBatchSize), admission(taken));
            List<ClaimedCheck> claimed = claim.checks();
            meters.counter(EngineMetrics.CHECKS_DEFERRED).increment(claim.deferred());
            for (ClaimedCheck check : claimed) {
                permits.acquireUninterruptibly();    // no bloquea: solo este método adquiere
                checks.execute(() -> {
                    try {
                        run(check);                  // probe → CheckEvaluator → CheckResultRecorder
                    } finally {
                        hostPermits.release(check.host());
                        permits.release();
                    }
                });
            }
        }
    }
}
```

- Solo **reclama tantos checks como permisos libres tenga**. Nunca saca de la base de datos trabajo que no pueda empezar ya. Sin permisos libres no llama al claim.
- Una excepción de la petición (o de la evaluación) es un error propio: `CheckResultRecorder.recordError` la registra con el id del monitor y la cuenta como `outcome="ERROR"`, sin check ni transición. Un claim que falla deja un log de error y el siguiente dispatch lo intenta de nuevo.
- Hay dos límites de concurrencia, y los dos son por instancia. El `Semaphore` global se ve en la métrica `opswatch_monitor_checks_in_flight`. El límite por host (`HostPermits`) lo pide el claim, no el dispatcher directamente, y se explica abajo. Cada check devuelve su permiso de host en el `finally`, junto al global; si el claim falla después de pedir permisos, el dispatcher devuelve todos los que se pidieron en esa llamada.
- El número de hilos no hay que dimensionarlo: los virtual threads son baratos. Lo que se dimensiona es el semáforo.

### Límite por host de destino

Muchos monitores de organizaciones distintas pueden apuntar al mismo host. La cuota por organización y el intervalo mínimo de 30 s acotan lo que puede hacer una sola cuenta; el límite por host acota lo que pueden hacer muchas contra la misma víctima, y que OpsWatch no sirva de amplificador ([T-26](../security/threat-model.md)). Implementado en OW-041.

**Cómo funciona**

- **Un host nunca tiene más de `opswatch.monitoring.engine.max-concurrent-per-host` checks en vuelo desde una instancia** (10 por defecto), contando los abandonados hasta que terminan. El permiso global sigue aparte: el del host no lo sustituye.
- **`HostPermits`** (`monitoring.engine`) es un contador por host en un `ConcurrentHashMap` que se borra al volver a cero: el mapa solo guarda hosts con checks en vuelo. Liberar un host sin permisos tomados es un error de programación y lanza `IllegalStateException`.
- **El permiso se pide dentro del claim**, por cada monitor reclamado y en orden de `scheduled_for`, antes de descifrar sus headers: un check aplazado no descifra nada. Si después no se puede montar la petición, el permiso se devuelve en el acto. Cada check devuelve el suyo en el `finally`.
- **Sin permiso, el monitor se aplaza y los demás siguen.** El aplazamiento es el `UPDATE ... LEAST(...)` del paso 5 del [algoritmo](#algoritmo-de-programación) y va **dentro de la transacción del claim**, con las filas todavía bloqueadas (`FOR UPDATE OF s SKIP LOCKED`). El claim y el aplazamiento son atómicos. Con una transacción aparte, el aplazamiento podría esperar a otro escritor (un `PATCH`, el recorder), interbloquearse con un borrado en cascada o perderse si la fila cambió entre medias.
- **`next_check_at = LEAST(now + host-defer, el valor que dejó el claim)`:** un aplazamiento nunca pasa del siguiente check normal. Con los valores por defecto no ocurre (intervalo mínimo de 30 s, aplazamiento de 5 s), pero la propiedad se puede configurar.
- **Cada monitor reclamado acaba de una sola forma:** se ejecuta, se aplaza o, si no se puede montar su petición, se registra como error. Nunca se pierde ni se ejecuta dos veces.

**La clave del host**

- Es el host de la URL guardada (`TargetHost.of(URI)`). `egress` ya lo normalizó al guardar (minúsculas, punycode, sin el punto final); aun así, se pasa otra vez a minúsculas.
- **Sin el puerto:** dos puertos del mismo host son la misma máquina.
- Un literal IPv6 se pasa a su forma canónica con `InetAddress.ofLiteral`, sin DNS: `[::1]` y `[0:0:0:0:0:0:0:1]` son el mismo host.

**Límites conocidos**

- **El límite es por nombre**, no por IP ni por destino final tras las redirecciones. Dos nombres que resuelven a la misma IP no comparten límite, y una redirección a otro host tampoco pide permiso. Las dos son la misma vía: el atacante necesita muchos nombres, y eso lo acotan las cuotas por organización, el intervalo mínimo y el registro, con verificación y rate limit. Contar por IP obligaría a resolver antes de reclamar, y la resolución vive en `egress`, dentro de la petición.
- **Es por instancia.** Los permisos viven en memoria: con varias instancias, el límite se multiplica por su número ([ADR-009](../adr/ADR-009-redis.md)).
- **Los webhooks no pasan por aquí.** Solo salen por incidentes y su límite está en [SSRF, §6](../security/ssrf-protection.md#6-webhooks).
- **Coste con un host lleno.** El `LIMIT` del claim se aplica antes que el permiso del host: con muchos monitores vencidos contra un host sin permisos, cada claim reclama filas solo para aplazarlas, y vuelven cada `host-defer`. Son escrituras de más en `monitor_state` y uno o dos ciclos de retraso para los demás hosts, acotados por las cuotas por organización, porque los aplazados salen del frente de la cola. Si llega a pesar, se sube `host-defer` o se pone un tope de aplazados por claim.

**Lag y métricas de los aplazados**

- `opswatch_monitor_checks_deferred_total` suma los aplazados de cada claim confirmado. Empieza en cero con el arranque.
- El lag de un check aplazado se cuenta desde el aplazamiento, no desde su hora original: el aplazamiento reescribe `next_check_at` y esa es ahora su hora programada. **La espera por host se ve en el contador de aplazados, no en `opswatch_monitor_check_lag_seconds`.**

**Concentración**

`MonitorHostConcentration` (`monitoring.engine`) recalcula cada minuto cuántos monitores programados apuntan a cada host y publica el máximo en el gauge `opswatch_monitor_hosts_max_monitors`.

- Lee la columna `url` de los monitores programados (`next_check_at IS NOT NULL` y sin borrar), los agrupa con `TargetHost.of` y se queda con el mayor. Se calcula en Java y no en SQL para que el host sea exactamente el del límite (IPv6, sin puerto). No hace falta columna ni migración.
- Con las cuotas de V1 son miles de filas por minuto. **El disparador para pasar a una columna `target_host` indexada es superar los 100 000 monitores programados.**
- Solo corre en las instancias con el motor (`opswatch.monitoring.engine.enabled`), como el dispatcher: una instancia que solo sirve la API no lo necesita.
- **El aviso sale al cruzar el umbral**, no en cada recálculo. Cuando un host pasa de `opswatch.monitoring.engine.host-concentration-warning` (50 por defecto), sale el evento de seguridad `monitor.host_concentration` a `WARN` con el host y el número de monitores; cuando vuelve a bajar, otro a `INFO`. No se repite cada minuto mientras siga por encima. Con varias instancias avisa cada una. Ver [observabilidad](../devops/observability.md#eventos-de-seguridad).

## 5. `HttpMonitorClient`

La interfaz separa **observar** de **juzgar**. El cliente solo cuenta lo que pasó en la red. El dominio decide si eso es `UP`, `DEGRADED` o `DOWN`.

```java
/** Ejecuta una petición de comprobación. No decide si el monitor está UP o DOWN: solo observa. */
public interface HttpMonitorClient {

    HttpObservation probe(ProbeRequest request);
}

public record ProbeRequest(
        URI url,
        ProbeMethod method,              // GET o HEAD
        List<RequestHeader> headers,     // descifrados por MonitorHeaders; HeaderPolicy los vuelve a comprobar al enviar
        Duration timeout,
        boolean followRedirects) {}

public sealed interface HttpObservation {

    /** Hubo respuesta HTTP. La latencia llega hasta los headers de la respuesta final. */
    record Response(int statusCode, Duration responseTime, int redirectsFollowed) implements HttpObservation {}

    /** No hubo respuesta utilizable. */
    record Failure(FailureReason reason, Duration elapsed, String detail) implements HttpObservation {}
}
```

La evaluación es una función pura, fácil de probar. Vive en `monitoring.engine`, junto a `HttpObservation`, porque `domain` no depende del motor (OW-027):

```java
public final class CheckEvaluator {

    public static CheckOutcome evaluate(MonitorSettings settings, HttpObservation observation) {
        return switch (observation) {
            case Failure f -> CheckOutcome.down(f.reason(), null, null, f.detail());
            // Llegó dentro del margen del deadline, pero después de timeoutMs
            case Response r when isLate(settings, r.responseTime()) ->
                    CheckOutcome.down(TIMEOUT, r.statusCode(), r.responseTime(), "response after the timeout");
            case Response r when !isExpected(settings, r.statusCode()) ->
                    CheckOutcome.down(UNEXPECTED_STATUS, r.statusCode(), r.responseTime(), null);
            case Response r when isDegraded(settings, r.responseTime()) ->
                    CheckOutcome.degraded(r.statusCode(), r.responseTime());
            case Response r -> CheckOutcome.up(r.statusCode(), r.responseTime());
        };
    }
}
```

Ventajas de esta frontera:
- `CheckEvaluator` y `StateTransition` se prueban sin red, sin Spring y sin base de datos.
- El motor se prueba con un `HttpMonitorClient` falso que devuelve observaciones programadas.
- `ApacheHttpMonitorClient` se prueba aparte contra WireMock.
- Si algún día la implementación cambia (WebClient, otro cliente), el dominio no se entera.

## 6. Cliente HTTP

### RestClient frente a WebClient frente a clientes directos

| Opción | Evaluación |
|---|---|
| `RestClient` (Spring) | Buena API para consumir APIs. Para los checks no aporta nada sobre el cliente subyacente, que es donde están los controles que importan (DNS, redirects, reintentos). Se usará para llamadas entre servicios si llega la Etapa 3 |
| `WebClient` (Reactor Netty) | Descartado en V1: trae el stack reactivo por un solo componente. Se reconsidera si los virtual threads no alcanzan ([ADR-007](../adr/ADR-007-http-client-and-concurrency.md)) |
| `java.net.http.HttpClient` (JDK) | Sin dependencias, pero **no permite sustituir la resolución DNS**. Para fijar la IP habría que reescribir la URL con la IP y poner el header `Host` a mano, lo que rompe SNI y la verificación del certificado TLS |
| **Apache HttpClient 5 (API clásica)** | Permite inyectar un `DnsResolver` propio que valida las IP y **conecta exactamente a las IP validadas**, lo que corta el DNS rebinding. Controla cada timeout y permite desactivar redirects automáticos, reintentos, cookies y descompresión. Muy maduro |

**Decisión:** Apache HttpClient 5 con la API clásica (bloqueante), ejecutado en virtual threads.

### Configuración

| Aspecto | Configuración | Motivo |
|---|---|---|
| Resolución DNS | `GuardedDnsResolver` de `egress`, que resuelve con el `HostResolver` inyectable de OW-020 | Filtra las IP bloqueadas y fija la IP de conexión ([SSRF](../security/ssrf-protection.md#capa-2-resolución-dns-con-fijación-de-ip)). En los tests, `FakeHostResolver` decide qué devuelve cada nombre |
| Proxy | Ninguno. **No** se usan las propiedades del sistema | Un proxy heredado del entorno saltaría el filtro de IP |
| Timeout de conexión | El máximo de un monitor (30 s), en el cliente: httpclient5 5.x no deja fijarlo por petición sin una API deprecada (OW-024) | El deadline total corta cada check a su `timeoutMs` |
| Timeout de lectura (socket), del handshake TLS y de respuesta | También el máximo de un monitor (30 s), en el cliente. Las peticiones no lo bajan: un `RequestConfig` por petición sustituye entero al del cliente de `egress`, y con él la espera máxima del pool (OW-025) | El deadline total corta cada check a su `timeoutMs` |
| **Deadline total** | `timeoutMs` más 200 ms, sobre el check entero, redirects incluidos. Una tarea programada llama a `cancel()` sobre la petición en vuelo, que cierra el socket en el acto, también a mitad de la conexión | Ningún check dura más que su timeout aunque el destino gotee bytes (slowloris). Es el único plazo de cada check |
| Reintentos automáticos | **Desactivados** (`disableAutomaticRetries`) | HttpClient reintenta por defecto las peticiones idempotentes, lo que falsearía la latencia y los fallos |
| Redirects automáticos | **Desactivados**. Se siguen manualmente | Cada salto tiene que volver a validarse ([sección 7](#7-redirects)) |
| Reutilización de conexiones | **Desactivada**: conexión nueva por check | La latencia siempre incluye DNS, TCP y TLS, así que las mediciones son comparables. Además, cada check vuelve a validar el DNS. Con intervalos de 30 s o más, la reutilización casi nunca ocurriría. El costo (más handshakes TLS y más sockets en `TIME_WAIT`) se mide en los benchmarks |
| Cookies | Desactivadas | Un check no tiene sesión |
| Compresión | Desactivada: no se envía `Accept-Encoding` y no se descomprime | Evita bombas de descompresión y trabajo inútil |
| Límites de headers de respuesta | Línea máxima de 8 KiB y como mucho 100 headers | Un destino hostil no puede agotar la memoria con headers |
| Cuerpo de la respuesta | **No se lee.** Al recibir los headers se toma la latencia y se cancela la petición, que cierra el socket: cerrar la respuesta leería el cuerpo hasta el final | V1 no inspecciona el cuerpo. Cuando existan aserciones de contenido, se leerán como mucho 64 KiB |
| TLS | Truststore de la JVM, verificación de hostname, TLS 1.2 o superior | No existe la opción de "ignorar errores de TLS" en V1 |
| User-Agent | `OpsWatch-Monitor/<versión del pom> (+https://github.com/RicardoOrd/opswatch)`, en `application.yml` | Buen ciudadano: el destino puede identificarnos y bloquearnos |
| Pool | `maxTotal = maxConcurrentChecks`, `maxPerRoute = maxConcurrentChecks` y un lease timeout de 1 s | El semáforo ya limita, así que el pool nunca hace esperar. Si lo hiciera, sería un fallo interno y no se atribuiría al destino |

### DNS

- La resolución usa el resolver del sistema a través del `GuardedDnsResolver`. Es **bloqueante y no se puede interrumpir**: si un servidor DNS tarda, el deadline total no puede cortar esa fase.
- Con virtual threads, el JDK compensa las llamadas nativas bloqueantes añadiendo hilos portadores, así que un DNS lento no congela el resto de los checks. Es un riesgo que hay que **medir**.
- Cache de la JVM: `networkaddress.cache.ttl=30` y `networkaddress.cache.negative.ttl=10`. Son los valores por defecto del JDK 25, así que la imagen no los fija (comprobado en OW-009). Si hubiera que cambiarlos: son *security properties*, y `-Dnetworkaddress.cache.ttl` no tiene efecto. Se cambian con un fichero pasado en `-Djava.security.properties=<fichero>` ([Docker](../devops/docker.md#dockerfile-multi-stage)).
- Si los benchmarks muestran que el DNS es un problema, la alternativa es un resolver propio con timeout, a través del SPI `InetAddressResolverProvider` (JEP 418) o de una librería DNS. Queda como decisión futura.

### Medición de la latencia

`response_time_ms` = tiempo desde el inicio de la petición hasta recibir los headers de la **respuesta final**, sumando los saltos de redirect. Incluye DNS, TCP y TLS, porque la conexión es nueva cada vez. No incluye descargar el cuerpo, que en V1 no se descarga. Se mide con `System.nanoTime()`, no con el reloj de pared.

## 7. Redirects

Con `followRedirects = true`:

1. Si la respuesta es `301`, `302`, `303`, `307` o `308` y trae `Location`, se resuelve la URL relativa contra la actual segÃºn la RFC 3986 (`URIUtils.resolve` de httpclient5: `URI.resolve` no la sigue con una referencia que solo trae query) y se quita el fragmento, que nunca se envÃ­a.
2. El salto es una petición nueva del mismo cliente de `egress`, así que pasa por lo mismo que el primero (OW-024): `EgressRequestGuard` comprueba la URL con las reglas de la capa 1 que no necesitan DNS (esquema, forma del host, puerto y credenciales) y los headers que se reenvían con `HeaderPolicy`, antes de resolver y de conectar; la IP se valida al conectar a través del `GuardedDnsResolver`.
3. `301`, `302` y `303` se siguen con `GET` (`HEAD` se mantiene como `HEAD`). `307` y `308` conservan el método. Con `GET` y `HEAD`, los únicos métodos de un check, el método nunca cambia.
4. **Los headers configurados solo se reenvían si el salto es al mismo origen** (esquema, host y puerto) que la URL del monitor. A un origen distinto se quitan, para que un redirect no filtre un `Authorization` a otro host. Es lo mismo que hacen los navegadores y curl.
5. Como mucho 5 saltos (`opswatch.monitoring.engine.max-redirects`). Si se supera el límite o se repite una URL, el resultado es `TOO_MANY_REDIRECTS`.
6. Un `Location` ausente, repetido o malformado da `PROTOCOL_ERROR`.

Con `followRedirects = false`, la respuesta `3xx` es la final y se evalúa contra el rango esperado. El usuario puede esperar un `301`.

## 8. Clasificación de fallos

| Excepción o condición | `FailureReason` |
|---|---|
| `BlockedTargetException` (lanzada por `GuardedDnsResolver` o por `EgressRequestGuard`, que comprueba URL y headers antes de salir), y una URL que el cliente rechazarÃ­a por su cuenta: esquema que no es http ni https, sin host o con credenciales. `ApacheHttpMonitorClient` la reconoce antes de enviarla, porque la `ClientProtocolException` del cliente es la misma que para una respuesta que no puede leer (OW-025) | `TARGET_BLOCKED` |
| `UnknownHostException` | `DNS_FAILURE` |
| `ConnectTimeoutException`, `SocketTimeoutException`, y cualquier excepción una vez vencido el deadline (el socket cerrado, la petición abortada) | `TIMEOUT` |
| `HttpHostConnectException`, `ConnectException`, `NoRouteToHostException`, conexión reseteada | `CONNECTION_FAILED` |
| `SSLException` y subclases | `TLS_FAILURE` |
| Límite de redirects o bucle | `TOO_MANY_REDIRECTS` |
| `ClientProtocolException` (envuelve la `ProtocolException` de una respuesta que el cliente no puede leer), `NoHttpResponseException`, headers fuera de límite (`MessageConstraintException`), `Location` inválido | `PROTOCOL_ERROR` |
| Otra `IOException` | `CONNECTION_FAILED` |
| `RuntimeException` (bug propio), o `DecryptionFailedException` al descifrar los headers | **No es un check.** Métrica `outcome="ERROR"`, log de error con el id del monitor y el estado no cambia |

`error_detail` guarda un texto corto y genérico ("could not connect", "certificate expired"): las constantes de `Failures`, en `monitoring.engine.http`. Nunca guarda el cuerpo de la respuesta ni mensajes crudos de la excepción que puedan incluir datos internos.

## 9. Persistencia del resultado

```java
public void record(MonitorSnapshot monitor, Instant startedAt, CheckOutcome outcome) {
    try {
        transactions.executeWithoutResult(tx -> {
            MonitorState state = states.findByIdForUpdate(monitor.monitorId());   // SELECT … FOR UPDATE
            checks.insert(monitor.monitorId(), checkedAt, outcome);              // siempre se guarda
            // Sin transición si está PAUSED o si el check empezó antes de status_changed_at
            Transition transition = state.record(outcome, monitor.settings(), checkedAt, clock);
            // WENT_DOWN → MonitorWentDown, RECOVERED → MonitorRecovered
        });
    } catch (RuntimeException ex) {
        // Error propio: sin check ni transición; log con el id del monitor y outcome="ERROR"
    }
}
```

Reglas:

- **Un check que empezó antes de `status_changed_at` no mueve el estado** (OW-027). Es uno que estuvo en vuelo durante una pausa y una reanudación: pertenece al monitor de antes, y con un umbral de 1 abriría un incidente para un monitor que nadie ha comprobado desde que se reanudó. Se guarda igual que el de un monitor pausado.
- **Si el estado ya no existe, el resultado se descarta sin error** (OW-029): el monitor se borró con el check en vuelo y la [retención](../database/data-retention.md#job-de-purga-de-checks) purgó su estado antes de que volviera. No se guarda el check ni se cuenta.
- **`record` nunca lanza.** Si la transacción falla (la base de datos, un listener de `incident` que lanza), se revierte entera, se registra en el log y se cuenta como `outcome="ERROR"`. El siguiente check vuelve a evaluar el estado.

- **Ninguna transacción abierta durante la petición HTTP.** Hay dos transacciones cortas: reclamar y guardar. La petición HTTP ocurre entre ellas, sin conexión a la base de datos. Con 200 checks en vuelo y un pool de 10 conexiones, esto es lo que hace viable el diseño.
- `spring.jpa.open-in-view=false`.
- El listener de `incident` corre dentro de esta transacción ([eventos](events.md#síncrono-en-la-misma-transacción-monitoring--incident)).
- `monitor_checks` se inserta con JDBC directo (`JdbcClient`), no con JPA: es una inserción masiva, sin ciclo de vida de entidad, y así se evita el costo del contexto de persistencia.

## 10. Retry, circuit breaker y rate limiting

| Mecanismo | Decisión | Motivo |
|---|---|---|
| Reintento dentro del check | **No** | El `failureThreshold` ya absorbe los fallos transitorios. Reintentar dentro del check ocultaría fallos intermitentes y falsearía la latencia |
| Recheck rápido al primer fallo | Aplazado | Adelantar el siguiente check cuando un monitor `UP` falla acelera la detección. Se evaluará con datos de V1 |
| Circuit breaker hacia los destinos | **No** | El trabajo del motor es precisamente insistir contra servicios caídos. Un circuit breaker dejaría de observarlos |
| Circuit breaker hacia webhooks de notificación | No en V1 | El backoff con un número máximo de intentos por entrega basta |
| Rate limiting saliente | Cuotas por organización, intervalo mínimo y límite de concurrencia por host de destino (10 por instancia, OW-041) | Evita usar OpsWatch como amplificador de tráfico. El límite es por nombre y vive en memoria: [detalle](#límite-por-host-de-destino) |

## 11. Presión de carga (backpressure) y colas

- **La cola es la base de datos.** Los monitores vencidos que no se reclamaron siguen en `monitor_state` con `next_check_at` en el pasado. No hay una cola en memoria que pueda crecer sin límite ni perderse al reiniciar.
- **Señal de sobrecarga:** el lag (`opswatch_monitor_check_lag_seconds`, instante de inicio menos instante programado) y el número de vencidos (`opswatch_monitor_checks_overdue`, monitores con `next_check_at < now - 5 s`, calculado cada 15 s).
- **Comportamiento con sobrecarga:** el dispatcher reclama solo lo que puede ejecutar. El lag crece de forma visible y los checks perdidos se saltan en lugar de acumularse (sin catch-up). El sistema se degrada con suavidad y no colapsa.
- Si el lag p95 supera el objetivo de forma sostenida, esa es la evidencia que activa las decisiones de escalado ([evolución](evolution.md)).

## 12. Cancelación y apagado

- Al recibir `SIGTERM`: el dispatcher deja de reclamar y espera a los checks en vuelo hasta el deadline más lejano de ellos (`timeoutMs` más `deadline-grace` desde que se lanzaron) más `shutdown-grace` (5 s). Sus monitores se ejecutan en el siguiente intervalo.
- **Lo que siga en vuelo después se abandona y su resultado no se guarda.** El cliente HTTP se cierra al apagarse la aplicación, y una petición cortada así llegaría como `CONNECTION_FAILED`: un fallo propio contado como del destino, que podría abrir un incidente falso. Un check abandonado se reconoce porque el executor de su arranque está cerrado. Si la fase de apagado se agota antes de que el dispatcher deje de esperar, su `destroy` cierra el executor; Spring lo destruye antes que al cliente, del que depende (OW-026).
- El dispatcher se apaga en la misma fase que el apagado ordenado del servidor web (`WebServerApplicationContext.GRACEFUL_SHUTDOWN_PHASE`): los dos esperan a la vez, y el total cabe en los 40 s de `stop_grace_period` ([Docker](../devops/docker.md)).
- `server.shutdown=graceful` y `spring.lifecycle.timeout-per-shutdown-phase=35s`.
- El motor se puede desactivar por instancia con `opswatch.monitoring.engine.enabled=false` (instancias que solo sirven la API). Está desactivado en el perfil `test`: el contexto compartido de los tests haría peticiones reales por cada monitor que crean. Los tests del motor lo activan en su propio contexto, contra WireMock en `127.0.0.1`.

## 13. Flujo completo de un check

```mermaid
sequenceDiagram
    autonumber
    participant D as CheckDispatcher
    participant DB as PostgreSQL
    participant V as Virtual thread
    participant C as ApacheHttpMonitorClient
    participant G as GuardedDnsResolver
    participant T as Endpoint
    participant R as CheckResultRecorder
    participant I as incident

    D->>DB: claim (SKIP LOCKED), avanza next_check_at, COMMIT
    D->>V: submit(check) con permiso del semáforo
    V->>C: probe(request)
    C->>G: resolve(host)
    G-->>C: IP públicas validadas (o BlockedTargetException)
    C->>T: GET /health (conexión nueva, conecta a la IP validada)
    T-->>C: 200 + headers
    C-->>V: HttpObservation.Response(200, 143 ms)
    V->>V: CheckEvaluator.evaluate() da UP
    V->>R: record(check, outcome)
    R->>DB: BEGIN, SELECT monitor_state FOR UPDATE
    R->>DB: INSERT monitor_checks, UPDATE monitor_state
    opt hay transición (DOWN o recuperación)
        R->>I: MonitorWentDown / MonitorRecovered (síncrono)
        I->>DB: INSERT o UPDATE incidents
    end
    R->>DB: COMMIT
    V->>D: libera el permiso
```

## 14. Métricas del motor

| Métrica (Prometheus) | Tipo | Etiquetas | Para qué |
|---|---|---|---|
| `opswatch_monitor_checks_total` | counter | `outcome` (`UP`, `DEGRADED`, `DOWN`, `ERROR`) y `reason` (`NONE` sin `FailureReason`). Existe desde OW-027 | Volumen y tasa de fallos. `opswatch_monitor_failures_total` de la especificación inicial equivale a `outcome="DOWN"` y no se duplica |
| `opswatch_monitor_check_duration_seconds` | histogram | `outcome` | Latencia observada de los destinos |
| `opswatch_monitor_check_lag_seconds` | histogram | — | **Señal principal de saturación** |
| `opswatch_monitor_checks_in_flight` | gauge | — | Uso del semáforo |
| `opswatch_monitor_checks_overdue` | gauge | — | Profundidad de la "cola" |
| `opswatch_scheduler_claim_duration_seconds` | histogram | — | Costo de la consulta de claim |
| `opswatch_scheduler_dispatcher_saturated_total` | counter | — | Veces que no había permisos libres |
| `opswatch_monitor_checks_deferred_total` | counter | — | Checks aplazados porque su host no tenía permiso (OW-041). A cero desde el arranque. Es donde se ve la espera por host: el lag de un aplazado se cuenta desde el aplazamiento |
| `opswatch_monitor_hosts_max_monitors` | gauge | — | Monitores programados contra el host más concentrado, recalculado cada minuto (OW-041). El host no es etiqueta |
| `opswatch_egress_blocked_total` | counter | `reason` | Intentos bloqueados por la política SSRF |

**Nunca** se etiqueta con `monitorId` ni `organizationId`: con miles de monitores, la cardinalidad haría inservible Prometheus. El detalle por monitor está en `monitor_checks`.

Implementadas en OW-030: los nombres en `EngineMetrics` y los buckets en `application.yml`. `opswatch_monitor_checks_in_flight` existe mientras corre el dispatcher; `opswatch_monitor_checks_overdue` lo recalcula `OverdueChecks` cada 15 s en todas las instancias, también sin motor. `EngineMetricsIT` comprueba que ninguna métrica de la aplicación lleva una etiqueta que identifique un cliente o un destino. Primera medición: [100 y 1 000 monitores](../performance/results/2026-10-05-medicion-informal-motor.md).

## 15. Modos de fallo

| Fallo | Efecto | Mitigación |
|---|---|---|
| Destino lento o que gotea bytes | El check ocupa un permiso hasta el deadline | Deadline total por check, límite del semáforo y límite por host: ese host no pasa de 10 permisos (OW-041) |
| Muchos destinos caídos con timeout largo | Checks en vuelo altos y lag creciente | Timeout máximo de 30 s, semáforo, métricas y alerta de lag |
| DNS lento | Checks bloqueados en la resolución | Medir. Resolver con timeout si hace falta |
| Base de datos caída | No se reclama y no se guarda | Los checks se detienen. La readiness de la aplicación falla. Al volver, el motor sigue sin catch-up |
| Falla la inserción del resultado | Se pierde un check | Métrica de errores y log. El siguiente check vuelve a evaluar el estado |
| Dos instancias con relojes distintos | Lag mal medido | NTP. En un solo host, el reloj es común |
| Bug en `incident` que lanza una excepción | Se revierten los resultados de checks con transición | Alerta sobre `outcome="ERROR"`. El check se registra de nuevo en el siguiente intervalo |
| Una cuenta deshabilitada con sus monitores en marcha | Siguen enviando peticiones a un tercero hasta que `SuspendedMonitorsJob` los pausa (T-26) | El job corre cada 30 s: menos de un minuto hasta que no empieza ningún check nuevo. Si no corre, el operador lo ve en que no sale `monitor.suspended` y sus monitores no están en `PAUSED` ([runbook 7.8](../devops/runbook.md#78-queja-por-abuso)) |
| Agotamiento de puertos efímeros (muchas conexiones nuevas) | Errores de conexión propios | Vigilar `TIME_WAIT` en los benchmarks ([plan](../performance/benchmark-plan.md)) |

## 16. Pruebas del motor

Detalle en la [estrategia de testing](../testing/testing-strategy.md). Lo mínimo:

- **Unitarias:** `CheckEvaluator` (todas las combinaciones de rango, umbral y fallo), `StateTransition` (la tabla completa del [modelo de dominio](domain-model.md#monitorstate)), cálculo de `next_check_at` y del jitter con `Clock` y `RandomGenerator` inyectados.
- **Integración con WireMock:** estados, retrasos (timeout), redirects (mismo origen y origen distinto, bucles, más de 5 saltos), headers enormes, TLS autofirmado y `Location` inválido.
- **SSRF:** resolver falso que devuelve IP privadas o que cambia de IP entre llamadas (rebinding), y redirect hacia `169.254.169.254`.
- **Concurrencia:** cuatro claimers contra el mismo PostgreSQL de Testcontainers reclamando a la vez, 1 000 monitores y 20 rondas: ningún monitor se reclama dos veces por intervalo ni se queda sin reclamar (`CheckClaimerConcurrencyIT`, OW-026).
- **Pausa con un check en vuelo:** el resultado se guarda y el estado sigue en `PAUSED`.
