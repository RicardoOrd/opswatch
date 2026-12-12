package io.github.ricardoord.opswatch.notification;

import java.time.Instant;
import java.util.UUID;

/**
 * The signing secret of a webhook channel was rotated. Published in the transaction of the rotation and heard
 * synchronously by {@code audit} (docs/architecture/events.md). It never carries the secret.
 *
 * @param rotatedBy who rotated it
 */
public record ChannelSecretRotated(UUID channelId, UUID organizationId, Instant occurredAt, UUID rotatedBy) {}
