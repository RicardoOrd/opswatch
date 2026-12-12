package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.shared.ratelimit.RateLimit;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The confirmation of the recipients of the email channels (docs/devops/environments.md#destinatarios-de-email).
 *
 * @param ttl how long the token of a confirmation email works from the moment it is sent
 * @param requestInterval the least time between two requests for the same address in the same organization, and how long
 *     an address that no channel uses is kept. It must cover the periods of the two budgets, so that counting the rows
 *     asked for in the period counts every request in it exactly: an address is not asked for twice inside one
 * @param rateLimitPerOrganization requests per organization, shared by creating a channel, changing its recipients and
 *     resending: confirmations must not become a way to send email to third parties (T-35)
 * @param rateLimitPerUser the same per user who asks: with several organizations a user would otherwise multiply the
 *     limit of one
 * @param confirmPerIp attempts to confirm per client address (the endpoint is public)
 * @param unsubscribePerIp attempts to opt out or to undo it, with the token of the footer, per client address; one limit
 *     for both endpoints (they are public)
 * @param oneClickPerIp attempts of the one-click opt-out ({@code List-Unsubscribe}) per client address. Higher than the
 *     others: the mail provider makes that request, from a few addresses shared by many of its users, and a low limit
 *     would lose legitimate opt-outs. The tokens have 256 bits of HMAC, so the limit curbs abuse, not guessing
 */
@ConfigurationProperties("opswatch.notification.recipients")
public record RecipientProperties(
        @DefaultValue("7d") Duration ttl,
        @DefaultValue("24h") Duration requestInterval,
        @DefaultValue("20/1h") RateLimit rateLimitPerOrganization,
        @DefaultValue("20/1h") RateLimit rateLimitPerUser,
        @DefaultValue("10/1m") RateLimit confirmPerIp,
        @DefaultValue("10/1m") RateLimit unsubscribePerIp,
        @DefaultValue("60/1m") RateLimit oneClickPerIp) {

    public RecipientProperties {
        if (ttl.isNegative() || ttl.isZero()) {
            throw new IllegalArgumentException("opswatch.notification.recipients.ttl must be positive");
        }
        if (requestInterval.isNegative() || requestInterval.isZero()) {
            throw new IllegalArgumentException("opswatch.notification.recipients.request-interval must be positive");
        }
        if (requestInterval.compareTo(rateLimitPerOrganization.period()) < 0) {
            throw new IllegalArgumentException("opswatch.notification.recipients.request-interval must not be shorter"
                    + " than the period of rate-limit-per-organization");
        }
        if (requestInterval.compareTo(rateLimitPerUser.period()) < 0) {
            throw new IllegalArgumentException("opswatch.notification.recipients.request-interval must not be shorter"
                    + " than the period of rate-limit-per-user");
        }
    }
}
