package io.github.ricardoord.opswatch.shared.events;

import io.github.ricardoord.opswatch.shared.lock.LockSpace;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.modulith.events.EventPublication;
import org.springframework.modulith.events.EventPublication.Status;
import org.springframework.modulith.events.FailedEventPublications;
import org.springframework.modulith.events.ResubmissionOptions;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Resubmits the failed event publications with growing waits (docs/architecture/events.md): a listener that fails
 * leaves its publication {@code FAILED}, and without this job it would only run again when an instance starts. Every
 * instance runs it, and all of them look at the same table.
 *
 * <p>A publication is resubmitted when it is {@code FAILED}, has had fewer than {@code max-attempts} attempts and its
 * last attempt is older than the wait it has earned ({@link EventPublicationRetryProperties#waitAfter}). One that is
 * {@code PUBLISHED}, {@code PROCESSING} or {@code RESUBMITTED} is not resubmitted while its attempt is recent: another
 * instance, or another thread of this one, has it in flight. One that has used its attempts stays in
 * {@code event_publication} for the operator, with the warning of {@link IncompleteEventPublicationsMonitor}.
 *
 * <p><b>Abandoned publications.</b> An instance that stops, or a listener that hangs, leaves its publication in one of
 * those three states for good. Every run starts by marking {@code FAILED} the ones whose attempt in progress began more
 * than {@code stale-after} ago, and after that they go through the same filter as any other failed publication: they
 * wait for their turn, count their attempts and stop at {@code max-attempts}. The age is measured from
 * {@code last_resubmission_date}, which Spring Modulith sets to the publication date when it stores the publication
 * and to the claim of each resubmission, so a retry in flight is never taken for abandoned however old its publication
 * is. The delivery is at-least-once: a listener that outlasts {@code stale-after} may finish after its publication was
 * resubmitted.
 *
 * <p>The detection of Spring Modulith ({@code spring.modulith.events.staleness.*}) is not used: it runs on every
 * instance every minute, with no coordination between them or with this job, it reads every row of each state with no
 * limit and marks them one by one, and it logs at {@code INFO} on every check even when it finds nothing. Up to 2.1.1 it
 * also measured from {@code publication_date} and marked {@code FAILED} the retries in flight of an old publication;
 * since 2.2 it measures from the last resubmission, as this job does. And there is no resubmission on start
 * ({@code republish-outstanding-events-on-restart} is {@code false}): a restart used to resend every pending
 * publication at once, with no wait and no limit of attempts, and invalidated the account tokens of the emails that
 * were in flight. Nothing resubmits a publication but this job.
 *
 * <p><b>Several instances.</b> What Spring Modulith 2.2.0 does with the claim, in the repository of schema v2:
 *
 * <ul>
 *   <li>{@code DefaultEventPublicationRegistry.processFailedPublications} reads the {@code FAILED} publications
 *       (oldest first, at most {@code batch-size}), applies the filter in memory and then claims each one with
 *       {@code JdbcEventPublicationRepositoryV2.markResubmitted}: {@code UPDATE ... SET status = 'RESUBMITTED',
 *       completion_attempts = completion_attempts + 1, last_resubmission_date = ? WHERE id = ? AND completion_date IS
 *       NULL AND (status IS NULL OR status != 'RESUBMITTED')}, which resubmits only if one row changed;
 *   <li>that claim is atomic while the publication is {@code RESUBMITTED}: two instances cannot both claim it from that
 *       state. But the {@code WHERE} does not say {@code status = 'FAILED'}, and the read and the claim are not one
 *       step. The listener moves a claimed publication on to {@code PROCESSING} within milliseconds, and back to
 *       {@code FAILED} if it fails: an instance that read the list before another one claimed a publication claims it
 *       again from either state, and resends it with no wait, on a filter it applied to stale data.
 * </ul>
 *
 * <p>So the claim alone is not enough, and every run takes the advisory lock of
 * {@link LockSpace#EVENT_PUBLICATION_RETRY} for the whole of its detection, read, filter and claims. The instance that
 * finds it taken skips its turn: the other one is doing the same work, and the next turn sees the claims already made.
 *
 * <p>The lock belongs to a transaction of its own, on a connection taken straight from the pool and never bound to
 * Spring's transaction management: Spring Modulith's claims run on other connections and commit on their own, and that
 * transaction holds nothing but the lock. Ending it releases the lock whatever happens. A session lock would need an
 * explicit unlock, and if that failed the connection would go back to the pool still holding it: every later turn on
 * that connection would win and every other instance would skip, with nobody noticing.
 */
@Component
@ConditionalOnBooleanProperty(name = "opswatch.events.retry.enabled", matchIfMissing = true)
@EnableConfigurationProperties(EventPublicationRetryProperties.class)
public class EventPublicationRetryJob {

    private static final Logger log = LoggerFactory.getLogger(EventPublicationRetryJob.class);

    /** The only key of the space: there is one retry for the whole database. */
    private static final int LOCK_KEY = 0;

    private final FailedEventPublications failed;
    private final DataSource dataSource;
    private final JdbcClient jdbc;
    private final EventPublicationRetryProperties properties;
    private final Clock clock;

    public EventPublicationRetryJob(
            FailedEventPublications failed,
            DataSource dataSource,
            EventPublicationRetryProperties properties,
            Clock clock) {
        this.failed = failed;
        this.dataSource = dataSource;
        this.jdbc = JdbcClient.create(dataSource);
        this.properties = properties;
        this.clock = clock;
    }

    @Scheduled(fixedDelayString = "${opswatch.events.retry.interval:1m}")
    void scheduled() {
        retry();
    }

    /**
     * Resubmits what is due, unless another instance is doing it right now.
     *
     * @return how many publications were due and went to Spring Modulith to be claimed, 0 if another instance holds
     *     the lock
     */
    public int retry() {
        try (Connection connection = dataSource.getConnection()) {
            connection.setAutoCommit(false);
            try {
                if (!tryLock(connection)) {
                    log.debug("Another instance is resubmitting the failed event publications");
                    return 0;
                }
                return resubmitDue();
            } finally {
                // Ends the transaction, and with it the lock: there is no unlock that could fail and leave it taken
                connection.rollback();
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("The retry of the failed event publications could not take its lock", ex);
        }
    }

    private int resubmitDue() {
        Instant now = clock.instant();
        markStale(now);
        AtomicInteger due = new AtomicInteger();
        ResubmissionOptions options = ResubmissionOptions.defaults()
                .withBatchSize(properties.batchSize())
                .withFilter(publication -> {
                    boolean isDue = isDue(publication, now);
                    if (isDue) {
                        due.incrementAndGet();
                    }
                    return isDue;
                });
        failed.resubmit(options);
        if (due.get() > 0) {
            log.atInfo()
                    .addKeyValue("event.action", "event_publications.resubmitted")
                    .addKeyValue("event_publications.resubmitted", due.get())
                    .log("Resubmitted {} failed event publications", due.get());
        }
        return due.get();
    }

    /**
     * Marks {@code FAILED} the publications whose attempt in progress started more than {@code stale-after} ago and is
     * still {@code PUBLISHED}, {@code PROCESSING} or {@code RESUBMITTED}: the instance that had it stopped, or its
     * listener hung. They go through {@link #isDue} afterwards like any other failed publication.
     *
     * <p>One statement, in its own connection and in autocommit, like the claims of Spring Modulith: the transaction
     * that holds the lock is rolled back at the end and must not hold this write. The threshold is computed with the
     * clock of the application and travels as a parameter, never with {@code now()} of the database. It logs the
     * listeners, never the event.
     */
    private void markStale(Instant now) {
        OffsetDateTime threshold = now.minus(properties.staleAfter()).atOffset(ZoneOffset.UTC);
        // The coalesce is only for rows that never recorded an attempt date; Spring Modulith always sets it
        List<String> listeners =
                jdbc.sql("""
                        UPDATE event_publication
                        SET status = 'FAILED'
                        WHERE status IN ('PUBLISHED', 'PROCESSING', 'RESUBMITTED')
                          AND COALESCE(last_resubmission_date, publication_date) < :threshold
                        RETURNING listener_id""").param("threshold", threshold).query(String.class).list();
        if (!listeners.isEmpty()) {
            List<String> distinct = listeners.stream().distinct().sorted().toList();
            log.atWarn()
                    .addKeyValue("event.action", "event_publications.stale")
                    .addKeyValue("event_publications.stale", listeners.size())
                    .addKeyValue("event_publications.listeners", distinct)
                    .log(
                            "{} event publications were abandoned in flight and are marked failed, listeners {}",
                            listeners.size(),
                            distinct);
        }
    }

    boolean isDue(EventPublication publication, Instant now) {
        int attempts = publication.getCompletionAttempts();
        if (publication.getStatus() != Status.FAILED || attempts >= properties.maxAttempts()) {
            return false;
        }
        // Spring Modulith sets it to the publication date when it stores the publication, and to the claim of each
        // retry
        Instant lastAttempt = publication.getLastResubmissionDate() != null
                ? publication.getLastResubmissionDate()
                : publication.getPublicationDate();
        return !lastAttempt.plus(properties.waitAfter(attempts)).isAfter(now);
    }

    private static boolean tryLock(Connection connection) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("SELECT pg_try_advisory_xact_lock(?, ?)")) {
            statement.setInt(1, LockSpace.EVENT_PUBLICATION_RETRY.number());
            statement.setInt(2, LOCK_KEY);
            try (ResultSet result = statement.executeQuery()) {
                return result.next() && result.getBoolean(1);
            }
        }
    }
}
