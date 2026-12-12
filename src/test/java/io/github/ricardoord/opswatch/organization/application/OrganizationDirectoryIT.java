package io.github.ricardoord.opswatch.organization.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.organization.OrganizationDirectory;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** What other modules ask of the organization directory, against PostgreSQL. */
@IntegrationTest
class OrganizationDirectoryIT {

    @Autowired
    private OrganizationDirectory directory;

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void onlyTheMembersWithAnActiveVerifiedAccountCount() {
        UUID org = organization("CharityLink");
        String verified = uniqueEmail();
        String verifiedViewer = uniqueEmail();
        member(org, user(verified, true, "ACTIVE"), "OWNER");
        member(org, user(verifiedViewer, true, "ACTIVE"), "VIEWER");
        member(org, user(uniqueEmail(), false, "ACTIVE"), "MEMBER");
        member(org, user(uniqueEmail(), true, "DISABLED"), "ADMIN");
        user(uniqueEmail(), true, "ACTIVE");

        assertThat(directory.verifiedMemberEmails(org)).containsExactlyInAnyOrder(verified, verifiedViewer);
    }

    @Test
    void aVerifiedUserThatIsNotAMemberOfThisOrganizationDoesNotCount() {
        UUID org = organization("CharityLink");
        UUID other = organization("Other");
        String outsider = uniqueEmail();
        member(other, user(outsider, true, "ACTIVE"), "OWNER");

        assertThat(directory.verifiedMemberEmails(org)).isEmpty();
    }

    @Test
    void aDeletedOrUnknownOrganizationHasNoMembersAndNoName() {
        UUID org = organization("Gone");
        member(org, user(uniqueEmail(), true, "ACTIVE"), "OWNER");
        jdbc.update("UPDATE organizations SET deleted_at = now() WHERE id = ?", org);

        assertThat(directory.verifiedMemberEmails(org)).isEmpty();
        assertThat(directory.nameOf(org)).isEmpty();
        assertThat(directory.verifiedMemberEmails(UUID.randomUUID())).isEmpty();
        assertThat(directory.nameOf(UUID.randomUUID())).isEmpty();
    }

    @Test
    void anActiveOrganizationGivesItsName() {
        UUID org = organization("CharityLink");

        assertThat(directory.nameOf(org)).contains("CharityLink");
    }

    private UUID organization(String name) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO organizations (id, name, created_at, updated_at) VALUES (?, ?, now(), now())", id, name);
        return id;
    }

    private UUID user(String email, boolean verified, String status) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, email_verified_at, status, created_at, updated_at)
                VALUES (?, ?, 'Ana', '{bcrypt}not-a-real-hash', CASE WHEN ? THEN now() END, ?, now(), now())""", id, email, verified, status);
        return id;
    }

    private void member(UUID org, UUID user, String role) {
        jdbc.update("""
                INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", org, user, role);
    }
}
