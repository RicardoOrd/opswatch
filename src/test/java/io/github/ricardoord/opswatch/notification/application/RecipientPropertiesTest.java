package io.github.ricardoord.opswatch.notification.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.shared.ratelimit.RateLimit;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

class RecipientPropertiesTest {

    @Test
    void theDefaultsAreSevenDaysOneRequestADayTwentyAnHourAndTenAMinutePerAddress() {
        RecipientProperties properties = bind(new MapConfigurationPropertySource());

        assertThat(properties.ttl()).isEqualTo(Duration.ofDays(7));
        assertThat(properties.requestInterval()).isEqualTo(Duration.ofHours(24));
        assertThat(properties.rateLimitPerOrganization()).isEqualTo(RateLimit.valueOf("20/1h"));
        assertThat(properties.rateLimitPerUser()).isEqualTo(RateLimit.valueOf("20/1h"));
        assertThat(properties.confirmPerIp()).isEqualTo(RateLimit.valueOf("10/1m"));
        assertThat(properties.unsubscribePerIp()).isEqualTo(RateLimit.valueOf("10/1m"));
        // The mail provider makes the one-click request, from a few addresses shared by many users
        assertThat(properties.oneClickPerIp()).isEqualTo(RateLimit.valueOf("60/1m"));
    }

    @Test
    void theyBindFromTheProperties() {
        MapConfigurationPropertySource source = new MapConfigurationPropertySource();
        source.put("opswatch.notification.recipients.ttl", "2d");
        source.put("opswatch.notification.recipients.request-interval", "12h");
        source.put("opswatch.notification.recipients.rate-limit-per-organization", "3/10m");
        source.put("opswatch.notification.recipients.rate-limit-per-user", "5/1h");
        source.put("opswatch.notification.recipients.confirm-per-ip", "2/1m");
        source.put("opswatch.notification.recipients.unsubscribe-per-ip", "4/1m");
        source.put("opswatch.notification.recipients.one-click-per-ip", "5/1m");

        RecipientProperties properties = bind(source);

        assertThat(properties.ttl()).isEqualTo(Duration.ofDays(2));
        assertThat(properties.requestInterval()).isEqualTo(Duration.ofHours(12));
        assertThat(properties.rateLimitPerOrganization()).isEqualTo(new RateLimit(3, Duration.ofMinutes(10)));
        assertThat(properties.rateLimitPerUser()).isEqualTo(new RateLimit(5, Duration.ofHours(1)));
        assertThat(properties.confirmPerIp()).isEqualTo(new RateLimit(2, Duration.ofMinutes(1)));
        assertThat(properties.unsubscribePerIp()).isEqualTo(new RateLimit(4, Duration.ofMinutes(1)));
        assertThat(properties.oneClickPerIp()).isEqualTo(new RateLimit(5, Duration.ofMinutes(1)));
    }

    @Test
    void aTtlOrAnIntervalThatIsNotPositiveIsRejected() {
        RateLimit limit = RateLimit.valueOf("20/1h");
        RateLimit perIp = RateLimit.valueOf("10/1m");

        assertThatThrownBy(() ->
                        new RecipientProperties(Duration.ZERO, Duration.ofHours(24), limit, limit, perIp, perIp, perIp))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ttl");
        assertThatThrownBy(() ->
                        new RecipientProperties(Duration.ofDays(7), Duration.ZERO, limit, limit, perIp, perIp, perIp))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("request-interval");
    }

    /** The budgets count the rows asked for in their period: that is exact only if an address is not asked for twice in it. */
    @Test
    void theIntervalCannotBeShorterThanThePeriodOfEitherBudget() {
        RateLimit hourly = RateLimit.valueOf("20/1h");
        RateLimit daily = RateLimit.valueOf("20/2d");
        RateLimit perIp = RateLimit.valueOf("10/1m");

        assertThatThrownBy(() -> new RecipientProperties(
                        Duration.ofDays(7), Duration.ofHours(24), daily, hourly, perIp, perIp, perIp))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("rate-limit-per-organization");
        assertThatThrownBy(() -> new RecipientProperties(
                        Duration.ofDays(7), Duration.ofHours(24), hourly, daily, perIp, perIp, perIp))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("rate-limit-per-user");
        assertThat(new RecipientProperties(Duration.ofDays(7), Duration.ofDays(2), daily, daily, perIp, perIp, perIp)
                        .requestInterval())
                .isEqualTo(Duration.ofDays(2));
    }

    private static RecipientProperties bind(MapConfigurationPropertySource source) {
        return new Binder(source).bindOrCreate("opswatch.notification.recipients", RecipientProperties.class);
    }
}
