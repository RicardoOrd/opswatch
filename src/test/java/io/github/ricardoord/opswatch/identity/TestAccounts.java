package io.github.ricardoord.opswatch.identity;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.identity.domain.User;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * Accounts that can sign in, for the tests that need a session: registered through the API, like a real user, and
 * marked as verified with SQL, as if they had followed the link of the email.
 *
 * <p>It does not read the body of the registration response, which carries nothing since OW-037: the id comes from
 * the database.
 */
public final class TestAccounts {

    private TestAccounts() {}

    /**
     * Registers the account and verifies its email.
     *
     * @return the id of the account
     */
    public static UUID registerVerified(
            MockMvcTester mvc, JdbcTemplate jdbc, String email, String displayName, String password) {
        MvcTestResult registration = mvc.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "displayName": "%s", "password": "%s"}
                        """.formatted(email, displayName, password))
                .exchange();
        assertThat(registration).hasStatus2xxSuccessful();
        return verify(jdbc, email);
    }

    /**
     * Marks the account of the email as verified.
     *
     * @return the id of the account
     */
    public static UUID verify(JdbcTemplate jdbc, String email) {
        String normalized = User.normalizeEmail(email);
        int updated = jdbc.update(
                "UPDATE users SET email_verified_at = now() WHERE email = ? AND email_verified_at IS NULL", normalized);
        assertThat(updated)
                .as("the account of %s was registered and not verified", normalized)
                .isOne();
        return jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID.class, normalized);
    }
}
