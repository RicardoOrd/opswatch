package io.github.ricardoord.opswatch.monitoring;

import java.time.Instant;
import java.util.UUID;

/**
 * A monitor was deleted, by a member or because its project was (docs/architecture/events.md). Published in the
 * transaction of the deletion: from OW-032, {@code incident} resolves its active incident there and then, and
 * {@code audit} records it. The payload of an event may end up in the registry tables: ids, and the name of the monitor,
 * which every member of the organization sees.
 *
 * @param deletedBy who deleted the monitor or, when its project was deleted, who deleted the project
 * @param name the name of the monitor, for the audit log: once it is deleted, the API no longer shows it
 * @param cause why it was deleted
 */
public record MonitorDeleted(
        UUID monitorId,
        UUID organizationId,
        UUID projectId,
        Instant occurredAt,
        UUID deletedBy,
        String name,
        Cause cause) {

    /** Why a monitor was deleted. */
    public enum Cause {
        /** A member asked for it. */
        REQUEST,
        /** Its project was deleted. */
        PROJECT_DELETED
    }
}
