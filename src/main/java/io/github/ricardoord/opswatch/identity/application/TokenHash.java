package io.github.ricardoord.opswatch.identity.application;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * The stored form of an opaque token. SHA-256 and not bcrypt: a token is 256 random bits, so there is nothing to brute
 * force, and it is looked up by its hash.
 */
final class TokenHash {

    private TokenHash() {}

    static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 is always available", ex);
        }
    }
}
