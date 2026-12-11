package io.github.ricardoord.opswatch.identity.security;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Lifetimes of the single-use account tokens (docs/devops/environments.md#seguridad).
 *
 * @param verifyEmailTtl how long an email verification token works
 * @param resetPasswordTtl how long a password reset token works: short, because it lets whoever holds it take the
 *     account
 */
@ConfigurationProperties("opswatch.identity.tokens")
public record AccountTokenProperties(
        @DefaultValue("24h") Duration verifyEmailTtl,
        @DefaultValue("30m") Duration resetPasswordTtl) {

    public AccountTokenProperties {
        if (verifyEmailTtl.isNegative() || verifyEmailTtl.isZero()) {
            throw new IllegalArgumentException("opswatch.identity.tokens.verify-email-ttl must be positive");
        }
        if (resetPasswordTtl.isNegative() || resetPasswordTtl.isZero()) {
            throw new IllegalArgumentException("opswatch.identity.tokens.reset-password-ttl must be positive");
        }
    }
}
