package io.github.ricardoord.opswatch.notification.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.notification.NotificationRows;
import io.github.ricardoord.opswatch.notification.domain.ChannelType;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.shared.web.PatchField;
import java.security.SecureRandom;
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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionOperations;

/**
 * The daily purge of recipient confirmations against PostgreSQL: the ones that no channel references and were last asked
 * for (or created, if never asked for) more than 24 hours ago go; the rest stay. Dates come from this JVM's clock, never
 * compared with the database's.
 */
@IntegrationTest
class RecipientConfirmationPurgeJobIT {

    private static final SecureRandom RANDOM = new SecureRandom();

    @Autowired
    private RecipientConfirmationPurgeJob purgeJob;

    @Autowired
    private ChannelService channels;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TransactionOperations transactions;

    private NotificationRows rows;

    @BeforeEach
    void setUp() {
        rows = new NotificationRows(jdbc);
    }

    @Test
    void deletesTheOldOrphansAndKeepsTheOnesWithAChannelOrARecentRequest() {
        UUID org = rows.organization();
        UUID channel = rows.channel(org, null, ChannelType.EMAIL, true);
        Instant now = Instant.now();
        Instant longAgo = now.minus(Duration.ofDays(3));
        Instant recently = now.minus(Duration.ofHours(1));

        UUID askedLongAgo = insert(org, longAgo, longAgo);
        UUID neverAskedAndOld = insert(org, null, longAgo);
        UUID askedRecently = insert(org, recently, longAgo);
        UUID neverAskedAndNew = insert(org, null, recently);
        UUID usedByAChannel = insert(org, longAgo, longAgo);
        reference(channel, usedByAChannel);

        assertThat(purgeJob.purge()).isGreaterThanOrEqualTo(2);

        assertThat(existing(askedLongAgo, neverAskedAndOld, askedRecently, neverAskedAndNew, usedByAChannel))
                .containsExactlyInAnyOrder(askedRecently, neverAskedAndNew, usedByAChannel);
    }

    /** An opt-out is a suppression list: deleting it would let removing the address and adding it back reopen the sending. */
    @Test
    void anOptedOutOrphanIsNeverDeletedHoweverOld() {
        UUID org = rows.organization();
        Instant longAgo = Instant.now().minus(Duration.ofDays(3000));
        UUID optedOut = insert(org, longAgo, longAgo);
        jdbc.update(
                "UPDATE recipient_confirmations SET status = 'OPTED_OUT', opted_out_at = ? WHERE id = ?",
                at(longAgo),
                optedOut);
        UUID pending = insert(org, longAgo, longAgo);

        assertThat(purgeJob.purge()).isGreaterThanOrEqualTo(1);

        assertThat(existing(optedOut, pending)).containsExactly(optedOut);
    }

    @Test
    void purgingInBatchesDeletesEverythingThatIsDue() {
        UUID org = rows.organization();
        Instant longAgo = Instant.now().minus(Duration.ofDays(3));
        UUID[] due = new UUID[RecipientConfirmationPurgeJob.BATCH_SIZE + 5];
        for (int i = 0; i < due.length; i++) {
            due[i] = insert(org, longAgo, longAgo);
        }

        assertThat(purgeJob.purge()).isGreaterThanOrEqualTo(due.length);

        assertThat(existing(due)).isEmpty();
    }

    /**
     * A change of a channel that adds an address back finds its row, which is an old orphan, and holds it until it
     * commits. A transaction that holds the row stands for it; the purge runs on another thread and must skip the row, so
     * that the reference that comes next does not point to nothing.
     */
    @Test
    void anOrphanThatAChangeIsAddingBackWhilePurgingStays() throws Exception {
        UUID org = rows.organization();
        UUID channel = rows.channel(org, null, ChannelType.EMAIL, true);
        Instant longAgo = Instant.now().minus(Duration.ofDays(3));
        UUID id = insert(org, longAgo, longAgo);
        AtomicReference<Future<Integer>> purge = new AtomicReference<>();

        try (ExecutorService executor = Executors.newSingleThreadExecutor()) {
            transactions.executeWithoutResult(status -> {
                // What the upsert does to a row that already exists
                jdbc.update("UPDATE recipient_confirmations SET organization_id = organization_id WHERE id = ?", id);
                purge.set(executor.submit(purgeJob::purge));
                // It skips the row instead of waiting for it
                Awaitility.await()
                        .atMost(Duration.ofSeconds(30))
                        .until(() -> purge.get().isDone());
                reference(channel, id);
            });

            purge.get().get(30, TimeUnit.SECONDS);
        }

        assertThat(existing(id)).containsExactly(id);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM channel_recipients WHERE confirmation_id = ?", Integer.class, id))
                .isOne();
    }

    /**
     * The other side of the race: the purge has the old orphan locked and deletes it while a change of a channel is
     * adding the address back. The change waits for the row, finds it gone and creates it again: the response is a
     * success and the address ends with a row and the reference, instead of the reference failing on a missing row.
     */
    @Test
    void addingBackAnAddressWhileThePurgeDeletesItsOrphanDoesNotFail() throws Exception {
        UUID org = rows.organization();
        UUID owner = rows.user();
        jdbc.update("""
                INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", org, owner, Role.OWNER.name());
        String address = "recipient-" + UUID.randomUUID() + "@example.com";
        String other = "recipient-" + UUID.randomUUID() + "@example.com";
        UUID channel = channels.create(owner, org, "On call", null, new ChannelDestination.Email(List.of(address)))
                .channel()
                .id();
        channels.update(
                owner, channel, null, null, PatchField.absent(), new ChannelDestination.Email(List.of(other)), null);
        UUID orphan = jdbc.queryForObject("""
                SELECT rc.id FROM recipient_confirmations rc
                WHERE rc.organization_id = ? AND NOT EXISTS (SELECT 1 FROM channel_recipients cr WHERE cr.confirmation_id = rc.id)""", UUID.class, org);
        Instant longAgo = Instant.now().minus(Duration.ofDays(3));
        jdbc.update(
                "UPDATE recipient_confirmations SET requested_at = ?, created_at = ? WHERE id = ?",
                at(longAgo),
                at(longAgo),
                orphan);
        AtomicReference<Future<ChannelView>> change = new AtomicReference<>();

        try (ExecutorService executor = Executors.newSingleThreadExecutor()) {
            transactions.executeWithoutResult(status -> {
                // The purge has it locked
                jdbc.queryForList("SELECT id FROM recipient_confirmations WHERE id = ? FOR UPDATE", orphan);
                change.set(executor.submit(() -> channels.update(
                        owner,
                        channel,
                        null,
                        null,
                        PatchField.absent(),
                        new ChannelDestination.Email(List.of(other, address)),
                        null)));
                Awaitility.await()
                        .atMost(Duration.ofSeconds(30))
                        .until(() -> change.get().isDone() || anInsertIsWaitingForALock());
                // And now it deletes it
                jdbc.update("DELETE FROM recipient_confirmations WHERE id = ?", orphan);
            });

            ChannelView changed = change.get().get(30, TimeUnit.SECONDS);
            assertThat(changed.channel().id()).isEqualTo(channel);
        }

        assertThat(existing(orphan)).isEmpty();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM channel_recipients WHERE channel_id = ?", Integer.class, channel))
                .isEqualTo(2);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM recipient_confirmations WHERE organization_id = ?", Integer.class, org))
                .isEqualTo(2);
    }

    private boolean anInsertIsWaitingForALock() {
        Integer waiting = jdbc.queryForObject("""
                SELECT count(*) FROM pg_stat_activity
                WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid()
                  AND query LIKE '%INSERT INTO recipient_confirmations%'""", Integer.class);
        return waiting != null && waiting > 0;
    }

    private UUID insert(UUID org, @Nullable Instant requestedAt, Instant createdAt) {
        UUID id = UUID.randomUUID();
        byte[] fingerprint = new byte[32];
        RANDOM.nextBytes(fingerprint);
        jdbc.update(
                """
                INSERT INTO recipient_confirmations (id, organization_id, address_fingerprint, address_ciphertext,
                                                     requested_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?)""",
                id,
                org,
                fingerprint,
                new byte[] {1, 2, 3},
                requestedAt == null ? null : at(requestedAt),
                at(createdAt));
        return id;
    }

    private void reference(UUID channel, UUID confirmation) {
        jdbc.update(
                "INSERT INTO channel_recipients (channel_id, confirmation_id) VALUES (?, ?)", channel, confirmation);
    }

    private List<UUID> existing(UUID... ids) {
        String placeholders = String.join(", ", Collections.nCopies(ids.length, "?"));
        return jdbc.queryForList(
                "SELECT id FROM recipient_confirmations WHERE id IN (" + placeholders + ")", UUID.class, (Object[])
                        ids);
    }

    private static OffsetDateTime at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
