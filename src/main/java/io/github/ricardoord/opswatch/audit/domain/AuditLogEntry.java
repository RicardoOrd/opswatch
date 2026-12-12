package io.github.ricardoord.opswatch.audit.domain;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * One row of {@code audit_log_entries}, append-only: nothing edits it. It carries no email address, URL, secret or
 * token, and neither does its {@code toString}.
 *
 * @param actorUserId who did it; null when there was no user (the owner of a mailbox that confirms or opts out)
 * @param targetId the id of what the action was done to, of the kind {@code action.targetType()}
 * @param details a JSON object with what is specific to the action
 * @param requestId the {@code X-Request-Id} of the request; null outside an HTTP request. Chosen by the client: data,
 *     not proof
 */
public record AuditLogEntry(
        UUID id,
        UUID organizationId,
        Instant occurredAt,
        @Nullable UUID actorUserId,
        AuditAction action,
        UUID targetId,
        String details,
        @Nullable String requestId) {}
