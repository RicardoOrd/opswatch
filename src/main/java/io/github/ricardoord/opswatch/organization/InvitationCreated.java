package io.github.ricardoord.opswatch.organization;

import java.time.Instant;
import java.util.UUID;

/**
 * An invitation was created. Published in the transaction that inserts it and heard synchronously by {@code audit}
 * (docs/architecture/events.md). It carries no email: whoever reads the audit log learns nothing about the person
 * invited.
 *
 * @param role the role the invitation gives
 * @param invitedBy who invited
 */
public record InvitationCreated(
        UUID invitationId, UUID organizationId, Role role, Instant occurredAt, UUID invitedBy) {}
