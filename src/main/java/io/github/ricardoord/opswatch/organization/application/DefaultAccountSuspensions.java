package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.organization.AccountSuspensions;
import io.github.ricardoord.opswatch.organization.Suspensions;
import io.github.ricardoord.opswatch.organization.domain.MembershipRepository;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class DefaultAccountSuspensions implements AccountSuspensions {

    private final UserDirectory users;
    private final MembershipRepository memberships;

    DefaultAccountSuspensions(UserDirectory users, MembershipRepository memberships) {
        this.users = users;
        this.memberships = memberships;
    }

    /**
     * The disabled accounts first, and only if there are any, the organizations whose owners are all among them. The
     * ids go to the query as one array, however many accounts are disabled.
     */
    @Override
    @Transactional(readOnly = true)
    public Suspensions current() {
        Set<UUID> disabled = users.disabledIds();
        if (disabled.isEmpty()) {
            return Suspensions.none();
        }
        return new Suspensions(
                disabled, Set.copyOf(memberships.findOrganizationsWithoutActiveOwner(disabled.toArray(UUID[]::new))));
    }
}
