package io.github.ricardoord.opswatch.notification.domain;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * The confirmation of one address of one organization, as the repository reads it. The address itself is not here: it is
 * stored encrypted and only the confirmation service opens it.
 *
 * @param requestedAt the last time it was asked for; null if never
 */
public record RecipientConfirmation(
        UUID id,
        UUID organizationId,
        ConfirmationStatus status,
        @Nullable Instant requestedAt) {}
