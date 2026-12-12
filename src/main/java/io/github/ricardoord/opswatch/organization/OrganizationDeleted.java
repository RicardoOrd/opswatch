package io.github.ricardoord.opswatch.organization;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * An organization was deleted (logically), together with its projects, each of which publishes its
 * {@link ProjectDeleted} in the same transaction. {@code notification} listens to it to delete the organization's
 * channels, and {@code audit} to record who deleted it. See docs/architecture/events.md.
 *
 * @param deletedBy who deleted it. Nullable only because the registry may still hold a publication written before OW-040,
 *     which has no such component and is read back without it; every event published now carries it
 */
public record OrganizationDeleted(
        UUID organizationId, Instant occurredAt, @Nullable UUID deletedBy) {}
