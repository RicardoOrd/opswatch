package io.github.ricardoord.opswatch.identity.application;

/**
 * What an account token is for. The prefix of its value names the purpose, so a secret scanner recognizes a leaked
 * token and a token presented for another purpose is rejected without reading the database.
 */
public enum AccountTokenPurpose {
    /** Proves control of the mailbox (OW-037). */
    VERIFY_EMAIL("ovt_"),
    /** Lets whoever holds it set a new password (OW-047). */
    RESET_PASSWORD("ort_");

    private final String prefix;

    AccountTokenPurpose(String prefix) {
        this.prefix = prefix;
    }

    public String prefix() {
        return prefix;
    }
}
