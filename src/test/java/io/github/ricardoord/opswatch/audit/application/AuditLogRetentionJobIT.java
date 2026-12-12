package io.github.ricardoord.opswatch.audit.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.audit.domain.AuditLogRepository;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The purge against PostgreSQL. Its entries are from 1995, a past no other test uses, and its clock is fixed: the cutoff
 * falls among them and after nothing else, and does not depend on the clock of the database.
 */
@IntegrationTest
class AuditLogRetentionJobIT {

    private static final Instant NOW = Instant.parse("1995-06-01T00:00:00Z");
    private static final Duration RETENTION = Duration.ofDays(365);
    private static final Instant CUTOFF = NOW.minus(RETENTION);

    @Autowired
    private AuditLogRepository repository;

    @Autowired
    private TransactionTemplate transactions;

    @Autowired
    private JdbcTemplate jdbc;

    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private final UUID organization = UUID.randomUUID();

    /** What happened more than 365 days ago goes; what is at the cutoff or later stays. */
    @Test
    void deletesTheEntriesOlderThanTheRetentionInBatches() {
        UUID older = entry(CUTOFF.minus(Duration.ofDays(400)));
        UUID old = entry(CUTOFF.minus(Duration.ofDays(1)));
        UUID justBefore = entry(CUTOFF.minusNanos(1_000));
        UUID atTheCutoff = entry(CUTOFF);
        UUID recent = entry(NOW.minus(Duration.ofDays(1)));
        UUID future = entry(NOW.plus(Duration.ofDays(1)));

        // Batches of 2: three deleted, so a full batch and a short one
        long purged = job(2).purge();

        assertThat(purged).isEqualTo(3);
        assertThat(exists(older)).isFalse();
        assertThat(exists(old)).isFalse();
        assertThat(exists(justBefore)).isFalse();
        assertThat(exists(atTheCutoff)).isTrue();
        assertThat(exists(recent)).isTrue();
        assertThat(exists(future)).isTrue();
        assertThat(meters.counter(AuditLogRetentionJob.DELETED_ROWS, "table", AuditLogRetentionJob.TABLE)
                        .count())
                .isEqualTo(3);
        assertThat(meters.timer(AuditLogRetentionJob.DURATION, "table", AuditLogRetentionJob.TABLE)
                        .count())
                .isOne();
    }

    /** A batch as big as what is left is followed by one more that finds nothing: it does not stop early. */
    @Test
    void keepsGoingWhileABatchComesBackFull() {
        for (int day = 1; day <= 4; day++) {
            entry(CUTOFF.minus(Duration.ofDays(day)));
        }

        assertThat(job(2).purge()).isEqualTo(4);

        assertThat(left()).isZero();
    }

    @Test
    void deletesNothingWhenNothingIsOldEnough() {
        UUID recent = entry(NOW.minus(Duration.ofDays(30)));

        assertThat(job(10).purge()).isZero();

        assertThat(exists(recent)).isTrue();
    }

    private AuditLogRetentionJob job(int batchSize) {
        return new AuditLogRetentionJob(
                repository,
                new AuditLogRetentionProperties(RETENTION, batchSize),
                transactions,
                meters,
                Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private UUID entry(Instant occurredAt) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO audit_log_entries (id, organization_id, occurred_at, action, target_type, target_id)
                VALUES (?, ?, ?, 'monitor.paused', 'monitor', ?)""", id, organization, OffsetDateTime.ofInstant(occurredAt, ZoneOffset.UTC), UUID.randomUUID());
        return id;
    }

    private boolean exists(UUID entry) {
        Long found = jdbc.queryForObject("SELECT count(*) FROM audit_log_entries WHERE id = ?", Long.class, entry);
        return found != null && found > 0;
    }

    private long left() {
        Long found = jdbc.queryForObject(
                "SELECT count(*) FROM audit_log_entries WHERE organization_id = ?", Long.class, organization);
        return found == null ? 0 : found;
    }
}
