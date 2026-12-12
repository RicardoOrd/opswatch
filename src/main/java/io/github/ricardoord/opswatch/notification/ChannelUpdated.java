package io.github.ricardoord.opswatch.notification;

import java.time.Instant;
import java.util.Collections;
import java.util.EnumSet;
import java.util.Set;
import java.util.UUID;

/**
 * A notification channel changed. Published in the transaction of the change, only when something did, and heard
 * synchronously by {@code audit} (docs/architecture/events.md). It names the fields that changed and never their values:
 * a recipient or a URL is not for the audit log.
 *
 * @param changed what changed, never empty
 * @param updatedBy who changed it
 */
public record ChannelUpdated(
        UUID channelId, UUID organizationId, Set<Field> changed, Instant occurredAt, UUID updatedBy) {

    public ChannelUpdated {
        EnumSet<Field> copy = EnumSet.noneOf(Field.class);
        copy.addAll(changed);
        changed = Collections.unmodifiableSet(copy);
    }

    /** The fields of {@code UpdateChannelRequest} that an update can change, in the order the audit log lists them. */
    public enum Field {
        NAME,
        ENABLED,
        PROJECT_ID,
        EMAIL,
        WEBHOOK
    }
}
