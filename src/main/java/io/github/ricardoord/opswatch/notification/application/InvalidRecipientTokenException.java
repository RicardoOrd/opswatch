package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.shared.error.DomainException;
import io.github.ricardoord.opswatch.shared.error.ProblemCode;

/**
 * A recipient confirmation token that cannot be used (400): malformed, unknown, expired, already used, or replaced by a
 * newer request. One message for every cause, so the response does not tell which one it was.
 */
public class InvalidRecipientTokenException extends DomainException {

    static final String DETAIL = "The token is invalid or has expired.";

    private final String reason;

    /** @param reason for the security log only; never in the response */
    InvalidRecipientTokenException(String reason) {
        super(ProblemCode.INVALID_TOKEN, DETAIL);
        this.reason = reason;
    }

    String reason() {
        return reason;
    }
}
