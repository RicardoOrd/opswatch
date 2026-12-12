package io.github.ricardoord.opswatch.notification;

import java.time.Instant;
import java.util.UUID;

/**
 * The owner of an address confirmed that the organization may send it notices. Published in the transaction of the
 * confirmation and heard synchronously by {@code audit} (docs/architecture/events.md). It names nobody and carries no
 * address: the owner of a mailbox has no account, and the audit log keeps no email.
 *
 * @param confirmationId the confirmation, which stands for the address
 */
public record RecipientConfirmed(UUID confirmationId, UUID organizationId, Instant occurredAt) {}
