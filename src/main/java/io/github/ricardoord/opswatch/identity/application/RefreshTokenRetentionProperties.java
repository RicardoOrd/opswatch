package io.github.ricardoord.opswatch.identity.application;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The token part of {@code opswatch.retention} (docs/devops/environments.md#retención): refresh tokens and account
 * tokens. The schedule is {@code opswatch.retention.cron}, read by {@link RefreshTokenPurgeJob} and
 * {@link AccountTokenPurgeJob}.
 *
 * @param refreshTokensGrace how long a refresh token is kept after it expires or is revoked
 * @param accountTokensGrace how long an account token is kept after it is used or expires
 * @param batchSize rows deleted per transaction
 */
@ConfigurationProperties("opswatch.retention")
public record RefreshTokenRetentionProperties(
        @DefaultValue("7d") Duration refreshTokensGrace,
        @DefaultValue("7d") Duration accountTokensGrace,
        @DefaultValue("10000") int batchSize) {

    public RefreshTokenRetentionProperties {
        if (refreshTokensGrace.isNegative() || accountTokensGrace.isNegative() || batchSize < 1) {
            throw new IllegalArgumentException("opswatch.retention.refresh-tokens-grace and account-tokens-grace "
                    + "cannot be negative and batch-size must be positive");
        }
    }
}
