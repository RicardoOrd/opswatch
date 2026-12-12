package io.github.ricardoord.opswatch.audit.domain;

import java.util.Arrays;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The closed catalog of what the audit log records. The database only checks the shape of {@code action}
 * ({@code ^[a-z]+\.[a-z_]+$}); what exists is decided here, so a new action needs no migration. Every action has one
 * kind of target, whose id goes in {@code target_id}.
 */
public enum AuditAction {
    ORGANIZATION_UPDATED("organization.updated", "organization"),
    ORGANIZATION_DELETED("organization.deleted", "organization"),
    INVITATION_CREATED("invitation.created", "invitation"),
    INVITATION_REVOKED("invitation.revoked", "invitation"),
    MEMBER_JOINED("member.joined", "member"),
    MEMBER_ROLE_CHANGED("member.role_changed", "member"),
    MEMBER_REMOVED("member.removed", "member"),
    MEMBER_LEFT("member.left", "member"),
    PROJECT_DELETED("project.deleted", "project"),
    MONITOR_DELETED("monitor.deleted", "monitor"),
    MONITOR_PAUSED("monitor.paused", "monitor"),
    MONITOR_RESUMED("monitor.resumed", "monitor"),
    CHANNEL_CREATED("channel.created", "channel"),
    CHANNEL_UPDATED("channel.updated", "channel"),
    CHANNEL_DELETED("channel.deleted", "channel"),
    CHANNEL_SECRET_ROTATED("channel.secret_rotated", "channel"),
    RECIPIENT_CONFIRMED("recipient.confirmed", "recipient"),
    RECIPIENT_OPTED_OUT("recipient.opted_out", "recipient"),
    RECIPIENT_OPTED_IN("recipient.opted_in", "recipient");

    private static final Map<String, AuditAction> BY_VALUE =
            Arrays.stream(values()).collect(Collectors.toUnmodifiableMap(AuditAction::value, Function.identity()));

    private final String value;
    private final String targetType;

    AuditAction(String value, String targetType) {
        this.value = value;
        this.targetType = targetType;
    }

    /** @return the action stored as {@code value}, or empty if the catalog has no such action */
    public static Optional<AuditAction> of(String value) {
        return Optional.ofNullable(BY_VALUE.get(value));
    }

    /** As stored in {@code audit_log_entries.action}. */
    public String value() {
        return value;
    }

    /** As stored in {@code audit_log_entries.target_type}. */
    public String targetType() {
        return targetType;
    }
}
