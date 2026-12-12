package io.github.ricardoord.opswatch.notification;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * A notification channel was deleted, by a member or with its project or organization: one event per channel, in the
 * transaction that deleted it, heard synchronously by {@code audit} (docs/architecture/events.md). Once it is gone the
 * API no longer shows its name, which every member of the organization saw.
 *
 * @param type {@code EMAIL} or {@code WEBHOOK}: the name of {@code ChannelType}, which is internal to the module
 * @param cause why it was deleted
 * @param deletedBy who deleted the channel, or the project or organization that took it along; null only when the event
 *     that provoked the deletion comes from a publication of the registry written before OW-040, which names nobody
 */
public record ChannelDeleted(
        UUID channelId,
        UUID organizationId,
        String name,
        String type,
        Cause cause,
        Instant occurredAt,
        @Nullable UUID deletedBy) {

    /** Why a channel was deleted. */
    public enum Cause {
        /** A member asked for it. */
        REQUEST,
        /** The project it was limited to was deleted. */
        PROJECT_DELETED,
        /** Its organization was deleted. */
        ORGANIZATION_DELETED
    }
}
