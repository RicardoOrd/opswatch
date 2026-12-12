package io.github.ricardoord.opswatch.notification.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.TestEncryptionKeys;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeTokens.Kind;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeTokens.Verification;
import io.github.ricardoord.opswatch.shared.crypto.FingerprintProperties;
import io.github.ricardoord.opswatch.shared.crypto.Fingerprints;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.nio.ByteBuffer;
import java.util.Base64;
import java.util.UUID;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

class UnsubscribeTokensTest {

    private static final Pattern LINK_SHAPE = Pattern.compile("ous_[A-Za-z0-9_-]{64}");
    private static final Pattern ONE_CLICK_SHAPE = Pattern.compile("ouc_[A-Za-z0-9_-]{64}");

    private final Fingerprints fingerprints =
            new Fingerprints(new FingerprintProperties(TestEncryptionKeys.randomKey()));
    private final UnsubscribeTokens tokens = new UnsubscribeTokens(fingerprints);

    @Test
    void eachTokenHasItsPrefixAnd64CharactersOfBase64Url() {
        UUID id = UUID.randomUUID();

        assertThat(tokens.linkToken(id)).matches(LINK_SHAPE);
        assertThat(tokens.oneClickToken(id)).matches(ONE_CLICK_SHAPE);
        assertThat(Base64.getUrlDecoder().decode(tokens.linkToken(id).substring(4)))
                .hasSize(48);
    }

    @Test
    void theSameConfirmationAlwaysGetsTheSameToken() {
        UUID id = UUID.randomUUID();

        assertThat(tokens.linkToken(id)).isEqualTo(tokens.linkToken(id));
        assertThat(tokens.oneClickToken(id)).isEqualTo(tokens.oneClickToken(id));
        assertThat(tokens.linkToken(id)).isNotEqualTo(tokens.linkToken(UUID.randomUUID()));
    }

    @Test
    void theTwoKindsDifferInMoreThanThePrefix() {
        UUID id = UUID.randomUUID();

        assertThat(tokens.linkToken(id).substring(4))
                .isNotEqualTo(tokens.oneClickToken(id).substring(4));
    }

    @Test
    void aTokenVerifiesToTheConfirmationItWasMadeFor() {
        UUID id = UUID.randomUUID();

        assertThat(tokens.verify(tokens.linkToken(id), Kind.LINK)).isEqualTo(new Verification.Valid(id));
        assertThat(tokens.verify(tokens.oneClickToken(id), Kind.ONE_CLICK)).isEqualTo(new Verification.Valid(id));
    }

    @Test
    void aTokenOfTheOtherKindIsMalformed() {
        UUID id = UUID.randomUUID();

        assertThat(tokens.verify(tokens.oneClickToken(id), Kind.LINK)).isEqualTo(new Verification.Invalid("malformed"));
        assertThat(tokens.verify(tokens.linkToken(id), Kind.ONE_CLICK))
                .isEqualTo(new Verification.Invalid("malformed"));
    }

    /** The signature is checked, not only the prefix: the body of one kind under the prefix of the other is forged. */
    @Test
    void theBodyOfOneKindUnderThePrefixOfTheOtherIsForged() {
        UUID id = UUID.randomUUID();
        String asLink = "ous_" + tokens.oneClickToken(id).substring(4);
        String asOneClick = "ouc_" + tokens.linkToken(id).substring(4);

        assertThat(tokens.verify(asLink, Kind.LINK)).isEqualTo(new Verification.Invalid("forged"));
        assertThat(tokens.verify(asOneClick, Kind.ONE_CLICK)).isEqualTo(new Verification.Invalid("forged"));
    }

    @Test
    void aTokenOfAnotherPurposeIsMalformed() {
        // The confirmation token of OW-046 has its own prefix, and the same length of body is not enough
        assertThat(tokens.verify(OpaqueTokens.newValue("oct_"), Kind.LINK))
                .isEqualTo(new Verification.Invalid("malformed"));
        assertThat(tokens.verify(OpaqueTokens.newValue("oct_"), Kind.ONE_CLICK))
                .isEqualTo(new Verification.Invalid("malformed"));
    }

    @Test
    void anotherIdUnderTheSameSignatureIsForged() {
        UUID id = UUID.randomUUID();
        byte[] raw = Base64.getUrlDecoder().decode(tokens.linkToken(id).substring(4));
        UUID other = UUID.randomUUID();
        ByteBuffer.wrap(raw).putLong(other.getMostSignificantBits()).putLong(other.getLeastSignificantBits());

        assertThat(tokens.verify("ous_" + encode(raw), Kind.LINK)).isEqualTo(new Verification.Invalid("forged"));
    }

    @Test
    void aChangedSignatureIsForgedInAnyOfItsBytes() {
        UUID id = UUID.randomUUID();
        byte[] raw = Base64.getUrlDecoder().decode(tokens.oneClickToken(id).substring(4));
        for (int i : new int[] {16, 31, 47}) {
            byte[] changed = raw.clone();
            changed[i] ^= 1;

            assertThat(tokens.verify("ouc_" + encode(changed), Kind.ONE_CLICK))
                    .isEqualTo(new Verification.Invalid("forged"));
        }
    }

    @Test
    void aTokenMadeWithAnotherKeyIsForged() {
        UUID id = UUID.randomUUID();
        UnsubscribeTokens other =
                new UnsubscribeTokens(new Fingerprints(new FingerprintProperties(TestEncryptionKeys.randomKey())));

        assertThat(other.linkToken(id)).isNotEqualTo(tokens.linkToken(id));
        assertThat(tokens.verify(other.linkToken(id), Kind.LINK)).isEqualTo(new Verification.Invalid("forged"));
    }

    @Test
    void itIsNotTheFingerprintOfTheAddressNorOfTheOtherPurposeOfTheSameId() {
        UUID id = UUID.randomUUID();
        byte[] raw = Base64.getUrlDecoder().decode(tokens.linkToken(id).substring(4));
        byte[] signature = java.util.Arrays.copyOfRange(raw, 16, 48);

        assertThat(signature).isNotEqualTo(fingerprints.of("notification.recipient", id.toString()));
        assertThat(signature).isNotEqualTo(fingerprints.of("notification.recipient.one-click", id.toString()));
        assertThat(signature).isEqualTo(fingerprints.of("notification.recipient.unsubscribe", id.toString()));
    }

    @Test
    void whatIsNotTheShapeIsMalformed() {
        String valid = tokens.linkToken(UUID.randomUUID());

        for (String token : new String[] {
            "",
            "ous_",
            "ous",
            valid.substring(0, valid.length() - 1),
            valid + "A",
            valid.substring(0, 10) + "!" + valid.substring(11),
            valid.substring(0, 10) + "=" + valid.substring(11),
            valid.substring(0, 10) + "+" + valid.substring(11),
            valid.toUpperCase(java.util.Locale.ROOT),
            " " + valid,
            "OUS_" + valid.substring(4),
        }) {
            assertThat(tokens.verify(token, Kind.LINK)).as(token).isEqualTo(new Verification.Invalid("malformed"));
        }
    }

    private static String encode(byte[] raw) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }
}
