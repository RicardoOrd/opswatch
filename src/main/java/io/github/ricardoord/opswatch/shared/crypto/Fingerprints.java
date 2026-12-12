package io.github.ricardoord.opswatch.shared.crypto;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * Keyed fingerprints of values that are stored encrypted but have to be found: HMAC-SHA256 with its own key
 * ({@code opswatch.security.fingerprint.key}), over {@code purpose + ":" + value}. An unkeyed hash of an email can be
 * checked against a dictionary of emails by anyone who reads the table; this one cannot without the key. The purpose
 * keeps the fingerprints of two uses of the same value from matching.
 *
 * <p>The key is not an encryption key and does not rotate: a new key changes every fingerprint, and the table would
 * have to be recalculated by decrypting what it holds.
 */
@Component
@EnableConfigurationProperties(FingerprintProperties.class)
public class Fingerprints {

    static final int KEY_BYTES = 32;

    private static final String ALGORITHM = "HmacSHA256";
    private static final String PROPERTY = "opswatch.security.fingerprint.key";

    private final SecretKey key;

    /** @throws IllegalArgumentException if the key is missing or not 32 bytes in Base64: the application stops */
    public Fingerprints(FingerprintProperties properties) {
        this.key = new SecretKeySpec(decode(properties.key()), ALGORITHM);
    }

    /**
     * @param purpose what the value is used for, such as {@code notification.recipient}
     * @param value already normalized by the caller
     * @return 32 bytes
     */
    public byte[] of(String purpose, String value) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(key);
            return mac.doFinal((purpose + ":" + value).getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("HMAC-SHA256 is always available", ex);
        }
    }

    /** The decoding error is not kept as the cause: its message quotes a character of the key. */
    private static byte[] decode(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(PROPERTY + " must be set");
        }
        byte[] decoded;
        try {
            decoded = Base64.getDecoder().decode(value.strip());
        } catch (IllegalArgumentException ex) {
            decoded = new byte[0];
        }
        if (decoded.length != KEY_BYTES) {
            throw new IllegalArgumentException(PROPERTY + " must be a " + KEY_BYTES + "-byte key in Base64");
        }
        return decoded;
    }
}
