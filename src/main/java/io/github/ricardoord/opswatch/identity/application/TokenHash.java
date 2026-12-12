package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;

/**
 * The stored form of an opaque token, which {@link OpaqueTokens} computes for every module. SHA-256 and not bcrypt: a token is 256 random bits, so there is nothing to brute
 * force, and it is looked up by its hash.
 */
final class TokenHash {

    private TokenHash() {}

    static byte[] sha256(String value) {
        return OpaqueTokens.sha256(value);
    }
}
