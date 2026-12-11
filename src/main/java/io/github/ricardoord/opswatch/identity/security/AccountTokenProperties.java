package io.github.ricardoord.opswatch.identity.security;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Lifetimes of the single-use account tokens (docs/devops/environments.md#seguridad).
 *
 * @param verifyEmailTtl how long an email verification token works
 */
@ConfigurationProperties("opswatch.identity.tokens")
public record AccountTokenProperties(@DefaultValue("24h") Duration verifyEmailTtl) {

    public AccountTokenProperties {
        if (verifyEmailTtl.isNegative() || verifyEmailTtl.isZero()) {
            throw new IllegalArgumentException("opswatch.identity.tokens.verify-email-ttl must be positive");
        }
    }
}
