package io.github.ricardoord.opswatch.organization;

import java.time.Instant;
import java.util.UUID;

/**
 * An organization changed its name. Published in the transaction of the rename, only when the name is another one, and
 * heard synchronously by {@code audit} (docs/architecture/events.md). It never reaches the event registry. The names
 * are labels that every member sees.
 *
 * @param previousName the name before
 * @param name the name now
 * @param renamedBy who renamed it
 */
public record OrganizationRenamed(
        UUID organizationId, String previousName, String name, Instant occurredAt, UUID renamedBy) {}
