package io.github.ricardoord.opswatch.identity.security;

import io.github.ricardoord.opswatch.shared.ratelimit.RateLimit;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Rate limits of the authentication and credential endpoints and of the authenticated API
 * (docs/devops/environments.md#seguridad).
 */
@ConfigurationProperties("opswatch.security.rate-limit")
public record RateLimitProperties(
        @DefaultValue("10/1m") RateLimit loginPerIp,
        @DefaultValue("5/1m") RateLimit loginPerEmail,
        @DefaultValue("5/1h") RateLimit registerPerIp,
        @DefaultValue("30/1m") RateLimit refreshPerIp,
        @DefaultValue("5/15m") RateLimit passwordChangePerUser,
        @DefaultValue("10/1m") RateLimit verifyEmailPerIp,
        @DefaultValue("5/1h") RateLimit resendVerificationPerIp,
        @DefaultValue("3/1h") RateLimit resendVerificationPerEmail,
        @DefaultValue("5/1h") RateLimit passwordResetPerIp,
        @DefaultValue("3/1h") RateLimit passwordResetPerEmail,
        @DefaultValue("10/1m") RateLimit passwordResetConfirmPerIp,
        @DefaultValue("300/1m") RateLimit apiPerUser) {}
