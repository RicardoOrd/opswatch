package io.github.ricardoord.opswatch.shared.token;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The shape of the opaque tokens and their stored form, for every module that issues them. */
class OpaqueTokensTest {

    /** 32 bytes in Base64URL without padding. */
    private static final String BODY = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";

    @Test
    void aNewValueIsItsPrefixAnd43Base64UrlCharacters() {
        String value = OpaqueTokens.newValue("oit_");

        assertThat(value).startsWith("oit_").hasSize(4 + 43);
        assertThat(OpaqueTokens.hasShape(value, "oit_")).isTrue();
    }

    @Test
    void newValuesDoNotRepeat() {
        Set<String> values = new HashSet<>();
        for (int i = 0; i < 1_000; i++) {
            values.add(OpaqueTokens.newValue("oit_"));
        }

        assertThat(values).hasSize(1_000);
    }

    @Test
    void aValueOfAnotherPrefixHasNoShape() {
        assertThat(OpaqueTokens.hasShape("oit_" + BODY, "oit_")).isTrue();
        assertThat(OpaqueTokens.hasShape("ovt_" + BODY, "oit_")).isFalse();
        assertThat(OpaqueTokens.hasShape("oit_" + BODY, "ovt_")).isFalse();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "",
                "oit_",
                "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde",
                "OIT_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde",
                "oit_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd",
                "oit_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdef",
                "oit_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd=",
                "oit_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd+",
                "oit_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd\n",
                " oit_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde"
            })
    void malformedValuesHaveNoShape(String value) {
        assertThat(OpaqueTokens.hasShape(value, "oit_")).isFalse();
    }

    @Test
    void theStoredFormIsTheSha256OfTheValue() throws Exception {
        String value = "oit_" + BODY;

        byte[] stored = OpaqueTokens.sha256(value);

        assertThat(stored).hasSize(32);
        assertThat(stored)
                .isEqualTo(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        // NIST test vector
        assertThat(HexFormat.of().formatHex(OpaqueTokens.sha256("abc")))
                .isEqualTo("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
