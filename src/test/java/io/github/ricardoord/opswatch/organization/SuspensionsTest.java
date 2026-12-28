package io.github.ricardoord.opswatch.organization;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SuspensionsTest {

    private static final UUID DISABLED = UUID.randomUUID();
    private static final UUID ORPHAN = UUID.randomUUID();
    private static final UUID OTHER = UUID.randomUUID();

    private final Suspensions suspensions = new Suspensions(Set.of(DISABLED), Set.of(ORPHAN));

    @Test
    void nothingSuspendedIsEmpty() {
        assertThat(Suspensions.none().isEmpty()).isTrue();
        assertThat(new Suspensions(Set.of(), Set.of()).isEmpty()).isTrue();
        assertThat(suspensions.isEmpty()).isFalse();
        assertThat(new Suspensions(Set.of(DISABLED), Set.of()).isEmpty()).isFalse();
        assertThat(new Suspensions(Set.of(), Set.of(ORPHAN)).isEmpty()).isFalse();
    }

    @Test
    void aThingIsCoveredByItsCreatorOrByItsOrganization() {
        assertThat(suspensions.covers(OTHER, DISABLED)).isTrue();
        assertThat(suspensions.covers(ORPHAN, OTHER)).isTrue();
        assertThat(suspensions.covers(ORPHAN, DISABLED)).isTrue();
        assertThat(suspensions.covers(OTHER, OTHER)).isFalse();
    }

    @Test
    void anUnknownCreatorLooksOnlyAtTheOrganization() {
        assertThat(suspensions.covers(ORPHAN, null)).isTrue();
        assertThat(suspensions.covers(OTHER, null)).isFalse();
    }

    @Test
    void keepsImmutableCopiesOfTheSets() {
        Set<UUID> accounts = new HashSet<>(Set.of(DISABLED));
        Set<UUID> organizations = new HashSet<>(Set.of(ORPHAN));
        Suspensions copied = new Suspensions(accounts, organizations);

        accounts.add(OTHER);
        organizations.add(OTHER);

        assertThat(copied.accounts()).containsExactly(DISABLED);
        assertThat(copied.organizations()).containsExactly(ORPHAN);
        assertThatThrownBy(() -> copied.accounts().add(OTHER)).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> copied.organizations().add(OTHER)).isInstanceOf(UnsupportedOperationException.class);
    }
}
