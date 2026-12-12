package io.github.ricardoord.opswatch.notification.domain;

/** Where the confirmation of an address stands. A new status is a new value of its {@code CHECK}, so a migration. */
public enum ConfirmationStatus {
    /** Nobody has accepted yet, or the address has not been asked. */
    PENDING,
    /** The owner of the mailbox followed the token of the email. */
    CONFIRMED,
    /**
     * The owner of the mailbox stopped every email of the organization to this address (OW-049). It wins over
     * everything else, a member's verified email included, and only the owner undoes it.
     */
    OPTED_OUT
}
