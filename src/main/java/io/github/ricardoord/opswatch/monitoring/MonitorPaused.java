package io.github.ricardoord.opswatch.monitoring;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * A monitor stopped being checked until someone resumes it (docs/architecture/events.md). Published in the transaction
 * of the pause: from OW-032, {@code incident} resolves its active incident there and then. Ids only: the payload of an
 * event may end up in the registry tables.
 *
 * <p>Only synchronous listeners ({@code audit} and {@code incident}) receive it, so no publication stored with an
 * earlier shape of this record can be waiting in the event registry.
 *
 * @param pausedBy the member who paused it; null when the system did ({@link Cause#ACCOUNT_DISABLED})
 * @param cause why it was paused
 */
public record MonitorPaused(
        UUID monitorId,
        UUID organizationId,
        UUID projectId,
        Instant occurredAt,
        @Nullable UUID pausedBy,
        Cause cause) {

    /** Why a monitor was paused. */
    public enum Cause {
        /** A member asked for it. */
        REQUEST,
        /** Its creator's account is disabled, or its organization has no active owner (OW-061). */
        ACCOUNT_DISABLED
    }
}
