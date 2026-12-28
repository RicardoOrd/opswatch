package io.github.ricardoord.opswatch.audit.application;

import io.github.ricardoord.opswatch.organization.Role;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * What each action keeps in {@code details}: one record per shape, with the components named as the API of the audit log
 * returns them. A record is the whole of what is stored, so a field that is not here cannot reach the table: no URL, no
 * secret, no email address and no token. Names are labels that every member of the organization sees.
 */
final class AuditDetails {

    /** {@code {}}: the action says everything. */
    static final Map<String, Object> NONE = Map.of();

    private AuditDetails() {}

    record Change(String from, String to) {}

    /** {@code organization.updated}. */
    record Renamed(Change name) {}

    /** {@code invitation.created}. */
    record InvitationCreated(Role role) {}

    /** {@code invitation.revoked}: {@code manual} or {@code inviter-lost-permission}. */
    record InvitationRevoked(String reason) {}

    /** {@code member.joined}. */
    record MemberJoined(Role role, UUID invitationId) {}

    /** {@code member.role_changed}. */
    record RoleChanged(Role from, Role to) {}

    /** {@code member.removed} and {@code member.left}. */
    record MemberRole(Role role) {}

    /** {@code project.deleted}: the cause is {@code request} or {@code organization-deleted}. */
    record ProjectDeleted(String name, String cause) {}

    /** {@code monitor.deleted}: the cause is {@code request} or {@code project-deleted}. */
    record MonitorDeleted(String name, UUID projectId, String cause) {}

    /**
     * {@code monitor.paused}: the cause is {@code request} or {@code account-disabled}, and then the entry has no actor.
     * Entries written before the cause existed have none, and stay valid.
     */
    record MonitorPaused(UUID projectId, String cause) {}

    /** {@code monitor.resumed}. */
    record MonitorProject(UUID projectId) {}

    /** {@code channel.created}: {@code projectId} is null for a channel of every project. */
    record ChannelCreated(
            String name, String type, @Nullable UUID projectId) {}

    /** {@code channel.updated}: the names of the fields, never their values. */
    record ChannelUpdated(List<String> changed) {}

    /** {@code channel.deleted}: the cause is {@code request}, {@code project-deleted} or {@code organization-deleted}. */
    record ChannelDeleted(String name, String type, String cause) {}

    /** {@code recipient.opted_out}: {@code link} or {@code one-click}. */
    record Via(String via) {}
}
