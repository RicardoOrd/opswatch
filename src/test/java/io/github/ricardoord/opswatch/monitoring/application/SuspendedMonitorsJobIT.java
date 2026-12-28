package io.github.ricardoord.opswatch.monitoring.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.awaitility.Awaitility.await;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.monitoring.MonitorPaused;
import io.github.ricardoord.opswatch.monitoring.application.SuspendedMonitorsFixtures.Org;
import io.github.ricardoord.opswatch.monitoring.domain.MonitorRepository;
import io.github.ricardoord.opswatch.organization.AccountSuspensions;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The job against PostgreSQL (OW-061, T-26). It is built by hand, as the shared context has it switched off: the
 * database is shared, and a job running in the background would pause, in the middle of another test, the monitors of
 * the accounts that test disables. The database also keeps what other tests left, so every case looks at the monitors it
 * made, never at totals.
 */
@IntegrationTest
class SuspendedMonitorsJobIT {

    @Autowired
    private AccountSuspensions suspensions;

    @Autowired
    private MonitorRepository monitors;

    @Autowired
    private MonitorService service;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TransactionTemplate transactions;

    private SuspendedMonitorsFixtures data;
    private SuspendedMonitorsJob job;

    @BeforeEach
    void build() {
        data = new SuspendedMonitorsFixtures(jdbc);
        job = new SuspendedMonitorsJob(suspensions, monitors, service);
    }

    @Test
    void pausesWhatADisabledAccountCreatedWhereverItIsAndLeavesTheRest() {
        UUID disabled = data.account("DISABLED");
        UUID activeOwner = data.account("ACTIVE");
        Org first = data.organization();
        data.member(first, activeOwner, "OWNER");
        data.member(first, disabled, "ADMIN");
        Org second = data.organization();
        data.member(second, activeOwner, "OWNER");
        data.member(second, disabled, "MEMBER");
        UUID byDisabledHere = data.monitor(first, disabled);
        UUID byDisabledThere = data.monitor(second, disabled);
        UUID byOwnerHere = data.monitor(first, activeOwner);
        UUID byOwnerThere = data.monitor(second, activeOwner);
        UUID noCreator = data.monitor(second, null);

        assertThat(job.pauseSuspended()).isGreaterThanOrEqualTo(2);

        for (UUID paused : List.of(byDisabledHere, byDisabledThere)) {
            assertThat(state(paused)).containsEntry("status", "PAUSED").containsEntry("next_check_at", null);
        }
        for (UUID untouched : List.of(byOwnerHere, byOwnerThere, noCreator)) {
            assertThat(state(untouched)).containsEntry("status", "PENDING").doesNotContainEntry("next_check_at", null);
        }
    }

    @Test
    void pausesEveryMonitorOfAnOrganizationWithoutAnActiveOwnerButNotOfOneThatKeepsAnOwner() {
        UUID disabledOwner = data.account("DISABLED");
        UUID admin = data.account("ACTIVE");
        Org orphan = data.organization();
        data.member(orphan, disabledOwner, "OWNER");
        data.member(orphan, admin, "ADMIN");
        UUID byTheAdmin = data.monitor(orphan, admin);
        UUID byTheOwner = data.monitor(orphan, disabledOwner);
        UUID noCreator = data.monitor(orphan, null);
        UUID keptOwner = data.account("ACTIVE");
        Org kept = data.organization();
        data.member(kept, disabledOwner, "OWNER");
        data.member(kept, keptOwner, "OWNER");
        UUID byTheKeptOwner = data.monitor(kept, keptOwner);
        UUID byTheOtherOwner = data.monitor(kept, disabledOwner);

        job.pauseSuspended();

        for (UUID paused : List.of(byTheAdmin, byTheOwner, noCreator, byTheOtherOwner)) {
            assertThat(state(paused)).containsEntry("status", "PAUSED");
        }
        assertThat(state(byTheKeptOwner)).containsEntry("status", "PENDING");
    }

    @Test
    void anOpenIncidentIsResolvedAsPausedAndTheAuditLogHasNoActorAndTheCause() {
        UUID disabled = data.account("DISABLED");
        Org org = data.organization();
        data.member(org, data.account("ACTIVE"), "OWNER");
        UUID monitor = data.monitor(org, disabled);
        UUID incident = data.openIncident(org, monitor);

        job.pauseSuspended();

        assertThat(jdbc.queryForMap("SELECT status, resolution, resolved_by FROM incidents WHERE id = ?", incident))
                .containsEntry("status", "RESOLVED")
                .containsEntry("resolution", "MONITOR_PAUSED")
                .containsEntry("resolved_by", null);
        assertThat(jdbc.queryForObject(
                        "SELECT actor_user_id FROM incident_timeline WHERE incident_id = ? AND type = 'RESOLVED'",
                        UUID.class,
                        incident))
                .isNull();
        assertThat(jdbc.queryForMap("""
                        SELECT actor_user_id, details->>'cause' AS cause, details->>'projectId' AS project
                        FROM audit_log_entries WHERE target_id = ? AND action = 'monitor.paused'""", monitor))
                .containsEntry("actor_user_id", null)
                .containsEntry("cause", "account-disabled")
                .containsEntry("project", org.project().toString());
    }

    @Test
    void aSecondRunWritesAndPublishesNothing() {
        UUID disabled = data.account("DISABLED");
        Org org = data.organization();
        data.member(org, data.account("ACTIVE"), "OWNER");
        UUID monitor = data.monitor(org, disabled);
        job.pauseSuspended();
        Map<String, Object> afterFirst = state(monitor);
        long entries = auditEntriesOf(monitor);

        job.pauseSuspended();

        assertThat(state(monitor)).isEqualTo(afterFirst);
        assertThat(auditEntriesOf(monitor)).isEqualTo(entries).isOne();
    }

    /**
     * Two instances with the same monitor in their lists at once: nothing coordinates them but the row of the state. Both
     * wait for a transaction of the test that holds it, so both have already decided to pause when it lets go.
     */
    @Test
    void twoInstancesAtOncePauseItOnce() throws Exception {
        UUID disabled = data.account("DISABLED");
        Org org = data.organization();
        data.member(org, data.account("ACTIVE"), "OWNER");
        UUID monitor = data.monitor(org, disabled);
        UUID incident = data.openIncident(org, monitor);
        try (ExecutorService instances = Executors.newFixedThreadPool(2)) {
            List<Future<Optional<MonitorPaused>>> pauses = new ArrayList<>();
            transactions.executeWithoutResult(status -> {
                int holder = Objects.requireNonNull(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
                jdbc.queryForList("SELECT 1 FROM monitor_state WHERE monitor_id = ? FOR UPDATE", monitor);
                pauses.add(instances.submit(() -> service.pauseSuspended(monitor)));
                pauses.add(instances.submit(() -> service.pauseSuspended(monitor)));
                await().atMost(Duration.ofSeconds(10))
                        .untilAsserted(() -> assertThat(waitingBehind(holder)).isEqualTo(2));
            });

            assertThat(List.of(
                            pauses.get(0).get(10, TimeUnit.SECONDS).isPresent(),
                            pauses.get(1).get(10, TimeUnit.SECONDS).isPresent()))
                    .containsExactlyInAnyOrder(true, false);
        }

        assertThat(state(monitor)).containsEntry("status", "PAUSED").containsEntry("next_check_at", null);
        assertThat(auditEntriesOf(monitor)).isOne();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM incident_timeline WHERE incident_id = ? AND type = 'RESOLVED'",
                        Long.class,
                        incident))
                .isOne();
    }

    @Test
    void aMonitorResumedByForceIsPausedAgainByTheNextRun() {
        UUID disabled = data.account("DISABLED");
        Org org = data.organization();
        data.member(org, data.account("ACTIVE"), "OWNER");
        UUID monitor = data.monitor(org, disabled);
        job.pauseSuspended();

        // As if the disabled account had resumed it with an access token that was still alive
        data.forceResume(monitor);
        assertThat(state(monitor)).containsEntry("status", "PENDING");
        job.pauseSuspended();

        assertThat(state(monitor)).containsEntry("status", "PAUSED").containsEntry("next_check_at", null);
        assertThat(auditEntriesOf(monitor)).isEqualTo(2);
    }

    @Test
    void reactivatingTheAccountResumesNothingAndThenItsOwnerCan() {
        UUID creator = data.account("DISABLED");
        UUID owner = data.account("ACTIVE");
        Org org = data.organization();
        data.member(org, owner, "OWNER");
        data.member(org, creator, "ADMIN");
        UUID monitor = data.monitor(org, creator);
        job.pauseSuspended();
        assertThat(state(monitor)).containsEntry("status", "PAUSED");

        data.reactivate(creator);
        job.pauseSuspended();

        assertThat(state(monitor)).containsEntry("status", "PAUSED").containsEntry("next_check_at", null);
        service.resume(creator, monitor);
        assertThat(state(monitor)).containsEntry("status", "PENDING");
    }

    @Test
    void whatIsPausedDeletedOrMissingGetsNoWriteAndNoEvent() {
        UUID disabled = data.account("DISABLED");
        Org org = data.organization();
        data.member(org, data.account("ACTIVE"), "OWNER");
        UUID alreadyPaused = data.pausedMonitor(org, disabled);
        UUID deleted = data.monitor(org, disabled);
        jdbc.update("UPDATE monitors SET deleted_at = now() WHERE id = ?", deleted);
        jdbc.update("UPDATE monitor_state SET status = 'PAUSED', next_check_at = NULL WHERE monitor_id = ?", deleted);
        UUID live = data.monitor(org, disabled);

        assertThat(service.pauseSuspended(alreadyPaused)).isEmpty();
        assertThat(service.pauseSuspended(UUID.randomUUID())).isEmpty();
        // Deleted but not stopped, which the application never leaves: still nothing to pause
        jdbc.update("UPDATE monitor_state SET status = 'PENDING', next_check_at = now() WHERE monitor_id = ?", deleted);
        assertThat(service.pauseSuspended(deleted)).isEmpty();
        assertThat(job.pauseSuspended()).isGreaterThanOrEqualTo(1);

        assertThat(auditEntriesOf(alreadyPaused)).isZero();
        assertThat(auditEntriesOf(deleted)).isZero();
        assertThat(auditEntriesOf(live)).isOne();
        assertThat(state(deleted)).containsEntry("status", "PENDING");
    }

    @Test
    void theEventOfAPauseBySystemHasNoUserAndTheCause() {
        UUID disabled = data.account("DISABLED");
        Org org = data.organization();
        data.member(org, data.account("ACTIVE"), "OWNER");
        UUID monitor = data.monitor(org, disabled);

        Optional<MonitorPaused> paused = service.pauseSuspended(monitor);

        assertThat(paused).hasValueSatisfying(event -> {
            assertThat(event.monitorId()).isEqualTo(monitor);
            assertThat(event.organizationId()).isEqualTo(org.id());
            assertThat(event.projectId()).isEqualTo(org.project());
            assertThat(event.pausedBy()).isNull();
            assertThat(event.cause()).isEqualTo(MonitorPaused.Cause.ACCOUNT_DISABLED);
        });
    }

    /** Ids only, in a log with the key-value pairs of the event: neither the name nor the URL of the monitor. */
    @Test
    void eachPausedMonitorLeavesASecurityEventWithItsIdsAndNothingElse() {
        UUID disabled = data.account("DISABLED");
        Org org = data.organization();
        data.member(org, data.account("ACTIVE"), "OWNER");
        UUID monitor = data.monitor(org, disabled);
        Logger logger = (Logger) LoggerFactory.getLogger(SuspendedMonitorsJob.class);
        ListAppender<ILoggingEvent> events = new ListAppender<>();
        events.start();
        logger.addAppender(events);
        try {
            job.pauseSuspended();
        } finally {
            logger.detachAppender(events);
        }

        List<ILoggingEvent> mine = events.list.stream()
                .filter(event -> event.getFormattedMessage().contains(monitor.toString()))
                .toList();
        assertThat(mine).singleElement().satisfies(event -> {
            assertThat(event.getKeyValuePairs())
                    .extracting(pair -> pair.key, pair -> String.valueOf(pair.value))
                    .containsExactlyInAnyOrder(
                            tuple("event.category", "security"),
                            tuple("event.action", "monitor.suspended"),
                            tuple("monitor.id", monitor.toString()),
                            tuple("organization.id", org.id().toString()));
            assertThat(event.getFormattedMessage()).isEqualTo("Monitor " + monitor + " suspended");
        });
    }

    private Map<String, Object> state(UUID monitor) {
        return jdbc.queryForMap(
                "SELECT status, next_check_at, updated_at FROM monitor_state WHERE monitor_id = ?", monitor);
    }

    /** The sessions that wait for this one, directly or behind another that does (they queue on the same row). */
    private long waitingBehind(int holder) {
        Long count = jdbc.queryForObject("""
                WITH RECURSIVE waiting AS (
                    SELECT pid FROM pg_stat_activity WHERE ? = ANY (pg_blocking_pids(pid))
                    UNION
                    SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid = ANY (pg_blocking_pids(a.pid)))
                SELECT count(*) FROM waiting""", Long.class, holder);
        return count == null ? 0 : count;
    }

    private long auditEntriesOf(UUID monitor) {
        Long count = jdbc.queryForObject(
                "SELECT count(*) FROM audit_log_entries WHERE target_id = ? AND action = 'monitor.paused'",
                Long.class,
                monitor);
        return count == null ? 0 : count;
    }
}
