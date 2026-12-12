package io.github.ricardoord.opswatch.shared.crypto;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.TestEncryptionKeys;
import io.github.ricardoord.opswatch.shared.security.EmailHash;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;

class FingerprintsTest {

    private static final String KEY = TestEncryptionKeys.randomKey();
    private static final String PURPOSE = "notification.recipient";

    private final Fingerprints fingerprints = new Fingerprints(new FingerprintProperties(KEY));

    @Test
    void theSameValueAndPurposeGiveTheSameFingerprintOf32Bytes() {
        assertThat(fingerprints.of(PURPOSE, "ana@example.com"))
                .hasSize(32)
                .isEqualTo(fingerprints.of(PURPOSE, "ana@example.com"));
    }

    @Test
    void anotherValueOrAnotherPurposeGivesAnotherFingerprint() {
        byte[] ana = fingerprints.of(PURPOSE, "ana@example.com");

        assertThat(fingerprints.of(PURPOSE, "luis@example.com")).isNotEqualTo(ana);
        assertThat(fingerprints.of("another.purpose", "ana@example.com")).isNotEqualTo(ana);
    }

    @Test
    void itIsNotTheUnkeyedHashOfTheEmailAndItChangesWithTheKey() throws Exception {
        byte[] fingerprint = fingerprints.of(PURPOSE, "ana@example.com");

        byte[] unkeyed =
                MessageDigest.getInstance("SHA-256").digest("ana@example.com".getBytes(StandardCharsets.UTF_8));
        byte[] unkeyedWithPurpose = MessageDigest.getInstance("SHA-256")
                .digest((PURPOSE + ":ana@example.com").getBytes(StandardCharsets.UTF_8));
        assertThat(fingerprint).isNotEqualTo(unkeyed).isNotEqualTo(unkeyedWithPurpose);
        assertThat(HexFormat.of().formatHex(fingerprint)).doesNotStartWith(EmailHash.of("ana@example.com"));
        Fingerprints other = new Fingerprints(new FingerprintProperties(TestEncryptionKeys.randomKey()));
        assertThat(other.of(PURPOSE, "ana@example.com")).isNotEqualTo(fingerprint);
    }

    @Test
    void refusesToStartWithoutAKeyOrWithOneThatIsNot32Bytes() {
        assertThatThrownBy(() -> new Fingerprints(new FingerprintProperties(null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("opswatch.security.fingerprint.key must be set");
        assertThatThrownBy(() -> new Fingerprints(new FingerprintProperties("  ")))
                .hasMessage("opswatch.security.fingerprint.key must be set");
        assertThatThrownBy(() -> new Fingerprints(new FingerprintProperties("c2hvcnQ=")))
                .hasMessage("opswatch.security.fingerprint.key must be a 32-byte key in Base64");
        assertThatThrownBy(() -> new Fingerprints(new FingerprintProperties("not base64 !!")))
                .hasMessage("opswatch.security.fingerprint.key must be a 32-byte key in Base64");
    }

    @Test
    void neitherTheErrorNorThePropertiesShowTheKey() {
        String wrong = "c2VjcmV0LWtleS1ub3QtMzItYnl0ZXM=";

        assertThatThrownBy(() -> new Fingerprints(new FingerprintProperties(wrong)))
                .satisfies(error -> assertThat(error.getMessage()).doesNotContain(wrong))
                .hasNoCause();
        assertThat(new FingerprintProperties(KEY).toString()).doesNotContain(KEY);
    }
}
