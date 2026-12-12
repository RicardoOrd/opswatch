package io.github.ricardoord.opswatch.organization.web;

import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.organization.application.InvitationView;
import io.github.ricardoord.opswatch.organization.domain.InvitationStatus;
import java.time.Instant;
import java.util.UUID;

/**
 * An invitation as people see it, never with its token.
 *
 * @param status {@code PENDING}, or {@code EXPIRED} if it passed its expiry without being accepted or revoked
 * @param invitedBy the member who sent it
 */
public record InvitationResponse(
        UUID id,
        UUID organizationId,
        String email,
        Role role,
        InvitationStatus status,
        UUID invitedBy,
        Instant createdAt,
        Instant expiresAt) {

    static InvitationResponse from(InvitationView view) {
        var invitation = view.invitation();
        return new InvitationResponse(
                invitation.id(),
                invitation.organizationId(),
                invitation.email(),
                invitation.role(),
                view.status(),
                invitation.invitedBy(),
                invitation.createdAt(),
                invitation.expiresAt());
    }
}
