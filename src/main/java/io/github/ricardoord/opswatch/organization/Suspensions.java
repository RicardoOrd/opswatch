package io.github.ricardoord.opswatch.organization;

import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * The accounts that are disabled and the organizations left without any active {@code OWNER} (a deleted organization
 * is never listed). Whatever an account created, or anything in such an organization, is suspended: nobody active
 * answers for it.
 *
 * @param accounts the disabled accounts
 * @param organizations the organizations that have an {@code OWNER} but none of them is active
 */
public record Suspensions(Set<UUID> accounts, Set<UUID> organizations) {

    private static final Suspensions NONE = new Suspensions(Set.of(), Set.of());

    /** Immutable copies: a caller that keeps this record sees it as it was taken. */
    public Suspensions {
        accounts = Set.copyOf(accounts);
        organizations = Set.copyOf(organizations);
    }

    public static Suspensions none() {
        return NONE;
    }

    /** True when nothing is suspended, so there is nothing to look for. */
    public boolean isEmpty() {
        return accounts.isEmpty() && organizations.isEmpty();
    }

    /**
     * Whether a thing of this organization, created by this account, is suspended: its organization has no active owner,
     * or its creator is disabled.
     *
     * @param createdBy null when the creator is unknown (the account was deleted): only the organization counts
     */
    public boolean covers(UUID organizationId, @Nullable UUID createdBy) {
        return organizations.contains(organizationId) || (createdBy != null && accounts.contains(createdBy));
    }
}
