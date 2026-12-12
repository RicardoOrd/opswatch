package io.github.ricardoord.opswatch.organization;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * A project was deleted (logically), alone or with its organization. {@code monitoring} deletes its monitors in
 * response, asynchronously and through the event registry, from OW-044, and {@code notification} the channels limited
 * to it. {@code audit} records the deletion. The payload is stored in the registry: ids, and the name of the project,
 * which every member of the organization sees. See docs/architecture/events.md.
 *
 * @param deletedBy who deleted the project, or its organization
 * @param name the name of the project, for the audit log: once it is deleted, the API no longer shows it. Nullable only
 *     because the registry may still hold a publication written before OW-040, which has no such component and is read
 *     back without it; every event published now carries it
 * @param cause why it was deleted; nullable for the same reason as {@code name}
 */
public record ProjectDeleted(
        UUID projectId,
        UUID organizationId,
        Instant occurredAt,
        UUID deletedBy,
        @Nullable String name,
        @Nullable Cause cause) {

    /** Why a project was deleted. */
    public enum Cause {
        /** A member asked for it. */
        REQUEST,
        /** Its organization was deleted. */
        ORGANIZATION_DELETED
    }
}
