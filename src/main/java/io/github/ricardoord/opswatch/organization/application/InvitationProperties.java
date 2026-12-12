package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.shared.ratelimit.RateLimit;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Invitations to an organization (docs/devops/environments.md#invitaciones).
 *
 * @param ttl how long an invitation works from the moment it is created or resent
 * @param rateLimitPerOrganization creating and resending, per organization: invitations must not become a way to send
 *     email to third parties (T-35)
 * @param rateLimitPerUser the same, per member who invites: with several organizations a user would otherwise multiply
 *     the limit of one
 * @param retention how long an invitation is kept after it expires, is accepted or is revoked
 */
@ConfigurationProperties("opswatch.organization.invitations")
public record InvitationProperties(
        @DefaultValue("7d") Duration ttl,
        @DefaultValue("20/1h") RateLimit rateLimitPerOrganization,
        @DefaultValue("20/1h") RateLimit rateLimitPerUser,
        @DefaultValue("30d") Duration retention) {

    public InvitationProperties {
        if (ttl.isNegative() || ttl.isZero()) {
            throw new IllegalArgumentException("opswatch.organization.invitations.ttl must be positive");
        }
        if (retention.isNegative()) {
            throw new IllegalArgumentException("opswatch.organization.invitations.retention cannot be negative");
        }
    }
}
