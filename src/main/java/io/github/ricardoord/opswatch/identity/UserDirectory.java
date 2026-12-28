package io.github.ricardoord.opswatch.identity;

import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/** How other modules find users (docs/architecture/modules.md#identity). */
public interface UserDirectory {

    Optional<UserSummary> findById(UUID id);

    /** @param email as typed: case and surrounding spaces do not matter */
    Optional<UserSummary> findByEmail(String email);

    /** The users among {@code ids} that exist, by id. */
    Map<UUID, UserSummary> findAllById(Collection<UUID> ids);

    /**
     * The normalized email of the account, only if it is {@code ACTIVE} and has verified that email: whoever holds the
     * account controls the mailbox. Empty for an account that is unknown, disabled or unverified. For decisions that
     * rest on the email being theirs, such as accepting an invitation sent to it.
     */
    Optional<String> verifiedEmailOf(UUID id);

    /**
     * {@link #verifiedEmailOf} for several accounts at once, in one query: the normalized email by user id, only for the
     * ones that are {@code ACTIVE} and verified. Unknown, disabled and unverified accounts are left out.
     */
    Map<UUID, String> verifiedEmailsOf(Collection<UUID> ids);

    /**
     * The ids of every account whose status is {@code DISABLED}, in one query that loads no entity. Empty is the normal
     * case. For the modules that stop what a disabled account runs, such as monitors
     * (docs/architecture/modules.md#identity).
     */
    Set<UUID> disabledIds();
}
