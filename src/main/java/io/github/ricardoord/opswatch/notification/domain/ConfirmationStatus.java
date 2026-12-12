package io.github.ricardoord.opswatch.notification.domain;

/** Where the confirmation of an address stands. A new status is a new value of its {@code CHECK}, so a migration. */
public enum ConfirmationStatus {
    /** Nobody has accepted yet, or the address has not been asked. */
    PENDING,
    /** The owner of the mailbox followed the token of the email. */
    CONFIRMED
}
