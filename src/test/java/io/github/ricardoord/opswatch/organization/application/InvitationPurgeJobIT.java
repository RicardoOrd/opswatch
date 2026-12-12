package io.github.ricardoord.opswatch.organization.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.awaitility.Awaitility;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionOperations;

/**
 * The daily purge of invitations against PostgreSQL: the ones that expired, were accepted or were revoked more than the
 * retention period ago (30 days) go; the rest stay. Dates come from this JVM's clock, never compared with the database's.
 */
@IntegrationTest
class InvitationPurgeJobIT {

    @Autowired
    private InvitationPurgeJob purgeJob;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TransactionOperations transactions;

    @Test
    void deletesTheInvitationsSettledBeforeTheRetentionAndKeepsTheRest() {
        UUID user = insertUser();
        UUID org = insertOrganization();
        Instant now = Instant.now();
        Instant longAgo = now.minus(Duration.ofDays(45));
        Instant recently = now.minus(Duration.ofDays(5));
        Instant later = now.plus(Duration.ofDays(5));

        UUID expiredLongAgo = insert(org, user, longAgo, null, null);
        UUID acceptedLongAgo = insert(org, user, later, longAgo, null);
        UUID revokedLongAgo = insert(org, user, later, null, longAgo);
        UUID expiredRecently = insert(org, user, recently, null, null);
        UUID acceptedRecently = insert(org, user, later, recently, null);
        UUID revokedRecently = insert(org, user, later, null, recently);
        UUID pending = insert(org, user, later, null, null);

        assertThat(purgeJob.purge()).isGreaterThanOrEqualTo(3);

        assertThat(existing(
                        expiredLongAgo,
                        acceptedLongAgo,
                        revokedLongAgo,
                        expiredRecently,
                        acceptedRecently,
                        revokedRecently,
                        pending))
                .containsExactlyInAnyOrder(expiredRecently, acceptedRecently, revokedRecently, pending);
    }

    @Test
    void purgingInBatchesDeletesEverythingThatIsDue() {
        UUID user = insertUser();
        UUID org = insertOrganization();
        Instant longAgo = Instant.now().minus(Duration.ofDays(45));
        UUID[] due = new UUID[InvitationPurgeJob.BATCH_SIZE + 5];
        for (int i = 0; i < due.length; i++) {
            due[i] = insert(org, user, longAgo, null, null);
        }

        assertThat(purgeJob.purge()).isGreaterThanOrEqualTo(due.length);

        assertThat(existing(due)).isEmpty();
    }

    /**
     * A resend renews the expiry of an expired invitation while the purge is running. A transaction that holds the
     * row stands for the resend; the purge runs on another thread and, with the row locked, either skips it or waits
     * for it (the second is what a purge without the row lock and without the conditions in the {@code DELETE} did:
     * it deleted the invitation once the resend committed). Whichever, the renewed invitation must survive.
     */
    @Test
    void aResendThatRenewsAnExpiredInvitationWhilePurgingKeepsIt() throws Exception {
        UUID user = insertUser();
        UUID org = insertOrganization();
        UUID id = insert(org, user, Instant.now().minus(Duration.ofDays(45)), null, null);
        OffsetDateTime renewed = at(Instant.now().plus(Duration.ofDays(7)));
        AtomicReference<Future<Integer>> purge = new AtomicReference<>();

        try (ExecutorService executor = Executors.newSingleThreadExecutor()) {
            transactions.executeWithoutResult(status -> {
                jdbc.update("UPDATE invitations SET token_hash = NULL, expires_at = ? WHERE id = ?", renewed, id);
                purge.set(executor.submit(purgeJob::purge));
                Awaitility.await()
                        .atMost(Duration.ofSeconds(30))
                        .until(() -> purge.get().isDone() || aDeleteIsWaitingForALock());
            });

            purge.get().get(30, TimeUnit.SECONDS);
        }

        assertThat(existing(id)).containsExactly(id);
        assertThat(jdbc.queryForObject("SELECT expires_at > now() FROM invitations WHERE id = ?", Boolean.class, id))
                .isTrue();
    }

    private boolean aDeleteIsWaitingForALock() {
        Integer waiting = jdbc.queryForObject("""
                SELECT count(*) FROM pg_stat_activity
                WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid() AND query LIKE '%DELETE FROM invitations%'""", Integer.class);
        return waiting != null && waiting > 0;
    }

    private UUID insert(
            UUID org, UUID invitedBy, Instant expiresAt, @Nullable Instant acceptedAt, @Nullable Instant revokedAt) {
        UUID id = UUID.randomUUID();
        UUID actor = acceptedAt != null || revokedAt != null ? invitedBy : null;
        Instant created = Instant.now().minus(Duration.ofDays(90));
        jdbc.update(
                """
                INSERT INTO invitations (id, organization_id, email, role, invited_by, created_at, expires_at,
                                         accepted_at, accepted_by, revoked_at, revoked_by)
                VALUES (?, ?, ?, 'MEMBER', ?, ?, ?, ?, ?, ?, ?)""",
                id,
                org,
                uniqueEmail(),
                invitedBy,
                at(created),
                at(expiresAt),
                acceptedAt == null ? null : at(acceptedAt),
                acceptedAt == null ? null : actor,
                revokedAt == null ? null : at(revokedAt),
                revokedAt == null ? null : actor);
        return id;
    }

    private List<UUID> existing(UUID... ids) {
        String placeholders = String.join(", ", Collections.nCopies(ids.length, "?"));
        return jdbc.queryForList(
                "SELECT id FROM invitations WHERE id IN (" + placeholders + ")", UUID.class, (Object[]) ids);
    }

    private UUID insertUser() {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, created_at, updated_at)
                VALUES (?, ?, 'Ana', '{bcrypt}not-a-real-hash', now(), now())""", id, uniqueEmail());
        return id;
    }

    private UUID insertOrganization() {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO organizations (id, name, created_at, updated_at) VALUES (?, 'CharityLink', now(), now())",
                id);
        return id;
    }

    private static OffsetDateTime at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
