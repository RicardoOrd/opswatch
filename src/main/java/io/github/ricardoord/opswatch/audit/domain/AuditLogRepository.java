package io.github.ricardoord.opswatch.audit.domain;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * {@code audit_log_entries}, with plain JDBC: append-only, so there is no entity lifecycle to pay for.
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

    private static OffsetDateTime at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
