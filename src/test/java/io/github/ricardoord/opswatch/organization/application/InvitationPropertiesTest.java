package io.github.ricardoord.opswatch.organization.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.shared.ratelimit.RateLimit;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

class InvitationPropertiesTest {

    @Test
    void theDefaultsAreSevenDaysTwentyAnHourAndThirtyDaysOfRetention() {
        InvitationProperties properties = bind(new MapConfigurationPropertySource());

        assertThat(properties.ttl()).isEqualTo(Duration.ofDays(7));
        assertThat(properties.rateLimitPerOrganization()).isEqualTo(RateLimit.valueOf("20/1h"));
        assertThat(properties.rateLimitPerUser()).isEqualTo(RateLimit.valueOf("20/1h"));
        assertThat(properties.retention()).isEqualTo(Duration.ofDays(30));
    }

    @Test
    void theyBindFromTheProperties() {
        MapConfigurationPropertySource source = new MapConfigurationPropertySource();
        source.put("opswatch.organization.invitations.ttl", "2d");
        source.put("opswatch.organization.invitations.rate-limit-per-organization", "3/10m");
        source.put("opswatch.organization.invitations.rate-limit-per-user", "5/1h");
        source.put("opswatch.organization.invitations.retention", "1d");

        InvitationProperties properties = bind(source);

        assertThat(properties.ttl()).isEqualTo(Duration.ofDays(2));
        assertThat(properties.rateLimitPerOrganization()).isEqualTo(new RateLimit(3, Duration.ofMinutes(10)));
        assertThat(properties.rateLimitPerUser()).isEqualTo(new RateLimit(5, Duration.ofHours(1)));
        assertThat(properties.retention()).isEqualTo(Duration.ofDays(1));
    }

    @Test
    void aTtlThatIsNotPositiveOrANegativeRetentionIsRejected() {
        RateLimit limit = RateLimit.valueOf("20/1h");

        assertThatThrownBy(() -> new InvitationProperties(Duration.ZERO, limit, limit, Duration.ofDays(30)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ttl");
        assertThatThrownBy(() -> new InvitationProperties(Duration.ofDays(7), limit, limit, Duration.ofDays(-1)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("retention");
    }

    private static InvitationProperties bind(MapConfigurationPropertySource source) {
        return new Binder(source).bindOrCreate("opswatch.organization.invitations", InvitationProperties.class);
    }
}
