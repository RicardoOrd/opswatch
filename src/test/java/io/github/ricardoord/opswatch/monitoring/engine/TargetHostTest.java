package io.github.ricardoord.opswatch.monitoring.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import java.net.URI;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The key of the limit per host: the machine, whatever the spelling of its URL. */
class TargetHostTest {

    @Test
    void isLowerCase() {
        assertThat(TargetHost.of(URI.create("https://API.Example.COM/health"))).isEqualTo("api.example.com");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "https://api.example.com/health",
                "https://api.example.com:8443/health",
                "http://api.example.com:8080/health?token=secret",
                "https://api.example.com"
            })
    void ignoresThePortThePathAndTheQuery(String url) {
        assertThat(TargetHost.of(URI.create(url))).isEqualTo("api.example.com");
    }

    @Test
    void dropsATrailingDot() {
        assertThat(TargetHost.of(URI.create("https://api.example.com./health"))).isEqualTo("api.example.com");
    }

    @Test
    void keepsAPunycodeHostAsItWasSaved() {
        assertThat(TargetHost.of(URI.create("https://xn--bcher-kva.example/")))
                .isEqualTo(TargetHost.of(URI.create("https://XN--BCHER-KVA.example:8443/")))
                .isEqualTo("xn--bcher-kva.example");
    }

    @Test
    void keepsAnIPv4Literal() {
        assertThat(TargetHost.of(URI.create("http://203.0.113.7:8080/health"))).isEqualTo("203.0.113.7");
    }

    @Test
    void givesTwoSpellingsOfAnIPv6LiteralTheSameKey() {
        String compressed = TargetHost.of(URI.create("https://[2001:db8::1]/health"));
        String full = TargetHost.of(URI.create("https://[2001:0DB8:0000:0000:0000:0000:0000:0001]:8443/health"));

        assertThat(compressed).isEqualTo(full).startsWith("[").endsWith("]");
    }

    @Test
    void anIPv4MappedAddressIsTheSameMachineAsItsDottedForm() {
        assertThat(TargetHost.of(URI.create("https://[::ffff:203.0.113.7]/")))
                .isEqualTo(TargetHost.of(URI.create("https://203.0.113.7/")));
    }

    @Test
    void aUrlWithoutAHostIsRejected() {
        assertThatIllegalArgumentException().isThrownBy(() -> TargetHost.of(URI.create("mailto:ops@example.com")));
    }
}
