package io.github.ricardoord.opswatch.identity.application;

import java.time.Clock;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Deletes the account tokens that were used or expired more than the grace period ago
 * (docs/database/data-retention.md). A token invalidated by a newer one counts as expired. In batches, each in its own
 * short transaction, so it never holds locks for long.
 *
 * <p>No lock between instances: deleting is idempotent, so two instances running it at once only share the work.
 */
@Component
@EnableConfigurationProperties(RefreshTokenRetentionProperties.class)
public class AccountTokenPurgeJob {

    private static final Logger log = LoggerFactory.getLogger(AccountTokenPurgeJob.class);

    private final AccountTokens accountTokens;
    private final RefreshTokenRetentionProperties properties;
    private final Clock clock;

    public AccountTokenPurgeJob(AccountTokens accountTokens, RefreshTokenRetentionProperties properties, Clock clock) {
        this.accountTokens = accountTokens;
        this.properties = properties;
        this.clock = clock;
    }

    @Scheduled(cron = "${opswatch.retention.cron:0 30 3 * * *}", zone = "UTC")
    void scheduled() {
        purge();
    }

    /** @return how many tokens it deleted */
    public int purge() {
        Instant cutoff = clock.instant().minus(properties.accountTokensGrace());
        int total = 0;
        int deleted;
        do {
            deleted = accountTokens.deleteSpentBefore(cutoff, properties.batchSize());
            total += deleted;
        } while (deleted == properties.batchSize());
        log.info("Purged {} account tokens used or expired before {}", total, cutoff);
        return total;
    }
}
