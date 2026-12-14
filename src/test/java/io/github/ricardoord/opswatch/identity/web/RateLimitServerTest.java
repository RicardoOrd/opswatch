package io.github.ricardoord.opswatch.identity.web;

import io.github.ricardoord.opswatch.PostgresTestcontainer;
import io.github.ricardoord.opswatch.TestEncryptionKeys;
import io.github.ricardoord.opswatch.TestJwtKeys;
import io.github.ricardoord.opswatch.shared.time.MutableClock;
import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Properties;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.config.YamlPropertiesFactoryBean;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.support.EncodedResource;
import org.springframework.core.io.support.PropertySourceFactory;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;

/**
 * The rate limits of the catalog through the real server, not MockMvc: the client address comes from Tomcat's
 * {@code RemoteIpValve}, which MockMvc skips. The server settings are those of application-deployed.yml, with
 * 127.0.0.2 standing for Caddy, the only trusted proxy, and 127.0.0.1 for any other host that reaches the application.
 *
 * <p>Its own Spring context, shared by {@code AuthRateLimitIT} and {@code ApiRateLimitIT}: the catalog limits instead
 * of the high ones of the {@code test} profile, and a clock that the tests move forward. A property that differs
 * between two classes would start another context, and every cached context keeps its own connection pool.
 */
@Documented
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@SpringBootTest(
        webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = {
            "opswatch.security.rate-limit.login-per-ip=10/1m",
            "opswatch.security.rate-limit.login-per-email=5/1m",
            "opswatch.security.rate-limit.register-per-ip=5/1h",
            "opswatch.security.rate-limit.refresh-per-ip=30/1m",
            "opswatch.security.rate-limit.verify-email-per-ip=10/1m",
            "opswatch.security.rate-limit.resend-verification-per-ip=5/1h",
            "opswatch.security.rate-limit.resend-verification-per-email=3/1h",
            "opswatch.security.rate-limit.password-reset-per-ip=5/1h",
            "opswatch.security.rate-limit.password-reset-per-email=3/1h",
            "opswatch.security.rate-limit.password-reset-confirm-per-ip=10/1m",
            "opswatch.security.rate-limit.api-per-user=300/1m",
            // What the environment sets in a deployment: the address of Caddy
            "server.tomcat.remoteip.internal-proxies=127.0.0.2/32",
        })
@TestPropertySource(
        locations = "classpath:application-deployed.yml",
        factory = RateLimitServerTest.ServerSettingsOnly.class)
@Import({
    PostgresTestcontainer.class,
    TestJwtKeys.class,
    TestEncryptionKeys.class,
    RateLimitServerTest.ControlledClock.class
})
@ActiveProfiles("test")
public @interface RateLimitServerTest {

    @TestConfiguration(proxyBeanMethods = false)
    class ControlledClock {

        @Bean
        @Primary
        MutableClock controlledClock() {
            return new MutableClock(Instant.now());
        }
    }

    /**
     * Only the {@code server.*} settings of the file. The rest would change the whole test JVM: JSON logs, or Docker
     * secrets as configuration.
     */
    class ServerSettingsOnly implements PropertySourceFactory {

        @Override
        public PropertySource<?> createPropertySource(@Nullable String name, EncodedResource resource) {
            var yaml = new YamlPropertiesFactoryBean();
            yaml.setResources(resource.getResource());
            Properties all = Objects.requireNonNull(yaml.getObject());
            Map<String, Object> server = new HashMap<>();
            for (String key : all.stringPropertyNames()) {
                if (key.startsWith("server.")) {
                    server.put(key, all.getProperty(key));
                }
            }
            return new MapPropertySource("server settings of " + resource.getResource(), server);
        }
    }
}
