package io.github.ricardoord.opswatch.organization.web;

import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.organization.application.AcceptedInvitation;
import java.time.Instant;
import java.util.UUID;

/** The membership an accepted invitation created. */
public record AcceptedInvitationResponse(UUID organizationId, String organizationName, Role role, Instant joinedAt) {

    static AcceptedInvitationResponse from(AcceptedInvitation accepted) {
        return new AcceptedInvitationResponse(
                accepted.organizationId(), accepted.organizationName(), accepted.role(), accepted.joinedAt());
    }
}
