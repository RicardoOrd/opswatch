package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.shared.crypto.Fingerprints;
import java.nio.ByteBuffer;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The tokens that let the owner of a mailbox opt an address out of the emails of an organization (OW-049, T-35). They are
 * not stored: each is worked out from the id of the confirmation with the key of {@link Fingerprints}, so a notice that
 * goes out carries one without a new row, and it stays valid as long as the confirmation exists (they never expire).
 *
 * <p>Two tokens per confirmation, each with its own purpose, so that one does not work as the other:
 * <ul>
 *   <li>{@code ous_} ({@link Kind#LINK}) goes in the footer, in the fragment of a link, which no server receives. It opts
 *       out and undoes it;
 *   <li>{@code ouc_} ({@link Kind#ONE_CLICK}) goes in the URL of {@code List-Unsubscribe}, which mail providers and
 *       proxies log. It only opts out, so whoever reads it in a log cannot subscribe the address again.
 * </ul>
 *
 * <p>Shape: the prefix, then the Base64URL without padding of {@code id (16 bytes) || HMAC-SHA256(purpose ":" id) (32
 * bytes)}: 64 characters. The HMAC is recalculated and compared in constant time. Nothing here logs a token.
 */
@Component
public class UnsubscribeTokens {

    /** Which of the two tokens. */
    public enum Kind {
        /** {@code ous_}: opts out and undoes it. */
        LINK("ous_", "notification.recipient.unsubscribe"),
        /** {@code ouc_}: only opts out. */
        ONE_CLICK("ouc_", "notification.recipient.one-click");

        private final String prefix;
        private final String purpose;

        Kind(String prefix, String purpose) {
            this.prefix = prefix;
            this.purpose = purpose;
        }

        public String prefix() {
            return prefix;
        }
    }

    /** What checking a token found. */
    public sealed interface Verification {

        /** The confirmation it belongs to. */
        record Valid(UUID confirmationId) implements Verification {}

        /**
         * @param reason for the security log only: {@code malformed} (the shape or the prefix is not the expected one) or
         *     {@code forged} (the signature does not match)
         */
        record Invalid(String reason) implements Verification {}
    }

    static final String MALFORMED = "malformed";
    static final String FORGED = "forged";

    private static final int ID_BYTES = 16;
    private static final int MAC_BYTES = 32;
    private static final int ENCODED_LENGTH = 64;

    private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DECODER = Base64.getUrlDecoder();

    private final Fingerprints fingerprints;

    public UnsubscribeTokens(Fingerprints fingerprints) {
        this.fingerprints = fingerprints;
    }

    /** The token of the link in the footer ({@code ous_}). */
    public String linkToken(UUID confirmationId) {
        return token(Kind.LINK, confirmationId);
    }

    /** The token of the {@code List-Unsubscribe} URL ({@code ouc_}). */
    public String oneClickToken(UUID confirmationId) {
        return token(Kind.ONE_CLICK, confirmationId);
    }

    /**
     * @param token as sent
     * @param kind the only kind that is accepted: the other one is {@code malformed}
     */
    Verification verify(String token, Kind kind) {
        if (!token.startsWith(kind.prefix) || token.length() != kind.prefix.length() + ENCODED_LENGTH) {
            return new Verification.Invalid(MALFORMED);
        }
        byte[] raw;
        try {
            raw = DECODER.decode(token.substring(kind.prefix.length()));
        } catch (IllegalArgumentException ex) {
            return new Verification.Invalid(MALFORMED);
        }
        if (raw.length != ID_BYTES + MAC_BYTES) {
            return new Verification.Invalid(MALFORMED);
        }
        ByteBuffer buffer = ByteBuffer.wrap(raw);
        UUID id = new UUID(buffer.getLong(), buffer.getLong());
        byte[] expected = mac(kind, id);
        byte[] received = Arrays.copyOfRange(raw, ID_BYTES, raw.length);
        return MessageDigest.isEqual(expected, received)
                ? new Verification.Valid(id)
                : new Verification.Invalid(FORGED);
    }

    private String token(Kind kind, UUID confirmationId) {
        byte[] mac = mac(kind, confirmationId);
        ByteBuffer raw = ByteBuffer.allocate(ID_BYTES + MAC_BYTES);
        raw.putLong(confirmationId.getMostSignificantBits());
        raw.putLong(confirmationId.getLeastSignificantBits());
        raw.put(mac);
        return kind.prefix + ENCODER.encodeToString(raw.array());
    }

    private byte[] mac(Kind kind, UUID confirmationId) {
        return fingerprints.of(kind.purpose, confirmationId.toString());
    }
}
