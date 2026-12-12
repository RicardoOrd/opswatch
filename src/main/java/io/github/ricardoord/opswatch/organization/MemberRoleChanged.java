package io.github.ricardoord.opswatch.organization;

import java.time.Instant;
import java.util.UUID;

/**
 * A member's role changed. Published in the transaction of the change, only when the role is another one, and heard
 * synchronously by {@code audit} (docs/architecture/events.md).
 *
 * @param userId the member
 * @param changedBy who changed it; the member themselves when they step down
 */
public record MemberRoleChanged(
        UUID organizationId, UUID userId, Role from, Role to, Instant occurredAt, UUID changedBy) {}
