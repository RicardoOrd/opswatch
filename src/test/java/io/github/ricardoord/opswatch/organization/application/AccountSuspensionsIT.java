package io.github.ricardoord.opswatch.organization.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.organization.AccountSuspensions;
import io.github.ricardoord.opswatch.organization.Suspensions;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Which organizations are left without an active owner (OW-061), against PostgreSQL. The database is shared and other
 * tests leave disabled accounts in it, so every case looks at the organizations and accounts it made, never at totals.
 */
@IntegrationTest
class AccountSuspensionsIT {

    @Autowired
    private AccountSuspensions accountSuspensions;

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void anOrganizationWhoseOnlyOwnerIsDisabledIsSuspended() {
        UUID org = organization();
        UUID owner = user("DISABLED");
        member(org, owner, "OWNER");

        Suspensions current = accountSuspensions.current();

        assertThat(current.organizations()).contains(org);
        assertThat(current.accounts()).contains(owner);
        assertThat(current.covers(org, null)).isTrue();
    }

    @Test
    void twoOwnersWithOneActiveKeepTheOrganizationAlive() {
        UUID org = organization();
        UUID disabled = user("DISABLED");
        member(org, disabled, "OWNER");
        member(org, user("ACTIVE"), "OWNER");

        Suspensions current = accountSuspensions.current();

        assertThat(current.accounts()).contains(disabled);
        assertThat(current.organizations()).doesNotContain(org);
        // What the disabled owner created is still suspended, wherever it is
        assertThat(current.covers(org, disabled)).isTrue();
    }

    @Test
    void anActiveAdminDoesNotKeepAnOrganizationWithoutOwnerAlive() {
        UUID org = organization();
        member(org, user("DISABLED"), "OWNER");
        member(org, user("ACTIVE"), "ADMIN");
        member(org, user("ACTIVE"), "MEMBER");

        assertThat(accountSuspensions.current().organizations()).contains(org);
    }

    @Test
    void aDeletedOrganizationIsNeverListed() {
        UUID org = organization();
        member(org, user("DISABLED"), "OWNER");
        jdbc.update("UPDATE organizations SET deleted_at = now() WHERE id = ?", org);

        assertThat(accountSuspensions.current().organizations()).doesNotContain(org);
    }

    @Test
    void anOrganizationOfActiveOwnersIsNotSuspendedWhateverTheRestOfTheBaseHas() {
        UUID org = organization();
        UUID owner = user("ACTIVE");
        member(org, owner, "OWNER");
        // A disabled account makes sure there is something to look for
        user("DISABLED");

        Suspensions current = accountSuspensions.current();

        assertThat(current.organizations()).doesNotContain(org);
        assertThat(current.accounts()).doesNotContain(owner);
        assertThat(current.covers(org, owner)).isFalse();
    }

    @Test
    void aReactivatedAccountLiftsTheSuspensionAtOnce() {
        UUID org = organization();
        UUID owner = user("DISABLED");
        member(org, owner, "OWNER");
        assertThat(accountSuspensions.current().organizations()).contains(org);

        jdbc.update("UPDATE users SET status = 'ACTIVE', version = version + 1 WHERE id = ?", owner);

        Suspensions current = accountSuspensions.current();
        assertThat(current.organizations()).doesNotContain(org);
        assertThat(current.accounts()).doesNotContain(owner);
    }

    private UUID organization() {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO organizations (id, name, created_at, updated_at) VALUES (?, 'CharityLink', now(), now())",
                id);
        return id;
    }

    private UUID user(String status) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, email_verified_at, status, created_at, updated_at)
                VALUES (?, ?, 'Ana', '{bcrypt}not-a-real-hash', now(), ?, now(), now())""", id, uniqueEmail(), status);
        return id;
    }

    private void member(UUID org, UUID user, String role) {
        jdbc.update("""
                INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", org, user, role);
    }
}
