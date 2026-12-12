package io.github.ricardoord.opswatch.organization;

import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * Questions about an organization for the modules that hang things on it. Authorization is not here: it is
 * {@link AccessControl}.
 */
public interface OrganizationDirectory {

    /**
     * The normalized emails of the members whose account is {@code ACTIVE} and has verified its email: whoever holds
     * the account controls the mailbox. Worked out every time, never kept, so that a member who leaves stops counting at
     * once. Empty if the organization does not exist or is deleted.
     */
    Set<String> verifiedMemberEmails(UUID organizationId);

    /** The name of the organization, only if it exists and is not deleted. */
    Optional<String> nameOf(UUID organizationId);
}
