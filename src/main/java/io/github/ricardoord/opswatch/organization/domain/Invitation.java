package io.github.ricardoord.opswatch.organization.domain;

import io.github.ricardoord.opswatch.organization.Role;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Locale;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * An offer to join an organization with a role, addressed to an email. The person it is addressed to accepts it with
 * their own account, whose verified email must be that one. See docs/architecture/domain-model.md#invitation.
 *
 * <p>An invitation is only read through {@link InvitationRepository}: its transitions are conditional {@code UPDATE}s
 * that the database decides, so it carries no state to change. The token is not here either: only its hash is stored,
 * and the service never needs it.
 *
 * @param email normalized, as users' emails are
 * @param invitedBy the member who sent it
 * @param acceptedBy null until accepted, and again if that account is deleted later
 */
public record Invitation(
        UUID id,
        UUID organizationId,
        String email,
        Role role,
        UUID invitedBy,
        Instant createdAt,
        Instant expiresAt,
        @Nullable Instant acceptedAt,
        @Nullable UUID acceptedBy,
        @Nullable Instant revokedAt,
        @Nullable UUID revokedBy) {

    /** A new pending invitation, valid for {@code ttl} from now. */
    public static Invitation create(
            UUID id, UUID organizationId, String email, Role role, UUID invitedBy, Duration ttl, Clock clock) {
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        return new Invitation(
                id, organizationId, normalizeEmail(email), role, invitedBy, now, now.plus(ttl), null, null, null, null);
    }

    /**
     * The form in which the emails of invitations are stored and compared with the account's: the same as the
     * identity module's (without surrounding spaces and in lower case).
     */
    public static String normalizeEmail(String email) {
        return email.strip().toLowerCase(Locale.ROOT);
    }

    public InvitationStatus status(Instant now) {
        if (acceptedAt != null) {
            return InvitationStatus.ACCEPTED;
        }
        if (revokedAt != null) {
            return InvitationStatus.REVOKED;
        }
        return expiresAt.isAfter(now) ? InvitationStatus.PENDING : InvitationStatus.EXPIRED;
    }

    /** Neither accepted nor revoked, whether or not it expired. */
    public boolean isOpen() {
        return acceptedAt == null && revokedAt == null;
    }

    /** Never the email: logs and error reports carry the toString of what they hold. */
    @Override
    public String toString() {
        return "Invitation[id=" + id + ", organizationId=" + organizationId + ", role=" + role + "]";
    }
}
