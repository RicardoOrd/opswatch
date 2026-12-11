package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.shared.error.DomainException;
import io.github.ricardoord.opswatch.shared.error.ProblemCode;

/**
 * Login with the right password of an active account whose email is not verified yet (403). Only whoever knows the
 * password gets this answer, so it does not reveal which emails are registered.
 */
public class EmailNotVerifiedException extends DomainException {

    static final String DETAIL = "Verify your email address before signing in.";

    public EmailNotVerifiedException() {
        super(ProblemCode.EMAIL_NOT_VERIFIED, DETAIL);
    }
}
