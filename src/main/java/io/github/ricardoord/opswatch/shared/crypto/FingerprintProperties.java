package io.github.ricardoord.opswatch.shared.crypto;

import org.jspecify.annotations.Nullable;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The key of {@link Fingerprints} (docs/devops/environments.md#seguridad). In deployed environments it comes from a
 * Docker secret through {@code configtree}, locally from {@code secrets/fingerprint-dev-key} (scripts/dev-keys.sh), and
 * the tests generate their own. The application does not start, in any profile, without it or with one that is not
 * 32 bytes in Base64: the message names the property, never the key.
 *
 * <p>The check runs when {@link Fingerprints} is built, not while binding: Spring Boot reports a binding failure with the
 * value of the last property it bound, which would be a key.
 *
 * @param key 32 bytes in Base64. It never rotates: changing it changes every fingerprint
 */
@ConfigurationProperties("opswatch.security.fingerprint")
public record FingerprintProperties(@Nullable String key) {

    /** Never includes the key: a startup failure report can print the whole object. */
    @Override
    public String toString() {
        return "FingerprintProperties[key=" + (key == null ? "unset" : "<redacted>") + "]";
    }
}
