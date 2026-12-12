package io.github.ricardoord.opswatch.audit.application;

import io.github.ricardoord.opswatch.audit.domain.AuditAction;
import io.github.ricardoord.opswatch.audit.domain.AuditLogEntry;
import io.github.ricardoord.opswatch.audit.domain.AuditLogRepository;
import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.identity.UserSummary;
import io.github.ricardoord.opswatch.organization.AccessControl;
import io.github.ricardoord.opswatch.organization.Permission;
import io.github.ricardoord.opswatch.shared.error.InvalidParameterException;
import io.github.ricardoord.opswatch.shared.web.CursorPage;
import io.github.ricardoord.opswatch.shared.web.KeysetQuery;
import java.time.Instant;
import java.util.Arrays;
import java.util.Collection;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Reads the audit log of an organization (docs/api/endpoints-v1.md): newest first, by cursor, for those who hold
 * {@code AUDIT_READ}. The log of a deleted organization is not read through the API: for the user it does not exist.
 */
@Service
public class AuditLogQueries {

    private static final String ACTIONS =
            Arrays.stream(AuditAction.values()).map(AuditAction::value).collect(Collectors.joining(", "));

    private static final Instant EARLIEST = Instant.parse("0001-01-01T00:00:00Z");
    private static final Instant LATEST = Instant.parse("9999-12-31T23:59:59.999999Z");

    private final AccessControl access;
    private final AuditLogRepository entries;
    private final UserDirectory users;

    AuditLogQueries(AccessControl access, AuditLogRepository entries, UserDirectory users) {
        this.access = access;
        this.entries = entries;
        this.users = users;
    }

    /**
     * @param actions only these actions, by their name in the catalog ({@code member.removed}); empty for all
     * @param actorId only what this user did, as a UUID; null for anyone
     * @param from inclusive; null for no lower bound
     * @param to exclusive; null for no upper bound
     * @throws io.github.ricardoord.opswatch.shared.error.ResourceNotFoundException if the user is not a member of the
     *     organization, or it is deleted (404)
     * @throws io.github.ricardoord.opswatch.shared.error.PermissionDeniedException if the user's role lacks
     *     {@code AUDIT_READ} (403)
     * @throws InvalidParameterException if an action is not in the catalog, {@code actorId} is not a UUID or
     *     {@code from} or {@code to} is outside years 1 to 9999, or {@code from} is not before {@code to} (400)
     */
    @Transactional(readOnly = true)
    public CursorPage<AuditLogItem> entriesOf(
            UUID userId,
            UUID organizationId,
            Collection<String> actions,
            @Nullable String actorId,
            @Nullable Instant from,
            @Nullable Instant to,
            KeysetQuery page) {
        access.require(userId, organizationId, Permission.AUDIT_READ);
        Set<AuditAction> wanted = actions(actions);
        UUID actor = actor(actorId);
        checkInRange("from", from);
        checkInRange("to", to);
        if (from != null && to != null && !from.isBefore(to)) {
            throw new InvalidParameterException("'from' must be before 'to'.");
        }
        List<AuditLogEntry> rows =
                entries.findPage(organizationId, wanted, actor, from, to, page.after(), page.rowsToFetch());
        // The people of the whole page, by name, in one query
        Set<UUID> people = new HashSet<>();
        for (AuditLogEntry row : rows) {
            if (row.actorUserId() != null) {
                people.add(row.actorUserId());
            }
        }
        Map<UUID, UserSummary> named = people.isEmpty() ? Map.of() : users.findAllById(people);
        return CursorPage.ofKeyset(
                rows.stream().map(row -> item(row, named)).toList(), page.limit(), AuditLogItem::keyset);
    }

    private static AuditLogItem item(AuditLogEntry row, Map<UUID, UserSummary> named) {
        UUID actor = row.actorUserId();
        UserSummary user = actor == null ? null : named.get(actor);
        return new AuditLogItem(
                row.id(),
                row.occurredAt(),
                row.action(),
                actor == null ? null : new AuditLogItem.Actor(actor, user == null ? null : user.displayName()),
                row.targetId(),
                row.details(),
                row.requestId());
    }

    /**
     * Years 1 to 9999 cover any real search. Further out, {@code OffsetDateTime} or PostgreSQL's {@code timestamptz}
     * gives up and the answer would be a 500, not a 400.
     */
    private static void checkInRange(String name, @Nullable Instant instant) {
        if (instant != null && (instant.isBefore(EARLIEST) || instant.isAfter(LATEST))) {
            throw new InvalidParameterException("'" + name + "' must be between " + EARLIEST + " and " + LATEST + ".");
        }
    }

    private static Set<AuditAction> actions(Collection<String> names) {
        Set<AuditAction> actions = EnumSet.noneOf(AuditAction.class);
        for (String name : names) {
            actions.add(AuditAction.of(name.strip())
                    .orElseThrow(() -> new InvalidParameterException("'action' must be one of: " + ACTIONS + ".")));
        }
        return actions;
    }

    private static @Nullable UUID actor(@Nullable String actorId) {
        if (actorId == null) {
            return null;
        }
        String value = actorId.strip();
        try {
            // fromString also takes shortened forms
            if (value.length() == 36) {
                return UUID.fromString(value);
            }
        } catch (IllegalArgumentException ex) {
            // Reported below, like one of the wrong length
        }
        throw new InvalidParameterException("'actorId' must be a UUID.");
    }
}
