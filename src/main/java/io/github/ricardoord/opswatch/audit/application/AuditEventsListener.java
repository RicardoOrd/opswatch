package io.github.ricardoord.opswatch.audit.application;

import io.github.ricardoord.opswatch.audit.domain.AuditAction;
import io.github.ricardoord.opswatch.audit.domain.AuditLogEntry;
import io.github.ricardoord.opswatch.audit.domain.AuditLogRepository;
import io.github.ricardoord.opswatch.monitoring.MonitorDeleted;
import io.github.ricardoord.opswatch.monitoring.MonitorPaused;
import io.github.ricardoord.opswatch.monitoring.MonitorResumed;
import io.github.ricardoord.opswatch.notification.ChannelCreated;
import io.github.ricardoord.opswatch.notification.ChannelDeleted;
import io.github.ricardoord.opswatch.notification.ChannelSecretRotated;
import io.github.ricardoord.opswatch.notification.ChannelUpdated;
import io.github.ricardoord.opswatch.notification.RecipientConfirmed;
import io.github.ricardoord.opswatch.notification.RecipientOptedIn;
import io.github.ricardoord.opswatch.notification.RecipientOptedOut;
import io.github.ricardoord.opswatch.organization.InvitationCreated;
import io.github.ricardoord.opswatch.organization.InvitationRevoked;
import io.github.ricardoord.opswatch.organization.MemberJoined;
import io.github.ricardoord.opswatch.organization.MemberRemoved;
import io.github.ricardoord.opswatch.organization.MemberRoleChanged;
import io.github.ricardoord.opswatch.organization.OrganizationDeleted;
import io.github.ricardoord.opswatch.organization.OrganizationRenamed;
import io.github.ricardoord.opswatch.organization.ProjectDeleted;
import io.github.ricardoord.opswatch.shared.id.IdGenerator;
import io.github.ricardoord.opswatch.shared.web.RequestIdFilter;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/**
 * Turns the events of the sensitive actions into audit log entries, synchronously, inside the transaction of the action
 * that published them (docs/architecture/events.md): if the action rolls back, the entry goes with it, and if the entry
 * cannot be written, the action fails. {@code MANDATORY}: an event published outside a transaction makes the action
 * fail instead of leaving an entry that is not atomic with it.
 *
 * <p>These are plain {@code @EventListener}s, never {@code @ApplicationModuleListener}: that one runs after the commit,
 * in another transaction, and an action could commit without its entry. They are not in the event registry either.
 *
 * <p>One method per event, each saying the action, the target and the {@link AuditDetails}. An event that arrives
 * without something it should carry fails here: the audit log never guesses.
 */
@Component
@Transactional(propagation = Propagation.MANDATORY)
class AuditEventsListener {

    /** Its own mapper: what is stored must not change with the settings of the web layer. */
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final AuditLogRepository log;
    private final IdGenerator ids;

    AuditEventsListener(AuditLogRepository log, IdGenerator ids) {
        this.log = log;
        this.ids = ids;
    }

    @EventListener
    void on(OrganizationRenamed event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                event.renamedBy(),
                AuditAction.ORGANIZATION_UPDATED,
                event.organizationId(),
                new AuditDetails.Renamed(new AuditDetails.Change(event.previousName(), event.name())));
    }

    @EventListener
    void on(OrganizationDeleted event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                event.deletedBy(),
                AuditAction.ORGANIZATION_DELETED,
                event.organizationId(),
                AuditDetails.NONE);
    }

    @EventListener
    void on(InvitationCreated event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                event.invitedBy(),
                AuditAction.INVITATION_CREATED,
                event.invitationId(),
                new AuditDetails.InvitationCreated(event.role()));
    }

    @EventListener
    void on(InvitationRevoked event) {
        String reason = switch (event.reason()) {
            case MANUAL -> "manual";
            case INVITER_LOST_PERMISSION -> "inviter-lost-permission";
        };
        write(
                event.organizationId(),
                event.occurredAt(),
                event.revokedBy(),
                AuditAction.INVITATION_REVOKED,
                event.invitationId(),
                new AuditDetails.InvitationRevoked(reason));
    }

    @EventListener
    void on(MemberJoined event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                event.userId(),
                AuditAction.MEMBER_JOINED,
                event.userId(),
                new AuditDetails.MemberJoined(event.role(), event.invitationId()));
    }

    @EventListener
    void on(MemberRoleChanged event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                event.changedBy(),
                AuditAction.MEMBER_ROLE_CHANGED,
                event.userId(),
                new AuditDetails.RoleChanged(event.from(), event.to()));
    }

    /** Leaving and being removed are one event, told apart by who did it: nobody is removed by themselves. */
    @EventListener
    void on(MemberRemoved event) {
        AuditAction action =
                event.removedBy().equals(event.userId()) ? AuditAction.MEMBER_LEFT : AuditAction.MEMBER_REMOVED;
        write(
                event.organizationId(),
                event.occurredAt(),
                event.removedBy(),
                action,
                event.userId(),
                new AuditDetails.MemberRole(event.role()));
    }

    @EventListener
    void on(ProjectDeleted event) {
        String cause = switch (Objects.requireNonNull(
                event.cause(), "A ProjectDeleted without a cause reached the audit log")) {
            case REQUEST -> "request";
            case ORGANIZATION_DELETED -> "organization-deleted";
        };
        write(
                event.organizationId(),
                event.occurredAt(),
                event.deletedBy(),
                AuditAction.PROJECT_DELETED,
                event.projectId(),
                new AuditDetails.ProjectDeleted(
                        Objects.requireNonNull(event.name(), "A ProjectDeleted without a name reached the audit log"),
                        cause));
    }

    @EventListener
    void on(MonitorDeleted event) {
        String cause = switch (event.cause()) {
            case REQUEST -> "request";
            case PROJECT_DELETED -> "project-deleted";
        };
        write(
                event.organizationId(),
                event.occurredAt(),
                event.deletedBy(),
                AuditAction.MONITOR_DELETED,
                event.monitorId(),
                new AuditDetails.MonitorDeleted(event.name(), event.projectId(), cause));
    }

    @EventListener
    void on(MonitorPaused event) {
        String cause = switch (event.cause()) {
            case REQUEST -> "request";
            case ACCOUNT_DISABLED -> "account-disabled";
        };
        write(
                event.organizationId(),
                event.occurredAt(),
                event.pausedBy(),
                AuditAction.MONITOR_PAUSED,
                event.monitorId(),
                new AuditDetails.MonitorPaused(event.projectId(), cause));
    }

    @EventListener
    void on(MonitorResumed event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                event.resumedBy(),
                AuditAction.MONITOR_RESUMED,
                event.monitorId(),
                new AuditDetails.MonitorProject(event.projectId()));
    }

    @EventListener
    void on(ChannelCreated event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                event.createdBy(),
                AuditAction.CHANNEL_CREATED,
                event.channelId(),
                new AuditDetails.ChannelCreated(event.name(), event.type(), event.projectId()));
    }

    /** The names of the fields, in the order of {@link ChannelUpdated.Field}, in the spelling of the API. */
    @EventListener
    void on(ChannelUpdated event) {
        List<String> changed = event.changed().stream()
                .map(field -> switch (field) {
                    case NAME -> "name";
                    case ENABLED -> "enabled";
                    case PROJECT_ID -> "projectId";
                    case EMAIL -> "email";
                    case WEBHOOK -> "webhook";
                })
                .toList();
        write(
                event.organizationId(),
                event.occurredAt(),
                event.updatedBy(),
                AuditAction.CHANNEL_UPDATED,
                event.channelId(),
                new AuditDetails.ChannelUpdated(changed));
    }

    @EventListener
    void on(ChannelDeleted event) {
        String cause = switch (event.cause()) {
            case REQUEST -> "request";
            case PROJECT_DELETED -> "project-deleted";
            case ORGANIZATION_DELETED -> "organization-deleted";
        };
        write(
                event.organizationId(),
                event.occurredAt(),
                event.deletedBy(),
                AuditAction.CHANNEL_DELETED,
                event.channelId(),
                new AuditDetails.ChannelDeleted(event.name(), event.type(), cause));
    }

    @EventListener
    void on(ChannelSecretRotated event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                event.rotatedBy(),
                AuditAction.CHANNEL_SECRET_ROTATED,
                event.channelId(),
                AuditDetails.NONE);
    }

    /** No actor: the owner of a mailbox has no account. */
    @EventListener
    void on(RecipientConfirmed event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                null,
                AuditAction.RECIPIENT_CONFIRMED,
                event.confirmationId(),
                AuditDetails.NONE);
    }

    @EventListener
    void on(RecipientOptedOut event) {
        String via = switch (event.via()) {
            case LINK -> "link";
            case ONE_CLICK -> "one-click";
        };
        write(
                event.organizationId(),
                event.occurredAt(),
                null,
                AuditAction.RECIPIENT_OPTED_OUT,
                event.confirmationId(),
                new AuditDetails.Via(via));
    }

    @EventListener
    void on(RecipientOptedIn event) {
        write(
                event.organizationId(),
                event.occurredAt(),
                null,
                AuditAction.RECIPIENT_OPTED_IN,
                event.confirmationId(),
                AuditDetails.NONE);
    }

    /** PostgreSQL keeps microseconds: truncating makes what is written match what a later read returns. */
    private void write(
            UUID organizationId,
            Instant occurredAt,
            @Nullable UUID actorId,
            AuditAction action,
            UUID targetId,
            Object details) {
        log.insert(new AuditLogEntry(
                ids.next(),
                organizationId,
                occurredAt.truncatedTo(ChronoUnit.MICROS),
                actorId,
                action,
                targetId,
                JSON.writeValueAsString(details),
                RequestIdFilter.current()));
    }
}
