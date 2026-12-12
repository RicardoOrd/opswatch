package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.organization.OrganizationDirectory;
import io.github.ricardoord.opswatch.organization.domain.MembershipRepository;
import io.github.ricardoord.opswatch.organization.domain.Organization;
import io.github.ricardoord.opswatch.organization.domain.OrganizationRepository;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class DefaultOrganizationDirectory implements OrganizationDirectory {

    private final OrganizationRepository organizations;
    private final MembershipRepository memberships;
    private final UserDirectory users;

    DefaultOrganizationDirectory(
            OrganizationRepository organizations, MembershipRepository memberships, UserDirectory users) {
        this.organizations = organizations;
        this.memberships = memberships;
        this.users = users;
    }

    /** Two queries, whatever the number of members: their ids, and then their emails together. */
    @Override
    @Transactional(readOnly = true)
    public Set<String> verifiedMemberEmails(UUID organizationId) {
        return Set.copyOf(users.verifiedEmailsOf(memberships.findUserIdsOfActive(organizationId))
                .values());
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<String> nameOf(UUID organizationId) {
        return organizations.findByIdAndDeletedAtIsNull(organizationId).map(Organization::name);
    }
}
