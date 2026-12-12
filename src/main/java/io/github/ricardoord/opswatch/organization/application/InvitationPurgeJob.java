package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.organization.domain.InvitationRepository;
import java.time.Clock;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Deletes the invitations that expired, were accepted or were revoked more than {@code retention} ago
 * (docs/database/data-retention.md). In batches, each in its own short transaction, so it never holds locks for long.
 *
 * <p>No lock between instances: deleting is idempotent, so two instances running it at once only share the work.
 */
@Component
public class InvitationPurgeJob {

    static final int BATCH_SIZE = 1_000;

    private static final Logger log = LoggerFactory.getLogger(InvitationPurgeJob.class);

    private final InvitationRepository invitations;
    private final InvitationProperties properties;
    private final Clock clock;

    public InvitationPurgeJob(InvitationRepository invitations, InvitationProperties properties, Clock clock) {
        this.invitations = invitations;
        this.properties = properties;
        this.clock = clock;
    }

    @Scheduled(cron = "${opswatch.retention.cron:0 30 3 * * *}", zone = "UTC")
    void scheduled() {
        purge();
    }

    /** @return how many invitations it deleted */
    public int purge() {
        Instant cutoff = clock.instant().minus(properties.retention());
        int total = 0;
        int deleted;
        do {
            deleted = invitations.deleteSettledBefore(cutoff, BATCH_SIZE);
            total += deleted;
        } while (deleted == BATCH_SIZE);
        log.info("Purged {} invitations settled before {}", total, cutoff);
        return total;
    }
}
