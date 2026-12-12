package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.notification.domain.RecipientConfirmationRepository;
import java.time.Clock;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Deletes the confirmations that no channel references, once their last request (or their creation, if they were never
 * asked for) is more than {@code request-interval} old (docs/database/data-retention.md). Deleting one the moment its
 * address leaves the last channel would let removing the address and adding it again skip the limit of one request per
 * address every 24 hours. In batches, each in its own short transaction, so it never holds locks for long.
 *
 * <p>No lock between instances: deleting is idempotent, and each batch takes its rows with {@code SKIP LOCKED}, so two
 * instances running it at once only share the work.
 */
@Component
@EnableConfigurationProperties(RecipientProperties.class)
public class RecipientConfirmationPurgeJob {

    static final int BATCH_SIZE = 1_000;

    private static final Logger log = LoggerFactory.getLogger(RecipientConfirmationPurgeJob.class);

    private final RecipientConfirmationRepository confirmations;
    private final RecipientProperties properties;
    private final Clock clock;

    public RecipientConfirmationPurgeJob(
            RecipientConfirmationRepository confirmations, RecipientProperties properties, Clock clock) {
        this.confirmations = confirmations;
        this.properties = properties;
        this.clock = clock;
    }

    @Scheduled(cron = "${opswatch.retention.cron:0 30 3 * * *}", zone = "UTC")
    void scheduled() {
        purge();
    }

    /** @return how many confirmations it deleted */
    public int purge() {
        Instant cutoff = clock.instant().minus(properties.requestInterval());
        int total = 0;
        int deleted;
        do {
            deleted = confirmations.deleteOrphansBefore(cutoff, BATCH_SIZE);
            total += deleted;
        } while (deleted == BATCH_SIZE);
        log.info("Purged {} recipient confirmations that no channel uses, last asked before {}", total, cutoff);
        return total;
    }
}
