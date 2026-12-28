package io.github.ricardoord.opswatch.identity.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestMailServer;
import java.util.Locale;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * {@code POST /api/v1/auth/register} with registration closed by the operator (OW-061, R-09), through the real security
 * chain against PostgreSQL. The switch is one row of a database that every test shares: whatever a test does to it,
 * {@link #reopen} leaves it open and with its row, also when the test fails.
 */
@IntegrationTest
class RegistrationClosedApiIT {

    private static final String PASSWORD = "correct horse battery";
    // From common-passwords.txt
    private static final String COMMON_PASSWORD = "qwertyqwerty";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    /** The same spy as {@code RegistrationApiIT}: the context is shared. Registering closed must not even hash. */
    @MockitoSpyBean
    private PasswordEncoder passwordEncoder;

    @AfterEach
    void reopen() {
        jdbc.update("INSERT INTO registration_settings (registration_open) VALUES (true) ON CONFLICT (id) DO NOTHING");
        jdbc.update("UPDATE registration_settings SET registration_open = true");
    }

    @Test
    void isOpenAfterTheMigration() {
        assertThat(jdbc.queryForObject("SELECT registration_open FROM registration_settings", Boolean.class))
                .isTrue();
        assertThat(register(uniqueEmail(), PASSWORD)).hasStatus(202);
    }

    /** T-06: the 403 is decided before looking at the email, so it is the same with an account and without one. */
    @Test
    void answersTheSame403ForANewEmailAndForARegisteredOne() {
        String registered = uniqueEmail();
        assertThat(register(registered, PASSWORD)).hasStatus(202);
        close();

        MvcTestResult forARegisteredOne = register(registered, PASSWORD);
        MvcTestResult forANewOne = register(uniqueEmail(), PASSWORD);

        assertThat(forARegisteredOne).hasStatus(403);
        assertThat(forARegisteredOne).bodyJson().extractingPath("$.code").isEqualTo("registration-closed");
        assertThat(forARegisteredOne).bodyJson().extractingPath("$.detail").isEqualTo("Registration is closed.");
        assertThat(forARegisteredOne.getResponse().getContentType())
                .isEqualTo(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        assertThat(body(forARegisteredOne)).isEqualTo(body(forANewOne));
        // The database is shared: only the account of this test can be counted
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, registered))
                .isOne();
    }

    @Test
    void createsNoAccountAndSendsNoEmail() {
        String email = uniqueEmail();
        close();

        assertThat(register(email, PASSWORD)).hasStatus(403);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, email))
                .isZero();
        assertThat(TestMailServer.messagesTo(email)).isEmpty();
    }

    @Test
    void aRegisteredEmailGetsNoWarningEither() {
        String registered = uniqueEmail();
        assertThat(register(registered, PASSWORD)).hasStatus(202);
        close();

        assertThat(register(registered, PASSWORD)).hasStatus(403);

        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM registration_notices WHERE user_id = (SELECT id FROM users WHERE email = ?)",
                        Integer.class,
                        registered))
                .isZero();
    }

    /** Before the password: a common one changes nothing, and nothing is hashed. */
    @Test
    void aCommonPasswordDoesNotChangeTheAnswerAndNothingIsHashed() {
        close();
        clearInvocations(passwordEncoder);

        MvcTestResult withACommonPassword = register(uniqueEmail(), COMMON_PASSWORD);
        MvcTestResult withAnotherOne = register(uniqueEmail(), PASSWORD);

        assertThat(withACommonPassword).hasStatus(403);
        assertThat(body(withACommonPassword)).isEqualTo(body(withAnotherOne));
        verify(passwordEncoder, never()).encode(any());
    }

    /** The form is validated before the switch, as the rate limit is: nothing about the switch leaks to a bad request. */
    @Test
    void aMalformedRequestStillGets400() {
        close();

        assertThat(mvc.post()
                        .uri("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\": \"not-an-email\", \"displayName\": \"Ana\", \"password\": \"" + PASSWORD
                                + "\"}")
                        .exchange())
                .hasStatus(400);
    }

    @Test
    void withoutTheRowItCountsAsClosed() {
        jdbc.update("DELETE FROM registration_settings");

        assertThat(register(uniqueEmail(), PASSWORD)).hasStatus(403);
    }

    @Test
    void closingTakesEffectAtOnceAndReopeningOpensItAgain() {
        assertThat(register(uniqueEmail(), PASSWORD)).hasStatus(202);
        close();
        assertThat(register(uniqueEmail(), PASSWORD)).hasStatus(403);

        jdbc.update("UPDATE registration_settings SET registration_open = true");

        assertThat(register(uniqueEmail().toUpperCase(Locale.ROOT), PASSWORD)).hasStatus(202);
    }

    @Test
    void theOnlyRowThereCanBeIsTheFirst() {
        assertThatThrownBy(
                        () -> jdbc.update("INSERT INTO registration_settings (id, registration_open) VALUES (2, true)"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void isDocumentedInOpenApiWithItsError() {
        assertThat(mvc.get().uri("/v3/api-docs").exchange())
                .bodyJson()
                .extractingPath("$.paths['/api/v1/auth/register'].post.responses")
                .asMap()
                .containsKeys("202", "400", "403", "429");
    }

    private void close() {
        jdbc.update("UPDATE registration_settings SET registration_open = false");
    }

    /** Whatever the caller can read, except the id of its own request, which differs by design. */
    private static String body(MvcTestResult result) {
        try {
            return result.getResponse().getContentAsString().replaceAll("\"requestId\":\"[^\"]*\"", "");
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private MvcTestResult register(String email, String password) {
        return mvc.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "displayName": "Ana", "password": "%s"}
                        """.formatted(email, password))
                .exchange();
    }
}
