package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.shared.error.DomainException;
import io.github.ricardoord.opswatch.shared.error.ProblemCode;

/**
 * An invitation token that cannot be used (400): malformed, unknown, expired, revoked, accepted, replaced by a resend,
 * of an organization that was deleted, or addressed to another email than the caller's verified one. One message for
 * every cause, so the response does not tell which one it was, nor to whom the invitation went.
 */
public class InvalidInvitationTokenException extends DomainException {

    static final String DETAIL = "The token is invalid or has expired.";

    private final String reason;

    /** @param reason for the security log only; never in the response */
    InvalidInvitationTokenException(String reason) {
        super(ProblemCode.INVALID_TOKEN, DETAIL);
        this.reason = reason;
    }

    String reason() {
        return reason;
    }
}
