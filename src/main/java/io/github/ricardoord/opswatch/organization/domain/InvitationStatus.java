package io.github.ricardoord.opswatch.organization.domain;

/** Where an invitation is. Only the pending and the expired ones are visible through the API. */
public enum InvitationStatus {
    /** Waiting for the person invited, and its token works. */
    PENDING,
    /** Not accepted or revoked, but past its expiry: it takes a resend (a new token and a new expiry) to work again. */
    EXPIRED,
    ACCEPTED,
    REVOKED
}
