package io.github.ricardoord.opswatch.identity.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.BindException;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

class AccountTokenPropertiesTest {

    @Test
    void theDefaultsAreTheValuesOfThePropertyCatalog() {
        // docs/devops/environments.md#seguridad
        AccountTokenProperties properties = bind(Map.of());

        assertThat(properties.verifyEmailTtl()).isEqualTo(Duration.ofHours(24));
        assertThat(properties.resetPasswordTtl()).isEqualTo(Duration.ofMinutes(30));
    }

    @Test
    void bindsFromTheProperties() {
        AccountTokenProperties properties = bind(Map.of("opswatch.identity.tokens.reset-password-ttl", "10m"));

        assertThat(properties.resetPasswordTtl()).isEqualTo(Duration.ofMinutes(10));
    }

    @Test
    void bothLifetimesHaveToBePositive() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new AccountTokenProperties(Duration.ZERO, Duration.ofMinutes(30)))
                .withMessageContaining("verify-email-ttl");
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new AccountTokenProperties(Duration.ofHours(24), Duration.ofMinutes(-1)))
                .withMessageContaining("reset-password-ttl");
    }

    @Test
    void aZeroLifetimeFailsToBind() {
        assertThatThrownBy(() -> bind(Map.of("opswatch.identity.tokens.reset-password-ttl", "0s")))
                .isInstanceOf(BindException.class);
    }

    private static AccountTokenProperties bind(Map<String, String> values) {
        return new Binder(new MapConfigurationPropertySource(values))
                .bindOrCreate("opswatch.identity.tokens", AccountTokenProperties.class);
    }
}
