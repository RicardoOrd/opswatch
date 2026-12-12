package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.organization.Role;
import java.time.Instant;
import java.util.UUID;

/** The membership that accepting an invitation created. */
public record AcceptedInvitation(UUID organizationId, String organizationName, Role role, Instant joinedAt) {}
