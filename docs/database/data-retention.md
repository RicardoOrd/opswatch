# Retención y crecimiento de datos

Estado: diseño inicial · Última revisión: 2026-12-12 (OW-040) · Decisión: [ADR-008](../adr/ADR-008-check-results-storage.md)

## Crecimiento esperado de `monitor_checks`

A unos 120 bytes por fila entre tabla e índice (estimación que se valida en la Fase 7):

| Monitores | Intervalo | Filas/día | Tamaño/día | 30 días de datos crudos |
|---|---|---|---|---|
| 100 | 60 s | 144 000 | ~17 MB | ~0,5 GB |
| 1 000 | 60 s | 1,44 M | ~170 MB | ~5 GB |
| 5 000 | 60 s | 7,2 M | ~860 MB | ~26 GB |
| 10 000 | 60 s | 14,4 M | ~1,7 GB | ~52 GB |
| 10 000 | 30 s | 28,8 M | ~3,5 GB | ~104 GB |

Lectura:

- **Con 100 monitores** (el uso real previsible del proyecto), el crecimiento es irrelevante.
- **Con 1 000**, una tabla única con retención de 30 días es cómoda en un VPS pequeño.
- **Con 5 000 o más**, la purga diaria borra millones de filas y el disco pasa a ser un costo real. Es la escala en la que el particionado y los rollups dejan de ser teoría.
- Los escenarios de 5 000 y 10 000 se ejecutan en los **benchmarks** (Fase 7), no en producción. Sirven para demostrar dónde se rompe cada estrategia.

## Estrategia inicial (V1)

| Dato | Retención | Mecanismo |
|---|---|---|
| `monitor_checks` | **30 días** (`opswatch.retention.checks`) | Job diario de purga en lotes |
| `monitor_state` | Mientras exista el monitor | Se purga junto con el monitor borrado |
| `incidents`, `incident_timeline` | Indefinida mientras exista la organización | — |
| `notification_deliveries` | 90 días (`opswatch.retention.deliveries`), sea cual sea su estado | `DeliveryRetentionJob`, diario y en lotes con `SKIP LOCKED`, como la purga de checks (OW-036). Por `created_at`, sin índice: la tabla es pequeña frente a `monitor_checks` |
| `audit_log_entries` (el audit log, OW-040) | **365 días** (`opswatch.retention.audit-log`), por `occurred_at` | `AuditLogRetentionJob`, diario con `opswatch.retention.cron` y en lotes de `opswatch.retention.batch-size` (10 000), cada lote en su transacción, con `FOR UPDATE SKIP LOCKED` y sin advisory lock, como `DeliveryRetentionJob`. Las entradas de una organización borrada **no** se borran con ella: se conservan hasta cumplir los 365 días, para soporte, aunque la API ya no las lea (`404`). Ningún otro proceso borra de esta tabla |
| `refresh_tokens` | Hasta 7 días después de caducar o revocarse | Job diario |
| `invitations` | 30 días después de caducar, aceptarse o revocarse (`opswatch.organization.invitations.retention`) | `InvitationPurgeJob`, diario con `opswatch.retention.cron` y en lotes de 1000, cada lote en su transacción. Una invitación pendiente sin caducar no se toca. Sin advisory lock: borrar es idempotente, y dos instancias solo se reparten el trabajo. Las de una organización borrada se purgan igual, por su caducidad (OW-038) |
| `recipient_confirmations` (confirmaciones de los destinatarios de los canales de email) | Mientras algún canal las liste. Una que ningún canal usa se borra cuando su última petición (o su creación, si nunca se pidió) tiene más de `opswatch.notification.recipients.request-interval` (24 h) | `RecipientConfirmationPurgeJob`, diario con `opswatch.retention.cron` (por defecto `0 30 3 * * *`, UTC) y en lotes de 1000, cada lote en su transacción. Sin advisory lock: borrar es idempotente. Cada lote son dos sentencias: un `SELECT … FOR UPDATE SKIP LOCKED` de las huérfanas viejas y un `DELETE` de esos ids que repite las condiciones. Con una sola sentencia, en `READ COMMITTED` el `NOT EXISTS` no ve una referencia confirmada después de su snapshot, y el `ON DELETE CASCADE` se llevaría la referencia de un canal que acaba de añadir la dirección. Se espera 24 h para que quitar una dirección y volver a añadirla no salte el límite de una petición cada 24 h. **También se borra una `CONFIRMED`** que ningún canal usa: si la dirección vuelve a un canal pasado ese tiempo, hay que confirmarla otra vez. **Nunca se borra una `OPTED_OUT`** (OW-049), ni siquiera huérfana y vieja: las bajas son una lista de supresión y se guardan hasta que se borra la organización. Si se borraran, quitar la dirección de los canales y volver a añadirla reabriría los envíos a quien pidió no recibirlos. Solo el borrado de la organización (`OrganizationDeleted`) las quita. Borrar un canal borra sus filas de `channel_recipients` en cascada; borrar la organización borra sus confirmaciones al momento (OW-046) |
| `event_publication_archive` (publicaciones completadas) | 7 días (`opswatch.retention.event-publications`) | Job que purga solo el archivo. Las pendientes de `event_publication` nunca se purgan |
| Monitores borrados lógicamente | Sus checks se purgan en el siguiente ciclo del job y la fila de `monitors` se conserva mientras la referencien incidentes | Job diario |
| Organizaciones borradas | Purga física a los 30 días | Después de V1. No toca `audit_log_entries`, que no tiene FK a la organización y sigue su propia retención |

### Job de purga de checks

```sql
-- Se repite hasta que afecta a 0 filas. Cada lote es una transacción corta.
DELETE FROM monitor_checks
WHERE ctid = ANY (ARRAY(
    SELECT ctid
    FROM monitor_checks
    WHERE checked_at < :cutoff
    LIMIT :batchSize          -- 10 000 por defecto
    FOR UPDATE SKIP LOCKED    -- otra instancia que purga a la vez se lleva otras filas
));
```

- Se ejecuta de madrugada (UTC) con `@Scheduled(cron = …)`. **Sin advisory lock** (decisión de Ricardo del 2026-10-03, igual que las purgas de refresh tokens y del archivo de eventos). Borrar es idempotente, y con `SKIP LOCKED` dos instancias que purgan a la vez se reparten las filas sin repetir trabajo ni esperarse. Un lock de sesión obligaría a retener una conexión durante todos los lotes.
- Después de los checks antiguos, los de los monitores borrados, sea cual sea su edad, en lotes, y al final su `monitor_state`: solo el de un monitor borrado al que ya no le quedan checks (`NOT EXISTS`), con `FOR UPDATE OF s SKIP LOCKED`. La fila de `monitors` se queda. Un check en vuelo que vuelve cuando el estado ya no existe se descarta sin error: `CheckResultRecorder` no encuentra el estado, no guarda nada y no lo cuenta como `ERROR` (OW-029).
- Si un resultado se registra justo entre la comprobación de que no quedan checks y el bloqueo del estado, ese check queda sin estado hasta la purga siguiente, que lo borra como check de un monitor borrado. No rompe nada: `monitor_checks` referencia a `monitors`, no a `monitor_state`.
- Implementado en `CheckRetentionJob` (OW-029), con `opswatch.retention.checks`, `opswatch.retention.batch-size` y `opswatch.retention.cron`. Cada lote es una transacción propia, y se repite hasta que uno vuelve con menos filas que el lote: lo que quedara lo tiene bloqueado otra instancia, que lo borra.
- Lotes pequeños: no retiene locks largos y el autovacuum puede ir recuperando espacio.
- El índice BRIN sobre `checked_at` localiza las filas viejas sin recorrer la tabla.
- Métricas: `opswatch_retention_deleted_rows_total{table}` y `opswatch_retention_duration_seconds{table}`.
- El borrado por `ctid` evita depender de una PK simple, que `monitor_checks` no tiene. Si el patrón diera problemas, la alternativa es borrar por `(monitor_id, checked_at)` con un rango de tiempo acotado.

### Purga del audit log

```sql
-- Se repite hasta que un lote vuelve con menos filas que el lote. Cada lote es una transacción corta.
DELETE FROM audit_log_entries
WHERE id = ANY (ARRAY(
    SELECT id
    FROM audit_log_entries
    WHERE occurred_at < :cutoff       -- ahora − opswatch.retention.audit-log
    LIMIT :batchSize                  -- 10 000 por defecto
    FOR UPDATE SKIP LOCKED
));
```

- Lo localiza `ix_audit_log_entries_occurred`. La tabla crece con las acciones de las personas, no con el tráfico de los monitores: es pequeña frente a `monitor_checks`.
- El corte es estricto (`<`): una entrada con exactamente 365 días no se borra, y la que tiene más, sí.
- Las métricas son las de siempre, con `table=audit_log_entries`: `opswatch_retention_deleted_rows_total` y `opswatch_retention_duration_seconds`.
- Los 365 días son una decisión de negocio de Ricardo (refinamiento de la v0.5.0, 2026-10-12). Lo borrado no se recupera: no hay archivado.

### Cálculo del uptime en V1

Directamente sobre los datos crudos, con la PK:

```sql
SELECT count(*)                                              AS total,
       count(*) FILTER (WHERE status = 'UP')                 AS up,
       count(*) FILTER (WHERE status = 'DEGRADED')           AS degraded,
       count(*) FILTER (WHERE status = 'DOWN')               AS down,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms)
           FILTER (WHERE response_time_ms IS NOT NULL)       AS p95_ms
FROM monitor_checks
WHERE monitor_id = :monitorId
  AND checked_at >= :from
  AND checked_at <  :to;
```

Para 30 días de un monitor a 30 s son unas 86 400 filas contiguas en el índice. **Medido el 2026-10-05 (OW-028):** con 86 400 filas, la consulta de totales y percentiles tarda 20,6 ms y la de fallos por causa 3,6 ms (`EXPLAIN ANALYZE`); el caso de uso entero, autorización incluida, 27 a 33 ms en 20 llamadas. Local, Windows con Docker Desktop, PostgreSQL 18.6, caché caliente y una tabla con un solo monitor: el benchmark B9 de la Fase 7 lo repite con 1 000 monitores. Las ventanas disponibles están limitadas por la retención: no se ofrece uptime de 90 días con 30 días de datos crudos.

## Estrategia futura

Ninguna de estas medidas entra sin su disparador.

### Rollups por hora

```text
monitor_check_rollups_hourly (
    monitor_id, bucket_start,                      -- PK
    total, up, degraded, down,
    response_time_sum_ms, response_time_max_ms,
    latency_histogram smallint[] / int[]           -- conteos por buckets fijos de latencia
)
```

- **Disparador:** `GET /api/v1/monitors/{id}/stats?window=30d` con p95 > 200 ms, dashboards que calculan el uptime de muchos monitores a la vez, o la necesidad de ventanas más largas que la retención cruda (90 días o 12 meses).
- **Percentiles:** no se pueden agregar sumando percentiles por hora. Se guarda un histograma de buckets fijos (por ejemplo, 12 buckets de 0 a 30 s en escala logarítmica) y los percentiles de ventanas largas se aproximan desde ahí. La precisión se documenta.
- **Alimentación:** un job cada hora agrega la hora cerrada anterior. Es idempotente (`INSERT … ON CONFLICT DO UPDATE`).
- **Retención:** 13 meses.
- **Módulo:** es el embrión natural de `analytics` ([evolución](../architecture/evolution.md)).

### Particionado

```sql
CREATE TABLE monitor_checks (...) PARTITION BY RANGE (checked_at);
CREATE TABLE monitor_checks_2026_10_01 PARTITION OF monitor_checks
    FOR VALUES FROM ('2026-10-01') TO ('2026-10-02');
```

- **Disparador (cualquiera):** más de ~100 M filas; una purga diaria de más de 10 min o que genera un bloat significativo; autovacuum incapaz de seguir el ritmo de `monitor_checks` (`n_dead_tup` creciendo de un día para otro).
- **Beneficio:** la retención pasa a ser `DROP TABLE` de la partición vieja (instantáneo, sin bloat) y las consultas por rango solo tocan las particiones relevantes.
- **Granularidad:** diaria a partir de unos 10 M filas por día. Semanal por debajo.
- **Gestión:** un job propio que crea las particiones con antelación y borra las viejas, o `pg_partman` si está disponible en el entorno.
- **Migración de la tabla existente:** tabla nueva particionada, doble escritura durante la ventana de retención y cambio de nombre. O, más simple, adjuntar la tabla actual como partición histórica.
- **La PK actual ya incluye `checked_at`**, que PostgreSQL exige en tablas particionadas.

### Archivado

- **Disparador:** necesidad de conservar el histórico crudo más allá de la retención, por auditoría, para SLA con clientes o para análisis retrospectivo.
- **Forma:** exportar las particiones viejas a ficheros (CSV comprimido o Parquet) en almacenamiento de objetos barato antes de borrarlas.
- **Costo:** almacenamiento de objetos y un proceso de exportación que mantener. Para un portafolio, probablemente nunca haga falta.

### Bases de datos de series temporales

| Opción | Cuándo tendría sentido | Costo |
|---|---|---|
| **TimescaleDB** (extensión de PostgreSQL) | Si el particionado y los rollups manuales se vuelven complejos de mantener. Aporta hypertables, compresión y agregados continuos | Cambio de imagen de PostgreSQL. Algunas funciones van con licencia propia de Timescale y no con la de PostgreSQL: hay que revisar cuáles |
| **ClickHouse** | Analytics sobre cientos de millones o miles de millones de checks con consultas ad hoc | Otro motor que operar. Encaja con un servicio de Analytics (Etapa 5) |
| **Prometheus / VictoriaMetrics** | **No** para los datos de producto: están pensados para métricas operativas con baja cardinalidad, y los checks por monitor son datos de negocio con alta cardinalidad | — |

**Regla:** PostgreSQL sigue siendo la fuente de verdad del estado y los incidentes. Un almacén de series temporales, si llega, guarda solo el histórico de checks y los agregados.
