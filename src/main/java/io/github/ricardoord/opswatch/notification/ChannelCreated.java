package io.github.ricardoord.opswatch.notification;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * A notification channel was created. Published in the transaction that saves it and heard synchronously by
 * {@code audit} (docs/architecture/events.md). It carries neither the recipients nor the URL of the webhook, only the
 * name, which every member of the organization sees.
 *
 * @param type {@code EMAIL} or {@code WEBHOOK}: the name of {@code ChannelType}, which is internal to the module
 * @param projectId the project it is limited to; null for every project
 * @param createdBy who created it
 */
public record ChannelCreated(
        UUID channelId,
        UUID organizationId,
        @Nullable UUID projectId,
        String name,
        String type,
        Instant occurredAt,
        UUID createdBy) {}
