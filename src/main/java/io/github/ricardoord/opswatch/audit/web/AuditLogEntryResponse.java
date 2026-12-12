package io.github.ricardoord.opswatch.audit.web;

import io.github.ricardoord.opswatch.audit.application.AuditLogItem;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * One entry of the audit log.
 *
 * @param action the name in the catalog, as {@code member.role_changed}
 * @param actor null when there was no user (the owner of a mailbox that confirms or opts out); never an email
 * @param details what is specific to the action, as the entry kept it
 * @param requestId the {@code X-Request-Id} of the request that caused it, chosen by the client: data, not proof; null
 *     outside an HTTP request
 */
public record AuditLogEntryResponse(
        UUID id,
        Instant occurredAt,
        String action,
        @Nullable Actor actor,
        Target target,
        Map<String, @Nullable Object> details,
        @Nullable String requestId) {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final TypeReference<Map<String, @Nullable Object>> DETAILS = new TypeReference<>() {};

    /** @param displayName null when the account no longer exists: the id stays, since it is what the entry recorded */
    public record Actor(UUID id, @Nullable String displayName) {}

    /** @param type what the action was done to: {@code organization}, {@code member}, {@code channel}... */
    public record Target(String type, UUID id) {}

    static AuditLogEntryResponse from(AuditLogItem item) {
        AuditLogItem.Actor actor = item.actor();
        return new AuditLogEntryResponse(
                item.id(),
                item.occurredAt(),
                item.action().value(),
                actor == null ? null : new Actor(actor.id(), actor.displayName()),
                new Target(item.action().targetType(), item.targetId()),
                JSON.readValue(item.details(), DETAILS),
                item.requestId());
    }
}
