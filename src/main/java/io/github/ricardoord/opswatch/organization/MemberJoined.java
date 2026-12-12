package io.github.ricardoord.opswatch.organization;

import java.time.Instant;
import java.util.UUID;

/**
 * Someone joined an organization by accepting an invitation. Published in the transaction of the acceptance and heard
 * synchronously by {@code audit} (docs/architecture/events.md). The user is who acted.
 *
 * @param role the role they joined with
 * @param invitationId the invitation they accepted
 */
public record MemberJoined(UUID organizationId, UUID userId, Role role, UUID invitationId, Instant occurredAt) {}
