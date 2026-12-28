package io.github.ricardoord.opswatch.monitoring.application;

import io.github.ricardoord.opswatch.monitoring.MonitorPaused;
import io.github.ricardoord.opswatch.monitoring.domain.MonitorRepository;
import io.github.ricardoord.opswatch.organization.AccountSuspensions;
import io.github.ricardoord.opswatch.organization.Suspensions;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Pauses the monitors that nobody active answers for (docs/architecture/monitoring-engine.md): those created by a
 * disabled account, wherever they are, and every one of an organization left without an active {@code OWNER}
 * ({@link Suspensions}). Nothing in the application writes {@code DISABLED}: the operator does it by SQL, and an
 * {@code UPDATE} publishes no event, so this job compares what exists with what should exist, every
 * {@code opswatch.monitoring.suspension.interval} (30 s). That also undoes what a disabled account does with an access
 * token that has not expired yet: if it resumes a monitor, the next run pauses it again.
 *
 * <p>It pauses and does not skip: a monitor the engine ignored would go on saying {@code UP} without checking anything.
 * {@code PAUSED} is the truth, and it resolves the open incident as any pause does. Nothing is resumed when the account
 * is enabled again: its owner resumes them.
 *
 * <p>Without disabled accounts, the normal case, a run is one query. Each pause is a transaction of its own
 * ({@link MonitorService#pauseSuspended}): one that fails is logged and the others go on, and it is retried in the
 * next run. No lock between instances: the pause locks the state row and does nothing to one already paused, so two
 * instances at once pause each monitor once.
 *
 * <p><b>{@code fixedRate} and the guard.</b> With virtual threads, Spring runs every {@code fixedDelay} task on one
 * thread, the one of the engine's dispatcher ({@code CheckDispatcher}, every second): pausing hundreds of monitors
 * there would stop the checks of everyone. {@code fixedRate} tasks go to their own thread. But a run that outlasts the
 * interval would overlap with the next one, so a run that finds another in progress in this instance leaves at once:
 * the one in progress already has the same monitors in hand.
 */
@Component
@ConditionalOnBooleanProperty(name = "opswatch.monitoring.suspension.enabled", matchIfMissing = true)
public class SuspendedMonitorsJob {

    private static final Logger log = LoggerFactory.getLogger(SuspendedMonitorsJob.class);

    private final AccountSuspensions suspensions;
    private final MonitorRepository monitors;
    private final MonitorService service;
    private final AtomicBoolean running = new AtomicBoolean();

    public SuspendedMonitorsJob(AccountSuspensions suspensions, MonitorRepository monitors, MonitorService service) {
        this.suspensions = suspensions;
        this.monitors = monitors;
        this.service = service;
    }

    @Scheduled(fixedRateString = "${opswatch.monitoring.suspension.interval:30s}")
    void scheduled() {
        pauseSuspended();
    }

    /**
     * One run.
     *
     * @return how many monitors it paused; 0 if another run of this instance is in progress, or nothing was suspended
     */
    public int pauseSuspended() {
        if (!running.compareAndSet(false, true)) {
            log.debug("Another run of the suspended monitors job is in progress");
            return 0;
        }
        try {
            Suspensions current = suspensions.current();
            if (current.isEmpty()) {
                return 0;
            }
            List<UUID> ids = monitors.findScheduledIdsSuspendedBy(
                    current.accounts().toArray(UUID[]::new),
                    current.organizations().toArray(UUID[]::new));
            int paused = 0;
            for (UUID monitorId : ids) {
                if (pause(monitorId)) {
                    paused++;
                }
            }
            return paused;
        } finally {
            running.set(false);
        }
    }

    private boolean pause(UUID monitorId) {
        Optional<MonitorPaused> pausedNow;
        try {
            pausedNow = service.pauseSuspended(monitorId);
        } catch (RuntimeException ex) {
            // The id and the exception, never the monitor: its name and URL are the tenant's. The next run tries again
            log.warn("Could not pause suspended monitor {}", monitorId, ex);
            return false;
        }
        // Only now, with the transaction committed: a pause that rolled back left nothing to announce
        pausedNow.ifPresent(SuspendedMonitorsJob::logSuspended);
        return pausedNow.isPresent();
    }

    /** A security event (docs/devops/observability.md#eventos-de-seguridad): ids only, never the URL or the name. */
    private static void logSuspended(MonitorPaused event) {
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "monitor.suspended")
                .addKeyValue("monitor.id", event.monitorId())
                .addKeyValue("organization.id", event.organizationId())
                .log("Monitor {} suspended", event.monitorId());
    }
}
