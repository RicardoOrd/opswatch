package io.github.ricardoord.opswatch.shared.events;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The retry of the failed event publications (docs/devops/environments.md#eventos), read by
 * {@link EventPublicationRetryJob}. {@code opswatch.events.retry.enabled} turns the job off (the {@code test} profile
 * does, as it does the engine and the worker) and {@code opswatch.events.retry.interval} is how often it runs.
 *
 * @param backoff how long a failed publication waits for its next attempt: the first value after the attempt that
 *     published it, the second after the first retry and so on. The last one holds for every attempt after it
 * @param maxAttempts the attempts a publication gets in all, the original one included (Spring Modulith's
 *     {@code completion_attempts}): with the default of 5, four retries. One that reaches it stays for the operator
 * @param batchSize how many of the oldest failed publications each run looks at. Spring Modulith reads them before
 *     the filter of the job, so the ones that stay for the operator count too: a limit lower than their number would
 *     leave the newer ones without retry
 * @param staleAfter how long the attempt in progress of a {@code PUBLISHED}, {@code PROCESSING} or
 *     {@code RESUBMITTED} publication may last, counted from {@code last_resubmission_date}, before the job takes the
 *     publication for abandoned, marks it {@code FAILED} and retries it. It has to outlast the slowest listener
 */
@ConfigurationProperties("opswatch.events.retry")
public record EventPublicationRetryProperties(
        @DefaultValue({"1m", "5m", "30m", "2h"}) List<Duration> backoff,
        @DefaultValue("5") int maxAttempts,
        @DefaultValue("500") int batchSize,
        @DefaultValue("5m") Duration staleAfter) {

    public EventPublicationRetryProperties {
        if (backoff.isEmpty()) {
            throw new IllegalArgumentException("opswatch.events.retry.backoff needs at least one duration");
        }
        if (backoff.stream().anyMatch(wait -> wait.isNegative() || wait.isZero())) {
            throw new IllegalArgumentException("opswatch.events.retry.backoff must be positive durations");
        }
        if (maxAttempts < 1) {
            throw new IllegalArgumentException("opswatch.events.retry.max-attempts must be at least 1");
        }
        if (batchSize < 1) {
            throw new IllegalArgumentException("opswatch.events.retry.batch-size must be at least 1");
        }
        if (staleAfter.isNegative() || staleAfter.isZero()) {
            throw new IllegalArgumentException("opswatch.events.retry.stale-after must be a positive duration");
        }
        backoff = List.copyOf(backoff);
    }

    /**
     * How long a publication that has been attempted {@code attempts} times waits for the next one.
     *
     * @param attempts what Spring Modulith counts in {@code completion_attempts}: 1 for a publication that failed on its
     *     first attempt
     */
    public Duration waitAfter(int attempts) {
        int index = Math.min(Math.max(attempts, 1), backoff.size()) - 1;
        return backoff.get(index);
    }
}
