package io.github.ricardoord.opswatch.identity.application;

/**
 * What an account token is for. The prefix of its value names the purpose, so a secret scanner recognizes a leaked
 * token and a token presented for another purpose is rejected without reading the database.
 */
public enum AccountTokenPurpose {
    VERIFY_EMAIL("ovt_"),
    /** Not issued yet: password reset arrives with OW-047. */
    RESET_PASSWORD("ort_");

    private final String prefix;

    AccountTokenPurpose(String prefix) {
        this.prefix = prefix;
    }

    public String prefix() {
        return prefix;
    }
}
