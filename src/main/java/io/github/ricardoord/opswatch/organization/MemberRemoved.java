package io.github.ricardoord.opswatch.organization;

import java.time.Instant;
import java.util.UUID;

/**
 * A member is no longer one: they were removed, or they left. Published in the transaction of the removal and heard
 * synchronously by {@code audit} (docs/architecture/events.md).
 *
 * @param userId the member
 * @param role the role they had
 * @param removedBy who removed them; {@code removedBy.equals(userId)} means they left
 */
public record MemberRemoved(UUID organizationId, UUID userId, Role role, Instant occurredAt, UUID removedBy) {}
