package io.github.ricardoord.opswatch.identity.application;

/**
 * What a registration did. The API answers the same for both: this is for the security log and the tests, never for the
 * caller.
 */
public enum RegistrationOutcome {
    /** The email was free: the account was created and its verification email requested. */
    NEW,
    /** The email already had an account, which was not touched. */
    EXISTING
}
