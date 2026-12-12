package io.github.ricardoord.opswatch.audit.domain;

import io.github.ricardoord.opswatch.shared.web.Keyset;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * {@code audit_log_entries}, with plain JDBC: append-only, so there is no entity lifecycle to pay for. The only thing
 * that deletes rows is the purge by age ({@link #deleteOccurredBefore}).
 */
@Repository
public class AuditLogRepository {

    private final JdbcClient jdbc;

    AuditLogRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Writes the entry in the transaction of the action it records. It does not require one itself: the only caller,
     * {@code AuditEventsListener}, does, and a repository without a proxy of its own is one a test can spy on.
     */
    public void insert(AuditLogEntry entry) {
        jdbc.sql("""
                        INSERT INTO audit_log_entries
                            (id, organization_id, occurred_at, actor_user_id, action, target_type, target_id, details,
                             request_id)
                        VALUES (:id, :organizationId, :occurredAt, :actor, :action, :targetType, :targetId,
                                CAST(:details AS jsonb), :requestId)""")
                .param("id", entry.id())
                .param("organizationId", entry.organizationId())
                .param("occurredAt", at(entry.occurredAt()))
                .param("actor", entry.actorUserId())
                .param("action", entry.action().value())
                .param("targetType", entry.action().targetType())
                .param("targetId", entry.targetId())
                .param("details", entry.details())
                .param("requestId", entry.requestId())
                .update();
    }

    /**
     * A page of the entries of an organization, newest first and, among those of one instant, the highest id first. The
     * position is the pair {@code (occurred_at, id)}, compared as a row: no {@code OFFSET}, which degrades with every
     * page, and no entry skipped when several share an instant.
     *
     * @param actions only these; empty for every action
     * @param actor only the entries done by this user; null for any
     * @param from inclusive; null for no lower bound
     * @param to exclusive; null for no upper bound
     * @param after the position of the cursor: only entries below it; null for the first page
     * @param rows at most this many
     */
    public List<AuditLogEntry> findPage(
            UUID organizationId,
            Set<AuditAction> actions,
            @Nullable UUID actor,
            @Nullable Instant from,
            @Nullable Instant to,
            @Nullable Keyset after,
            int rows) {
        StringBuilder sql = new StringBuilder("""
                SELECT id, organization_id, occurred_at, actor_user_id, action, target_id, details::text AS details,
                       request_id
                FROM audit_log_entries
                WHERE organization_id = :organizationId""");
        Map<String, Object> params = new HashMap<>();
        params.put("organizationId", organizationId);
        params.put("rows", rows);
        if (!actions.isEmpty()) {
            sql.append(" AND action IN (:actions)");
            params.put("actions", actions.stream().map(AuditAction::value).toList());
        }
        if (actor != null) {
            sql.append(" AND actor_user_id = :actor");
            params.put("actor", actor);
        }
        if (from != null) {
            sql.append(" AND occurred_at >= :from");
            params.put("from", at(from));
        }
        if (to != null) {
            sql.append(" AND occurred_at < :to");
            params.put("to", at(to));
        }
        if (after != null) {
            sql.append(" AND (occurred_at, id) < (:afterAt, :afterId)");
            params.put("afterAt", at(after.at()));
            params.put("afterId", after.id());
        }
        sql.append(" ORDER BY occurred_at DESC, id DESC LIMIT :rows");
        return jdbc.sql(sql.toString())
                .params(params)
                .query((row, number) -> new AuditLogEntry(
                        row.getObject("id", UUID.class),
                        row.getObject("organization_id", UUID.class),
                        row.getObject("occurred_at", OffsetDateTime.class).toInstant(),
                        row.getObject("actor_user_id", UUID.class),
                        action(row.getString("action")),
                        row.getObject("target_id", UUID.class),
                        row.getString("details"),
                        row.getString("request_id")))
                .list();
    }

    /**
     * Deletes up to {@code batch} entries that occurred before {@code cutoff} (docs/database/data-retention.md).
     * {@code SKIP LOCKED}: another instance purging at the same time takes other rows. Run it in a short transaction of
     * its own. The cutoff comes from the clock of the application, not from the database's.
     *
     * @return how many it deleted; fewer than {@code batch} when nothing is left
     */
    public int deleteOccurredBefore(Instant cutoff, int batch) {
        return jdbc.sql("""
                        DELETE FROM audit_log_entries
                        WHERE id = ANY (ARRAY(
                            SELECT id FROM audit_log_entries
                            WHERE occurred_at < :cutoff
                            LIMIT :batch
                            FOR UPDATE SKIP LOCKED))""").param("cutoff", at(cutoff)).param("batch", batch).update();
    }

    private static AuditAction action(String value) {
        return AuditAction.of(value)
                .orElseThrow(() -> new IllegalStateException("audit_log_entries holds an unknown action: " + value));
    }

    /** OffsetDateTime: the JDBC 4.2 type of timestamptz, which the PostgreSQL driver maps both ways. */
    private static OffsetDateTime at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
