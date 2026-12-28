package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.shared.error.DomainException;
import io.github.ricardoord.opswatch.shared.error.ProblemCode;

/**
 * Registration is closed by the operator (403). Decided before looking at the email or the password, so the answer is
 * the same whether the email has an account or not and it does not reveal who has one.
 */
public class RegistrationClosedException extends DomainException {

    static final String DETAIL = "Registration is closed.";

    public RegistrationClosedException() {
        super(ProblemCode.REGISTRATION_CLOSED, DETAIL);
    }
}
