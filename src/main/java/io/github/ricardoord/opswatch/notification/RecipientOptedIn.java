package io.github.ricardoord.opswatch.notification;

import java.time.Instant;
import java.util.UUID;

/**
 * The owner of an address that had opted out undid it. Published in the transaction of the change, only when the
 * address was opted out, and heard synchronously by {@code audit} (docs/architecture/events.md). It names nobody and
 * carries no address.
 */
public record RecipientOptedIn(UUID confirmationId, UUID organizationId, Instant occurredAt) {}
