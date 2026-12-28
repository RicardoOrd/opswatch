package io.github.ricardoord.opswatch.identity.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.aUser;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/** What other modules ask of the user directory, against PostgreSQL. */
@IntegrationTest
class DefaultUserDirectoryIT {

    @Autowired
    private UserDirectory directory;

    @Autowired
    private UserRepository users;

    @Test
    void aVerifiedActiveAccountGivesItsNormalizedEmail() {
        var user = users.save(
                aUser().withEmail("  Ana-Verified@Example.com ").verified().build());

        assertThat(directory.verifiedEmailOf(user.id())).contains("ana-verified@example.com");
    }

    @Test
    void anUnverifiedDisabledOrUnknownAccountGivesNothing() {
        var unverified = users.save(aUser().build());
        var disabled = users.save(aUser().verified().disabled().build());

        assertThat(directory.verifiedEmailOf(unverified.id())).isEmpty();
        assertThat(directory.verifiedEmailOf(disabled.id())).isEmpty();
        assertThat(directory.verifiedEmailOf(UUID.randomUUID())).isEmpty();
    }

    @Test
    void verifiedEmailsOfSeveralAccountsOnlyCountsTheActiveAndVerifiedOnes() {
        var verified =
                users.save(aUser().withEmail(" Luis@Example.com").verified().build());
        var another = users.save(aUser().verified().build());
        var unverified = users.save(aUser().build());
        var disabled = users.save(aUser().verified().disabled().build());

        assertThat(directory.verifiedEmailsOf(
                        List.of(verified.id(), another.id(), unverified.id(), disabled.id(), UUID.randomUUID())))
                .containsOnlyKeys(verified.id(), another.id())
                .containsEntry(verified.id(), "luis@example.com")
                .containsEntry(another.id(), another.email());
        assertThat(directory.verifiedEmailsOf(List.of())).isEmpty();
    }

    /** The base is shared and other tests leave disabled accounts in it: the ones made here are the ones to look for. */
    @Test
    void disabledIdsAreTheDisabledAccountsAndNoOther() {
        var disabled = users.save(aUser().verified().disabled().build());
        var unverifiedDisabled = users.save(aUser().disabled().build());
        var active = users.save(aUser().verified().build());

        assertThat(directory.disabledIds())
                .contains(disabled.id(), unverifiedDisabled.id())
                .doesNotContain(active.id());
    }
}
