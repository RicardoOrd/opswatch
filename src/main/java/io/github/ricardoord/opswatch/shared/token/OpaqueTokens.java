package io.github.ricardoord.opswatch.shared.token;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.regex.Pattern;

/**
 * The common part of the single-use tokens that travel by email (account verification, password reset, invitations): a
 * value is a prefix that names its purpose plus 32 random bytes in Base64URL, 256 bits. Only the SHA-256 of a value
 * reaches the database, which looks it up by that hash; the clear value exists in memory and in the email, nowhere
 * else.
 *
 * <p>SHA-256 and not bcrypt: a token is 256 random bits, so there is nothing to brute force.
 */
public final class OpaqueTokens {

    private static final int TOKEN_BYTES = 32;
    /** Base64URL without padding: 32 bytes are 43 characters. */
    private static final Pattern ENCODED_BYTES = Pattern.compile("[A-Za-z0-9_-]{43}");

    private static final SecureRandom RANDOM = new SecureRandom();

    private OpaqueTokens() {}

    /**
     * A new random value.
     *
     * @param prefix names the purpose, such as {@code oit_}: a secret scanner recognizes a leaked token by it
     */
    public static String newValue(String prefix) {
        byte[] bytes = new byte[TOKEN_BYTES];
        RANDOM.nextBytes(bytes);
        return prefix + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** The stored form of a value. */
    public static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 is always available", ex);
        }
    }

    /** The shape of a value with the prefix, so a wrong one never reaches the database. */
    public static boolean hasShape(String value, String prefix) {
        return value.startsWith(prefix)
                && ENCODED_BYTES.matcher(value.substring(prefix.length())).matches();
    }
}
