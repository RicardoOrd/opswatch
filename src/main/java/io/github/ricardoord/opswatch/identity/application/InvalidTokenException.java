package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.shared.error.DomainException;
import io.github.ricardoord.opswatch.shared.error.ProblemCode;

/**
 * An account token that cannot be used (400): unknown, malformed, of another purpose, already used, expired or
 * replaced by a newer one. One message for every cause, so the response does not tell which one it was.
 */
public class InvalidTokenException extends DomainException {

    static final String DETAIL = "The token is invalid or has expired.";

    public InvalidTokenException() {
        super(ProblemCode.INVALID_TOKEN, DETAIL);
    }
}
