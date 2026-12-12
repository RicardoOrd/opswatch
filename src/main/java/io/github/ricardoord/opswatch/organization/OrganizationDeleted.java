package io.github.ricardoord.opswatch.organization;

import java.time.Instant;
import java.util.UUID;

/**
 * An organization was deleted (logically), together with its projects, each of which publishes its
 * {@link ProjectDeleted} in the same transaction. {@code notification} listens to it to delete the organization's
 * channels. See docs/architecture/events.md.
 */
public record OrganizationDeleted(UUID organizationId, Instant occurredAt) {}
