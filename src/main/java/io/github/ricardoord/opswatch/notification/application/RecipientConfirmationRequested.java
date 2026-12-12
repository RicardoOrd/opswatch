package io.github.ricardoord.opswatch.notification.application;

import java.time.Instant;
import java.util.UUID;

/**
 * A confirmation was asked for: published in the transaction that creates or changes the channel, or resends. The email
 * goes out after the commit ({@code RecipientConfirmationListener}), and only if the confirmation is still pending and
 * was asked for at {@code requestedAt}: a retry of this request sends again, one of a request that a later one replaced
 * sends nothing. Not an API of other modules. See docs/architecture/events.md.
 *
 * @param channelId the channel that asked, which the email names
 * @param requestedAt as stored, to the microsecond
 */
public record RecipientConfirmationRequested(UUID confirmationId, UUID channelId, Instant requestedAt) {}
