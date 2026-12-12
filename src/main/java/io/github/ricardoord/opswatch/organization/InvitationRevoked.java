package io.github.ricardoord.opswatch.organization;

import java.time.Instant;
import java.util.UUID;

/**
 * An invitation was revoked: one event per invitation, in the transaction that revoked it, heard synchronously by
 * {@code audit} (docs/architecture/events.md).
 *
 * @param reason why it was revoked
 * @param revokedBy who revoked it; for {@link Reason#INVITER_LOST_PERMISSION}, who removed or demoted the inviter, or
 *     the inviter themselves if they left
 */
public record InvitationRevoked(
        UUID invitationId, UUID organizationId, Reason reason, Instant occurredAt, UUID revokedBy) {

    /** Why an invitation was revoked. */
    public enum Reason {
        /** A member revoked it. */
        MANUAL,
        /** Whoever made it was removed or demoted, and the role it gives needs a permission they no longer hold. */
        INVITER_LOST_PERMISSION
    }
}
