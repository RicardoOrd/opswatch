package io.github.ricardoord.opswatch.organization.domain;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.organization.Role;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class InvitationTest {

    private static final Instant NOW = Instant.parse("2026-12-11T10:00:00.123456789Z");
    private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

    private final Invitation invitation = Invitation.create(
            UUID.randomUUID(),
            UUID.randomUUID(),
            "  Luis@Example.COM ",
            Role.MEMBER,
            UUID.randomUUID(),
            Duration.ofDays(7),
            CLOCK);

    @Test
    void anInvitationIsCreatedPendingWithTheEmailNormalizedAndTimesInMicroseconds() {
        assertThat(invitation.email()).isEqualTo("luis@example.com");
        assertThat(invitation.createdAt()).isEqualTo(Instant.parse("2026-12-11T10:00:00.123456Z"));
        assertThat(invitation.expiresAt()).isEqualTo(Instant.parse("2026-12-18T10:00:00.123456Z"));
        assertThat(invitation.isOpen()).isTrue();
        assertThat(invitation.status(NOW)).isEqualTo(InvitationStatus.PENDING);
    }

    @Test
    void itExpiresAtItsExpiryInstantButStaysOpen() {
        Instant expiry = invitation.expiresAt();

        assertThat(invitation.status(expiry.minusNanos(1000))).isEqualTo(InvitationStatus.PENDING);
        assertThat(invitation.status(expiry)).isEqualTo(InvitationStatus.EXPIRED);
        assertThat(invitation.status(expiry.plus(Duration.ofDays(30)))).isEqualTo(InvitationStatus.EXPIRED);
        assertThat(invitation.isOpen()).isTrue();
    }

    @Test
    void anAcceptedOrRevokedInvitationIsNoLongerOpenWhateverItsExpiry() {
        Invitation accepted = new Invitation(
                invitation.id(),
                invitation.organizationId(),
                invitation.email(),
                invitation.role(),
                invitation.invitedBy(),
                invitation.createdAt(),
                invitation.expiresAt(),
                NOW,
                UUID.randomUUID(),
                null,
                null);
        Invitation revoked = new Invitation(
                invitation.id(),
                invitation.organizationId(),
                invitation.email(),
                invitation.role(),
                invitation.invitedBy(),
                invitation.createdAt(),
                invitation.expiresAt(),
                null,
                null,
                NOW,
                UUID.randomUUID());

        assertThat(accepted.isOpen()).isFalse();
        assertThat(accepted.status(NOW)).isEqualTo(InvitationStatus.ACCEPTED);
        assertThat(revoked.isOpen()).isFalse();
        assertThat(revoked.status(NOW.plus(Duration.ofDays(30)))).isEqualTo(InvitationStatus.REVOKED);
    }

    @Test
    void theEmailIsNormalizedAsUsersAreAndStaysOutOfToString() {
        assertThat(Invitation.normalizeEmail("  ANA@Example.com\t")).isEqualTo("ana@example.com");
        assertThat(invitation.toString()).doesNotContain("luis@example.com");
    }
}
