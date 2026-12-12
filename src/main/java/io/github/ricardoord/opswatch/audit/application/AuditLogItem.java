package io.github.ricardoord.opswatch.audit.application;

import io.github.ricardoord.opswatch.audit.domain.AuditAction;
import io.github.ricardoord.opswatch.shared.web.Keyset;
import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * An entry of the audit log as the API shows it: who did it by name, never by email.
 *
 * @param actor null when there was no user (the owner of a mailbox that confirms or opts out)
 * @param details a JSON object, as the table keeps it
 */
public record AuditLogItem(
        UUID id,
        Instant occurredAt,
        AuditAction action,
        @Nullable Actor actor,
        UUID targetId,
        String details,
        @Nullable String requestId) {

    /** The position of this entry in the series, for the cursor of the page it ends. */
    public Keyset keyset() {
        return new Keyset(occurredAt, id);
    }

    /** @param displayName null when the account no longer exists: the id stays, since it is what the entry recorded */
    public record Actor(UUID id, @Nullable String displayName) {}
}
