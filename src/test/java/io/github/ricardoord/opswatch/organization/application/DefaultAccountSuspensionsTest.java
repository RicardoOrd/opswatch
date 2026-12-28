package io.github.ricardoord.opswatch.organization.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.organization.Suspensions;
import io.github.ricardoord.opswatch.organization.domain.MembershipRepository;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DefaultAccountSuspensionsTest {

    private final UserDirectory users = mock(UserDirectory.class);
    private final MembershipRepository memberships = mock(MembershipRepository.class);
    private final DefaultAccountSuspensions suspensions = new DefaultAccountSuspensions(users, memberships);

    @Test
    void withoutDisabledAccountsItIsOneQueryAndTheMembershipsAreNotRead() {
        when(users.disabledIds()).thenReturn(Set.of());

        assertThat(suspensions.current().isEmpty()).isTrue();

        verify(users).disabledIds();
        verifyNoInteractions(memberships);
    }

    @Test
    void theDisabledAccountsGoToTheOrganizationsQueryAsOneArray() {
        UUID disabled = UUID.randomUUID();
        UUID orphan = UUID.randomUUID();
        when(users.disabledIds()).thenReturn(Set.of(disabled));
        when(memberships.findOrganizationsWithoutActiveOwner(any())).thenReturn(List.of(orphan));

        Suspensions current = suspensions.current();

        assertThat(current.accounts()).containsExactly(disabled);
        assertThat(current.organizations()).containsExactly(orphan);
        verify(memberships).findOrganizationsWithoutActiveOwner(new UUID[] {disabled});
    }
}
