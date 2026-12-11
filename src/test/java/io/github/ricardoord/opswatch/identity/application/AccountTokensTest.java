package io.github.ricardoord.opswatch.identity.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The shape of the tokens and their stored form. Issuing and spending them is in {@code AccountTokensIT}. */
class AccountTokensTest {

    /** 32 bytes in Base64URL without padding. */
    private static final String BODY = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";

    @Test
    void eachPurposeHasItsOwnPrefix() {
        assertThat(AccountTokenPurpose.VERIFY_EMAIL.prefix()).isEqualTo("ovt_");
        assertThat(AccountTokenPurpose.RESET_PASSWORD.prefix()).isEqualTo("ort_");
    }

    @Test
    void aValueIsItsPurposePrefixAnd43Base64UrlCharacters() {
        assertThat(BODY).hasSize(43);

        assertThat(AccountTokens.isWellFormed("ovt_" + BODY, AccountTokenPurpose.VERIFY_EMAIL))
                .isTrue();
        assertThat(AccountTokens.isWellFormed("ort_" + BODY, AccountTokenPurpose.RESET_PASSWORD))
                .isTrue();
    }

    @Test
    void aValueOfAnotherPurposeIsNotWellFormed() {
        assertThat(AccountTokens.isWellFormed("ort_" + BODY, AccountTokenPurpose.VERIFY_EMAIL))
                .isFalse();
        assertThat(AccountTokens.isWellFormed("ovt_" + BODY, AccountTokenPurpose.RESET_PASSWORD))
                .isFalse();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "",
                "ovt_",
                "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde",
                "OVT_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde",
                "ovt_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd",
                "ovt_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdef",
                "ovt_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd=",
                "ovt_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd+",
                "ovt_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd\n",
                " ovt_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde"
            })
    void malformedValuesAreNotWellFormed(String value) {
        assertThat(AccountTokens.isWellFormed(value, AccountTokenPurpose.VERIFY_EMAIL))
                .isFalse();
    }

    @Test
    void theStoredFormIsTheSha256OfTheValue() throws Exception {
        String value = "ovt_" + BODY;

        byte[] stored = TokenHash.sha256(value);

        assertThat(stored).hasSize(32);
        assertThat(stored)
                .isEqualTo(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        // NIST test vector
        assertThat(HexFormat.of().formatHex(TokenHash.sha256("abc")))
                .isEqualTo("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
