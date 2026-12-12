package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.notification.ChannelDeleted;
import io.github.ricardoord.opswatch.notification.domain.NotificationChannelCleanup;
import io.github.ricardoord.opswatch.notification.domain.NotificationChannelCleanup.DeletedChannel;
import io.github.ricardoord.opswatch.notification.domain.RecipientConfirmationRepository;
import io.github.ricardoord.opswatch.organization.OrganizationDeleted;
import io.github.ricardoord.opswatch.organization.ProjectDeleted;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.stereotype.Component;

/**
 * Deletes the channels of a deleted project or organization, with their deliveries, and the recipient confirmations of a
 * deleted organization (docs/architecture/events.md). After
 * the commit of the deletion, in a transaction of its own, with the publication in the registry: if the application
 * stops before this finishes, the next start runs it again. Delivery is at least once, and a second run finds nothing
 * left to delete.
 *
 * <p>Each channel it deletes publishes its {@link ChannelDeleted} in that same transaction, with the actor and the
 * instant of the deletion that provoked it, so that the audit log keeps what disappeared and who made it disappear. A
 * second run deletes nothing and publishes nothing.
 *
 * <p>Renaming this class or its methods leaves the pending publications without a listener: Spring Modulith marks them
 * {@code FAILED} on the next start. Complete or migrate them first.
 */
@Component
class ChannelCleanupListener {

    private static final Logger log = LoggerFactory.getLogger(ChannelCleanupListener.class);

    private final NotificationChannelCleanup channels;
    private final RecipientConfirmationRepository confirmations;
    private final ApplicationEventPublisher events;

    ChannelCleanupListener(
            NotificationChannelCleanup channels,
            RecipientConfirmationRepository confirmations,
            ApplicationEventPublisher events) {
        this.channels = channels;
        this.confirmations = confirmations;
        this.events = events;
    }

    /**
     * The channels limited to the project; those of every project stay. When the project went with its organization,
     * the channels say so.
     */
    @ApplicationModuleListener
    void on(ProjectDeleted event) {
        List<DeletedChannel> deleted = channels.deleteByProjectId(event.projectId());
        ChannelDeleted.Cause cause = event.cause() == ProjectDeleted.Cause.ORGANIZATION_DELETED
                ? ChannelDeleted.Cause.ORGANIZATION_DELETED
                : ChannelDeleted.Cause.PROJECT_DELETED;
        publish(deleted, cause, event.occurredAt(), event.deletedBy());
        log.atDebug()
                .addKeyValue("project.id", event.projectId())
                .log("Deleted {} channels of deleted project {}", deleted.size(), event.projectId());
    }

    /**
     * Every channel of the organization: those of every project would otherwise still be told about the incidents
     * that the deletion of its monitors resolves. And the confirmations of its recipients: nobody can use them any more.
     */
    @ApplicationModuleListener
    void on(OrganizationDeleted event) {
        List<DeletedChannel> deleted = channels.deleteByOrganizationId(event.organizationId());
        publish(deleted, ChannelDeleted.Cause.ORGANIZATION_DELETED, event.occurredAt(), event.deletedBy());
        int deletedConfirmations = confirmations.deleteByOrganizationId(event.organizationId());
        log.atDebug()
                .addKeyValue("organization.id", event.organizationId())
                .log(
                        "Deleted {} channels and {} recipient confirmations of deleted organization {}",
                        deleted.size(),
                        deletedConfirmations,
                        event.organizationId());
    }

    private void publish(
            List<DeletedChannel> deleted, ChannelDeleted.Cause cause, Instant occurredAt, @Nullable UUID deletedBy) {
        for (DeletedChannel channel : deleted) {
            events.publishEvent(new ChannelDeleted(
                    channel.id(),
                    channel.organizationId(),
                    channel.name(),
                    channel.type().name(),
                    cause,
                    occurredAt,
                    deletedBy));
        }
    }
}
