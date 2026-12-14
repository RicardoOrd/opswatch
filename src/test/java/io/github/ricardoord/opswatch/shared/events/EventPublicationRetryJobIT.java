package io.github.ricardoord.opswatch.shared.events;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.shared.lock.LockSpace;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.modulith.events.FailedEventPublications;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The retry of the failed publications against PostgreSQL and the real registry of Spring Modulith (OW-037). The
 * publications are real: a listener fails once, which leaves the row {@code FAILED} with its listener and event as the
 * registry wrote them; then the test moves the dates, the attempts and the status of its own rows to the case it needs.
 * The job is built here because the {@code test} profile turns the scheduled one off: it would resubmit the failed
 * rows that other tests leave in the shared database. Every check is on the rows and the invocations of this class.
 */
@IntegrationTest
@Import(EventPublicationRetryJobIT.RetryListener.class)
class EventPublicationRetryJobIT {

    private static final Duration ASYNC = Duration.ofSeconds(10);
    private static final EventPublicationRetryProperties PROPERTIES = new EventPublicationRetryProperties(
            List.of(Duration.ofMinutes(1), Duration.ofMinutes(5), Duration.ofMinutes(30), Duration.ofHours(2)),
            5,
            500,
            Duration.ofMinutes(5));

    /** How often the listener ran for each event, the original attempt included. */
    private static final Map<UUID, AtomicInteger> INVOCATIONS = new ConcurrentHashMap<>();

    /** The events whose listener fails: every other one completes. */
    private static final Map<UUID, Boolean> FAILS = new ConcurrentHashMap<>();

    @Autowired
    private ApplicationEventPublisher events;

    @Autowired
    private TransactionTemplate transactions;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private FailedEventPublications failedPublications;

    @Autowired
    private Clock clock;

    private EventPublicationRetryJob job;

    @BeforeEach
    void buildTheJob() {
        job = new EventPublicationRetryJob(failedPublications, dataSource, PROPERTIES, clock);
    }

    @AfterEach
    void deleteTheTestPublications() {
        for (String table : List.of("event_publication", "event_publication_archive")) {
            jdbc.sql("DELETE FROM " + table + " WHERE event_type = :type")
                    .param("type", RetryEvent.class.getName())
                    .update();
        }
        INVOCATIONS.clear();
        FAILS.clear();
    }

    @Test
    void aRecentFailureIsNotResubmitted() {
        UUID id = failedOnce();
        // The attempt that failed is a few seconds old: the first wait is a minute
        age(id, 1, clock.instant().minusSeconds(30), "FAILED");

        job.retry();

        assertThat(invocations(id)).isOne();
        assertThat(status(id)).isEqualTo("FAILED");
        assertThat(attempts(id)).isOne();
    }

    @Test
    void anOverdueFailureIsResubmittedAndCompletes() {
        UUID id = failedOnce();
        age(id, 1, clock.instant().minus(Duration.ofMinutes(2)), "FAILED");

        int resubmitted = job.retry();

        assertThat(resubmitted).isOne();
        await().atMost(ASYNC)
                .untilAsserted(() -> assertThat(archivedAttempts(id)).isEqualTo(2));
        assertThat(invocations(id)).isEqualTo(2);
        assertThat(pending(id)).isZero();
    }

    @Test
    void theWaitGrowsWithEachAttempt() {
        UUID id = failedOnce();
        // Two attempts so far: the wait is five minutes, and the last one was two minutes ago
        age(id, 2, clock.instant().minus(Duration.ofMinutes(2)), "FAILED");

        job.retry();
        assertThat(invocations(id)).isOne();

        age(id, 2, clock.instant().minus(Duration.ofMinutes(6)), "FAILED");
        job.retry();
        await().atMost(ASYNC).untilAsserted(() -> assertThat(invocations(id)).isEqualTo(2));
    }

    @Test
    void aPublicationWithARecentAttemptInFlightIsNeverTouched() {
        UUID id = failedOnce();
        // As another instance would have it in flight: its attempt began a minute ago, well within stale-after
        for (String status : List.of("PROCESSING", "RESUBMITTED", "PUBLISHED")) {
            age(id, 1, clock.instant().minus(Duration.ofMinutes(1)), status);

            job.retry();

            assertThat(invocations(id)).as(status).isOne();
            assertThat(status(id)).isEqualTo(status);
            assertThat(attempts(id)).isOne();
        }
    }

    /** The age of an attempt is counted from its start, not from the publication: a retry in flight is not abandoned. */
    @Test
    void anOldPublicationWithARecentAttemptIsNotAbandoned() {
        UUID id = failedOnce();
        age(id, 2, clock.instant().minusSeconds(30), "RESUBMITTED");
        publishedAt(id, clock.instant().minus(Duration.ofDays(3)));

        job.retry();

        assertThat(status(id)).isEqualTo("RESUBMITTED");
        assertThat(invocations(id)).isOne();
        assertThat(attempts(id)).isEqualTo(2);
    }

    @Test
    void anAbandonedPublicationIsMarkedFailedAndResubmittedInTheSameTurn() {
        for (String status : List.of("PUBLISHED", "PROCESSING", "RESUBMITTED")) {
            UUID id = failedOnce();
            // The attempt began ten minutes ago and nobody finished it: stale-after is five
            age(id, 1, clock.instant().minus(Duration.ofMinutes(10)), status);

            job.retry();

            await().atMost(ASYNC)
                    .untilAsserted(() -> assertThat(archivedAttempts(id)).isEqualTo(2));
            assertThat(invocations(id)).as(status).isEqualTo(2);
            assertThat(pending(id)).as(status).isZero();
        }
    }

    @Test
    void anAbandonedPublicationThatUsedItsAttemptsIsMarkedFailedAndStaysForTheOperator() {
        UUID id = failedOnce();
        age(id, PROPERTIES.maxAttempts(), clock.instant().minus(Duration.ofMinutes(10)), "PROCESSING");

        job.retry();

        assertThat(status(id)).isEqualTo("FAILED");
        assertThat(invocations(id)).isOne();
        assertThat(attempts(id)).isEqualTo(PROPERTIES.maxAttempts());
        assertThat(pending(id)).isOne();
    }

    @Test
    void anAbandonedPublicationWaitsForItsTurnAfterBeingMarkedFailed() {
        UUID id = failedOnce();
        // Stale, so it is marked failed; but after four attempts it earned a wait of two hours, and its last attempt
        // was ten minutes ago: it is not due yet
        age(id, 4, clock.instant().minus(Duration.ofMinutes(10)), "RESUBMITTED");

        job.retry();

        assertThat(status(id)).isEqualTo("FAILED");
        assertThat(invocations(id)).isOne();
        assertThat(attempts(id)).isEqualTo(4);
    }

    /** The detection runs inside the lock: another instance that holds it is the one that detects. */
    @Test
    void aRunWhileAnotherInstanceHoldsTheLockMarksNothing() throws Exception {
        UUID id = failedOnce();
        age(id, 1, clock.instant().minus(Duration.ofMinutes(10)), "PROCESSING");

        try (Connection other = dataSource.getConnection()) {
            lock(other, "pg_advisory_lock");

            assertThat(job.retry()).isZero();
            assertThat(status(id)).isEqualTo("PROCESSING");
            assertThat(invocations(id)).isOne();

            lock(other, "pg_advisory_unlock");
        }

        job.retry();
        await().atMost(ASYNC)
                .untilAsserted(() -> assertThat(archivedAttempts(id)).isEqualTo(2));
    }

    /** The key-value pairs are not in the console pattern: they are read from the event itself. */
    @Test
    void theDetectionWarnsWithTheCountAndTheListenersAndNeverTheEvent() {
        UUID first = failedOnce();
        UUID second = failedOnce();
        age(first, 5, clock.instant().minus(Duration.ofMinutes(10)), "PROCESSING");
        age(second, 5, clock.instant().minus(Duration.ofMinutes(10)), "PUBLISHED");
        String listener = listenerOf(first);
        Logger logger = (Logger) LoggerFactory.getLogger(EventPublicationRetryJob.class);
        ListAppender<ILoggingEvent> events = new ListAppender<>();
        events.start();
        logger.addAppender(events);
        try {
            job.retry();
        } finally {
            logger.detachAppender(events);
        }

        assertThat(events.list)
                .filteredOn(event -> event.getLevel() == Level.WARN)
                .singleElement()
                .satisfies(event -> {
                    assertThat(event.getKeyValuePairs())
                            .anySatisfy(pair -> {
                                assertThat(pair.key).isEqualTo("event.action");
                                assertThat(pair.value).isEqualTo("event_publications.stale");
                            })
                            .anySatisfy(pair -> {
                                assertThat(pair.key).isEqualTo("event_publications.stale");
                                // The shared database may hold others that are stale too
                                assertThat((Integer) pair.value).isGreaterThanOrEqualTo(2);
                            })
                            .anySatisfy(pair -> {
                                assertThat(pair.key).isEqualTo("event_publications.listeners");
                                assertThat(pair.value.toString()).contains(listener);
                            });
                    assertThat(event.getFormattedMessage()).doesNotContain(first.toString(), second.toString());
                });
    }

    @Test
    void aPublicationThatUsedItsAttemptsStaysForTheOperator() {
        UUID id = failedOnce();
        age(id, PROPERTIES.maxAttempts(), clock.instant().minus(Duration.ofDays(3)), "FAILED");

        job.retry();

        assertThat(invocations(id)).isOne();
        assertThat(status(id)).isEqualTo("FAILED");
        assertThat(attempts(id)).isEqualTo(PROPERTIES.maxAttempts());
        assertThat(pending(id)).isOne();
    }

    @Test
    void aFailureThatKeepsFailingIsResubmittedOnceMoreAndWaitsAgain() {
        UUID id = failedOnce();
        age(id, 1, clock.instant().minus(Duration.ofMinutes(2)), "FAILED");
        FAILS.put(id, true);

        job.retry();

        await().atMost(ASYNC).untilAsserted(() -> {
            assertThat(invocations(id)).isEqualTo(2);
            assertThat(status(id)).isEqualTo("FAILED");
        });
        assertThat(attempts(id)).isEqualTo(2);
        // Resubmitting counted the attempt and set the date of the retry: the next wait is five minutes, not due yet
        job.retry();
        assertThat(invocations(id)).isEqualTo(2);
    }

    /** Two instances at the same time: the publication goes out once, not twice. */
    @Test
    void twoRunsAtTheSameTimeResubmitOnce() throws Exception {
        UUID id = failedOnce();
        age(id, 1, clock.instant().minus(Duration.ofMinutes(2)), "FAILED");
        // It fails again, so that the claim of the first run does not leave it RESUBMITTED for the second one to skip
        FAILS.put(id, true);
        ExecutorService instances = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch go = new CountDownLatch(1);
            Future<Integer> first = instances.submit(() -> {
                go.await();
                return job.retry();
            });
            Future<Integer> second = instances.submit(() -> {
                go.await();
                return job.retry();
            });
            go.countDown();

            int resubmitted = first.get(30, TimeUnit.SECONDS) + second.get(30, TimeUnit.SECONDS);

            assertThat(resubmitted).isOne();
        } finally {
            instances.shutdownNow();
        }
        await().atMost(ASYNC).untilAsserted(() -> {
            assertThat(invocations(id)).isEqualTo(2);
            assertThat(status(id)).isEqualTo("FAILED");
        });
        // Nothing else comes after it settles
        await().during(Duration.ofSeconds(1)).atMost(ASYNC).untilAsserted(() -> {
            assertThat(invocations(id)).isEqualTo(2);
            assertThat(attempts(id)).isEqualTo(2);
        });
    }

    /** The other instance has the lock: this one skips its turn and leaves the publication for the next one. */
    @Test
    void aRunWhileAnotherInstanceHoldsTheLockResubmitsNothing() throws Exception {
        UUID id = failedOnce();
        age(id, 1, clock.instant().minus(Duration.ofMinutes(2)), "FAILED");

        try (Connection other = dataSource.getConnection()) {
            lock(other, "pg_advisory_lock");

            assertThat(job.retry()).isZero();
            assertThat(invocations(id)).isOne();
            assertThat(attempts(id)).isOne();

            lock(other, "pg_advisory_unlock");
        }

        assertThat(job.retry()).isOne();
        await().atMost(ASYNC)
                .untilAsserted(() -> assertThat(archivedAttempts(id)).isEqualTo(2));
    }

    /** Publishes an event whose listener fails: the row stays {@code FAILED} as the registry leaves it. */
    private UUID failedOnce() {
        UUID id = UUID.randomUUID();
        FAILS.put(id, true);
        transactions.executeWithoutResult(tx -> events.publishEvent(new RetryEvent(id)));
        await().atMost(ASYNC).untilAsserted(() -> assertThat(status(id)).isEqualTo("FAILED"));
        // From here on the listener works, unless a test sets it to fail
        FAILS.remove(id);
        return id;
    }

    private void age(UUID id, int attempts, Instant lastAttempt, String status) {
        int rows = jdbc.sql("""
                        UPDATE event_publication
                        SET completion_attempts = :attempts, last_resubmission_date = :last, status = :status
                        WHERE serialized_event LIKE :id""")
                .param("attempts", attempts)
                .param("last", lastAttempt.atOffset(ZoneOffset.UTC))
                .param("status", status)
                .param("id", "%" + id + "%")
                .update();
        assertThat(rows).isOne();
    }

    private void publishedAt(UUID id, Instant publishedAt) {
        int rows = jdbc.sql("UPDATE event_publication SET publication_date = :date WHERE serialized_event LIKE :id")
                .param("date", publishedAt.atOffset(ZoneOffset.UTC))
                .param("id", "%" + id + "%")
                .update();
        assertThat(rows).isOne();
    }

    private String listenerOf(UUID id) {
        return jdbc.sql("SELECT listener_id FROM event_publication WHERE serialized_event LIKE :id")
                .param("id", "%" + id + "%")
                .query(String.class)
                .single();
    }

    private @Nullable String status(UUID id) {
        return jdbc.sql("SELECT status FROM event_publication WHERE serialized_event LIKE :id")
                .param("id", "%" + id + "%")
                .query(String.class)
                .optional()
                .orElse(null);
    }

    private int attempts(UUID id) {
        return jdbc.sql("SELECT completion_attempts FROM event_publication WHERE serialized_event LIKE :id")
                .param("id", "%" + id + "%")
                .query(Integer.class)
                .single();
    }

    private long pending(UUID id) {
        return jdbc.sql("SELECT count(*) FROM event_publication WHERE serialized_event LIKE :id")
                .param("id", "%" + id + "%")
                .query(Long.class)
                .single();
    }

    /** The attempts of the completed publication, or -1 while it is not in the archive. */
    private int archivedAttempts(UUID id) {
        return jdbc.sql("SELECT completion_attempts FROM event_publication_archive WHERE serialized_event LIKE :id")
                .param("id", "%" + id + "%")
                .query(Integer.class)
                .optional()
                .orElse(-1);
    }

    private static int invocations(UUID id) {
        AtomicInteger count = INVOCATIONS.get(id);
        return count == null ? 0 : count.get();
    }

    private static void lock(Connection connection, String function) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("SELECT " + function + "(?, 0)")) {
            statement.setInt(1, LockSpace.EVENT_PUBLICATION_RETRY.number());
            statement.execute();
        }
    }

    public record RetryEvent(UUID id) {}

    /**
     * Asynchronous, after the commit and with the registry, like every listener between modules. Imported as a plain
     * class: a nested configuration class would become the default configuration of the nested tests.
     */
    static class RetryListener {

        @ApplicationModuleListener
        void on(RetryEvent event) {
            INVOCATIONS.computeIfAbsent(event.id(), id -> new AtomicInteger()).incrementAndGet();
            if (FAILS.containsKey(event.id())) {
                throw new IllegalStateException("The listener fails, as an SMTP server that is down would");
            }
        }
    }
}
