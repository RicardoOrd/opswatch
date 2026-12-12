package io.github.ricardoord.opswatch.notification;

import java.time.Instant;
import java.util.UUID;

/**
 * The owner of an address opted out of every email the organization sends it. Published in the transaction of the
 * opt-out, only when the address was not already opted out, and heard synchronously by {@code audit}
 * (docs/architecture/events.md). It names nobody and carries no address.
 *
 * @param via how the opt-out reached the server
 */
public record RecipientOptedOut(UUID confirmationId, UUID organizationId, Via via, Instant occurredAt) {

    /** How the opt-out was made. */
    public enum Via {
        /** The link of the footer of the email. */
        LINK,
        /** The request that the mail client makes from the {@code List-Unsubscribe} header (RFC 8058). */
        ONE_CLICK
    }
}
