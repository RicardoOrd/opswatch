package io.github.ricardoord.opswatch.identity.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestEmails;
import jakarta.mail.Address;
import jakarta.mail.internet.MimeMessage;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.logging.LogLevel;
import org.springframework.boot.logging.LoggingSystem;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * {@code POST /api/v1/auth/register} through the real security chain, against PostgreSQL, with the emails read from
 * {@link TestMailServer}. The registration answers {@code 202} with nothing else whether the email is new or not
 * (OW-037, T-06).
 */
@IntegrationTest
@ExtendWith(OutputCaptureExtension.class)
class RegistrationApiIT {

    private static final String PASSWORD = "correct horse battery";
    /** The first message of each test class waits for the SMTP session: seconds, on a slow machine. */
    private static final Duration EMAIL_WAIT = Duration.ofSeconds(60);
    // From common-passwords.txt
    private static final String COMMON_PASSWORD = "qwertyqwerty";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private LoggingSystem loggingSystem;

    /** Spies on the real encoder: the registration has to hash the password whether the email exists or not. */
    @MockitoSpyBean
    private PasswordEncoder passwordEncoder;

    @Test
    void answersAcceptedWithNoBodyAndNoLocation() {
        MvcTestResult result = register(uniqueEmail(), "Ana", PASSWORD);

        assertThat(result).hasStatus(202);
        assertThat(result).headers().doesNotContainHeader(HttpHeaders.LOCATION);
        assertThat(result.getResponse().getContentAsByteArray()).isEmpty();
    }

    @Test
    void createsAnActiveAccountThatIsNotVerifiedYet() {
        String email = uniqueEmail();

        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);

        Map<String, Object> user =
                jdbc.queryForMap("SELECT display_name, status, email_verified_at FROM users WHERE email = ?", email);
        assertThat(user).containsEntry("display_name", "Ana").containsEntry("status", "ACTIVE");
        assertThat(user.get("email_verified_at")).isNull();
    }

    @Test
    void storesTheHashWithItsAlgorithmPrefixAndNeverThePassword() {
        String email = uniqueEmail();

        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);

        String hash = jdbc.queryForObject("SELECT password_hash FROM users WHERE email = ?", String.class, email);
        assertThat(hash).startsWith("{bcrypt}$2").doesNotContain(PASSWORD);
    }

    @Test
    void storesTheEmailNormalized() {
        String email = uniqueEmail();

        MvcTestResult result = register("  " + email.toUpperCase(Locale.ROOT) + " ", "Ana", PASSWORD);

        assertThat(result).hasStatus(202);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, email))
                .isOne();
    }

    /** The point of the endpoint: nobody can tell from the answer whether an email has an account (T-06). */
    @Test
    void answersTheSameForANewEmailAndForARegisteredOneWhateverItsCase() throws Exception {
        String email = uniqueEmail();

        MvcTestResult forANewEmail = register(email, "Ana", PASSWORD);
        MvcTestResult forARegisteredOne = register(email.toUpperCase(Locale.ROOT), "Otra Ana", PASSWORD);

        assertThat(forANewEmail).hasStatus(202);
        assertThat(forARegisteredOne).hasStatus(202);
        assertThat(headersOf(forARegisteredOne)).isEqualTo(headersOf(forANewEmail));
        assertThat(forARegisteredOne.getResponse().getContentAsString())
                .isEqualTo(forANewEmail.getResponse().getContentAsString())
                .isEmpty();
    }

    @Test
    void aRegisteredEmailKeepsItsAccountAndItsPasswordUntouched() {
        String email = uniqueEmail();
        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);
        String hash = jdbc.queryForObject("SELECT password_hash FROM users WHERE email = ?", String.class, email);

        assertThat(register(email, "Someone else", "another long passphrase")).hasStatus(202);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, email))
                .isOne();
        Map<String, Object> user =
                jdbc.queryForMap("SELECT display_name, password_hash FROM users WHERE email = ?", email);
        assertThat(user).containsEntry("display_name", "Ana").containsEntry("password_hash", hash);
    }

    /** The two paths cost the same: a request for a registered email does not skip the bcrypt (T-06, by time). */
    @Test
    void hashesThePasswordWhetherTheEmailIsNewOrRegistered() {
        String email = uniqueEmail();
        String anotherPassword = "another long passphrase";

        clearInvocations(passwordEncoder);
        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);
        verify(passwordEncoder, times(1)).encode(PASSWORD);

        clearInvocations(passwordEncoder);
        assertThat(register(email, "Ana", anotherPassword)).hasStatus(202);
        verify(passwordEncoder, times(1)).encode(anotherPassword);
    }

    @Test
    void takesAboutAsLongForARegisteredEmailAsForANewOne() {
        String registered = uniqueEmail();
        assertThat(register(registered, "Ana", PASSWORD)).hasStatus(202);
        register(uniqueEmail(), "Ana", PASSWORD);
        List<Long> forNewEmails = new ArrayList<>();
        List<Long> forRegisteredOnes = new ArrayList<>();

        for (int i = 0; i < 15; i++) {
            forNewEmails.add(timeToRegister(uniqueEmail()));
            forRegisteredOnes.add(timeToRegister(registered));
        }

        long difference = Math.abs(median(forNewEmails) - median(forRegisteredOnes));
        assertThat(Duration.ofNanos(difference)).isLessThan(Duration.ofMillis(50));
    }

    @Test
    void verifiesTheEmailWithTheTokenOfTheMessageAndThenTheAccountSignsIn() throws Exception {
        String email = uniqueEmail();
        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);
        // The right password of an account that has not verified its email: no session yet
        assertThat(login(email)).hasStatus(403);

        MimeMessage message = TestMailServer.awaitMessageTo(email, EMAIL_WAIT);
        String token = TestEmails.verificationToken(message);
        assertThat(verifyEmail(token)).hasStatus(204);

        assertThat(login(email)).hasStatus(200);
        assertThat(verifyEmail(token)).hasStatus(400);
    }

    @Test
    void theVerificationEmailGoesOnlyToTheRegisteredAddressAndExplainsTheToken() throws Exception {
        String email = uniqueEmail();
        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);

        MimeMessage message = TestMailServer.awaitMessageTo(email, EMAIL_WAIT);

        assertThat(recipients(message)).containsExactly(email);
        assertThat(TestEmails.subject(message)).isEqualTo("Verify your OpsWatch email address");
        String text = TestEmails.text(message);
        assertThat(text).contains("Hello Ana,").contains("POST /api/v1/auth/verify-email");
        // The test profile sets no opswatch.web.base-url: no link, only the token and how to use it
        assertThat(text).doesNotContain("http").doesNotContain("#token=");
        assertThat(TestEmails.html(message)).doesNotContain("href=\"http");
    }

    @Test
    void aRegisteredEmailGetsOneWarningAnHourWhoeverTriesAndNobodyElseGetsAnything() throws Exception {
        String email = uniqueEmail();
        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);
        TestMailServer.awaitMessageTo(email, EMAIL_WAIT);

        assertThat(register(email, "Someone", PASSWORD)).hasStatus(202);
        assertThat(register(email.toUpperCase(Locale.ROOT), "Someone else", PASSWORD))
                .hasStatus(202);

        Awaitility.await()
                .atMost(EMAIL_WAIT)
                .until(() -> TestMailServer.messagesTo(email).size() == 2);
        // Nothing else follows the first warning: the second attempt, a moment later, is inside the hour
        Awaitility.await()
                .during(Duration.ofSeconds(2))
                .atMost(Duration.ofSeconds(10))
                .untilAsserted(
                        () -> assertThat(TestMailServer.messagesTo(email)).hasSize(2));
        List<MimeMessage> messages = TestMailServer.messagesTo(email);
        assertThat(messages.stream().map(TestEmails::subject))
                .containsExactlyInAnyOrder(
                        "Verify your OpsWatch email address",
                        "Someone tried to register with your OpsWatch email address");
        MimeMessage warning = messages.stream()
                .filter(message -> TestEmails.subject(message).startsWith("Someone"))
                .findFirst()
                .orElseThrow();
        assertThat(recipients(warning)).containsExactly(email);
        // The warning carries no token and no way to take over the account, and says nothing of the other password. It
        // explains the way out of an account that was never verified: asking for a reset, which needs no token here
        assertThat(TestEmails.text(warning))
                .contains("sign in with your account")
                .contains("POST /api/v1/auth/password-reset")
                .doesNotContain("ovt_")
                .doesNotContain("ort_")
                .doesNotContain(PASSWORD);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM account_tokens WHERE user_id = (SELECT id FROM users WHERE email = ?)",
                        Integer.class,
                        email))
                .isOne();
    }

    @Test
    void aWarningIsDueAgainOnceTheHourHasPassed() throws Exception {
        String email = uniqueEmail();
        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);
        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);
        Awaitility.await()
                .atMost(EMAIL_WAIT)
                .until(() -> TestMailServer.messagesTo(email).size() == 2);

        jdbc.update(
                "UPDATE registration_notices SET notified_at = now() - interval '61 minutes' WHERE user_id = "
                        + "(SELECT id FROM users WHERE email = ?)",
                email);
        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);

        Awaitility.await()
                .atMost(EMAIL_WAIT)
                .until(() -> TestMailServer.messagesTo(email).size() == 3);
    }

    @Test
    void whatTheUserTypedNeverBecomesMarkupInTheEmail() throws Exception {
        String email = uniqueEmail();
        String displayName = "<img src=x onerror=alert(1)><b>Ana</b>";

        assertThat(register(email, displayName, PASSWORD)).hasStatus(202);

        MimeMessage message = TestMailServer.awaitMessageTo(email, EMAIL_WAIT);
        String html = TestEmails.html(message);
        assertThat(html)
                .contains("&lt;img src=x onerror=alert(1)&gt;&lt;b&gt;Ana&lt;/b&gt;")
                .doesNotContain("<img")
                .doesNotContain("<b>Ana");
        assertThat(TestEmails.subject(message)).doesNotContain("img").doesNotContain("Ana");
    }

    @Test
    void aLineBreakInTheDisplayNameIsRejectedBeforeItCanReachAnyHeader() {
        String email = uniqueEmail();

        // The JSON escapes are the line break itself: the validation sees a control character
        MvcTestResult result = post("""
                {"email": "%s", "displayName": "Ana\\r\\nBcc: evil@example.com", "password": "%s"}
                """.formatted(email, PASSWORD));

        assertThat(result).hasStatus(400);
        assertThat(result).bodyJson().extractingPath("$.errors[0].field").isEqualTo("displayName");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, email))
                .isZero();
        assertThat(TestMailServer.messagesTo(email)).isEmpty();
    }

    /** What the invariant of the design says: the clear token lives in memory and in the email, nowhere else. */
    @Test
    void theTokenOfTheEmailIsInNoColumnOfTheTablesAndNotInTheLogs(CapturedOutput output) throws Exception {
        String logger = "io.github.ricardoord.opswatch";
        loggingSystem.setLogLevel(logger, LogLevel.DEBUG);
        String token;
        try {
            String email = uniqueEmail();
            assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);
            token = TestEmails.verificationToken(TestMailServer.awaitMessageTo(email, EMAIL_WAIT));
            assertThat(verifyEmail(token)).hasStatus(204);
            // The listener completes its publication after sending: wait for it, so the archive is checked too
            Awaitility.await()
                    .atMost(EMAIL_WAIT)
                    .until(() -> jdbc.queryForObject(
                                    "SELECT count(*) FROM event_publication_archive WHERE serialized_event LIKE ?",
                                    Integer.class,
                                    "%"
                                            + jdbc.queryForObject(
                                                    "SELECT id::text FROM users WHERE email = ?", String.class, email)
                                            + "%")
                            > 0);
        } finally {
            loggingSystem.setLogLevel(logger, null);
        }

        for (String table : List.of("account_tokens", "event_publication", "event_publication_archive")) {
            assertThat(columnsHolding(table, token))
                    .as("columns of %s with the token", table)
                    .isEmpty();
        }
        assertThat(output).doesNotContain(token);
    }

    @Test
    void listsEveryInvalidFieldAtOnce() {
        MvcTestResult result = register("not-an-email", " ", "short");

        assertThat(result).hasStatus(400).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
        assertThat(result)
                .bodyJson()
                .extractingPath("$.errors[*].field")
                .asArray()
                .contains("email", "displayName", "password");
    }

    @Test
    void rejectsAPasswordLongerThan72Bytes() {
        String seventyThreeBytes = "é".repeat(36) + "a";

        MvcTestResult result = register(uniqueEmail(), "Ana", seventyThreeBytes);

        assertThat(result).hasStatus(400);
        assertThat(result).bodyJson().extractingPath("$.errors[0].field").isEqualTo("password");
        assertThat(result).bodyJson().extractingPath("$.errors[0].code").isEqualTo("password-policy");
    }

    @Test
    void acceptsAPasswordOfExactly72Bytes() {
        assertThat(register(uniqueEmail(), "Ana", "é".repeat(36))).hasStatus(202);
    }

    @Test
    void rejectsACommonPasswordWhateverItsCaseWithoutRepeatingIt() throws Exception {
        String email = uniqueEmail();
        for (String common : List.of(COMMON_PASSWORD, "QwertyQWERTY")) {
            MvcTestResult result = register(email, "Ana", common);

            assertThat(result).hasStatus(400).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
            assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
            assertThat(result).bodyJson().extractingPath("$.errors[0].field").isEqualTo("password");
            assertThat(result).bodyJson().extractingPath("$.errors[0].code").isEqualTo("common-password");
            assertThat(result.getResponse().getContentAsString()).doesNotContainIgnoringCase(COMMON_PASSWORD);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, email))
                .isZero();
    }

    @Test
    void rejectsACommonPasswordAlsoForAnEmailAlreadyRegistered() {
        String email = uniqueEmail();
        assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);

        MvcTestResult result = register(email, "Ana", COMMON_PASSWORD);

        // The same answer as for a new email: the password is checked before the account
        assertThat(result).hasStatus(400);
        assertThat(result).bodyJson().extractingPath("$.errors[0].code").isEqualTo("common-password");
    }

    @Test
    void acceptsARandomPasswordOfTwelveCharacters() {
        byte[] bytes = new byte[9];
        new SecureRandom().nextBytes(bytes);
        String random = Base64.getUrlEncoder().encodeToString(bytes);
        assertThat(random).hasSize(12);

        assertThat(register(uniqueEmail(), "Ana", random)).hasStatus(202);
    }

    @Test
    void rejectsDisplayNamesWithControlCharacters() {
        MvcTestResult result = register(uniqueEmail(), "Ana\u202Egnp.exe", PASSWORD);

        assertThat(result).hasStatus(400);
        assertThat(result).bodyJson().extractingPath("$.errors[0].field").isEqualTo("displayName");
    }

    @Test
    void rejectsUnknownPropertiesInsteadOfIgnoringThem() {
        String body = """
                {"email": "%s", "displayName": "Ana", "password": "%s", "status": "DISABLED"}
                """.formatted(uniqueEmail(), PASSWORD);

        MvcTestResult result = post(body);

        assertThat(result).hasStatus(400);
        assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("malformed-request");
    }

    @Test
    void logsNeitherThePasswordNorItsHash(CapturedOutput output) {
        String logger = "io.github.ricardoord.opswatch";
        loggingSystem.setLogLevel(logger, LogLevel.DEBUG);
        try {
            String email = uniqueEmail();
            assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);
            assertThat(register(email, "Ana", PASSWORD)).hasStatus(202);
            assertThat(register(uniqueEmail(), "Ana", "short")).hasStatus(400);
            assertThat(register(uniqueEmail(), "Ana", "QwertyQWERTY")).hasStatus(400);
        } finally {
            loggingSystem.setLogLevel(logger, null);
        }

        assertThat(output)
                .contains("Registration requested")
                .doesNotContain(PASSWORD)
                .doesNotContain("{bcrypt}")
                .doesNotContainIgnoringCase(COMMON_PASSWORD);
    }

    @Test
    void isDocumentedInOpenApiWithItsErrors() {
        MvcTestResult result = mvc.get().uri("/v3/api-docs").exchange();

        assertThat(result).hasStatus(200);
        assertThat(result)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/auth/register'].post.responses")
                .asMap()
                .containsKeys("202", "400", "429")
                .doesNotContainKeys("201", "409");
    }

    private long timeToRegister(String email) {
        long start = System.nanoTime();
        MvcTestResult result = register(email, "Ana", PASSWORD);
        long elapsed = System.nanoTime() - start;
        assertThat(result).hasStatus(202);
        return elapsed;
    }

    private static long median(List<Long> values) {
        List<Long> sorted = new ArrayList<>(values);
        Collections.sort(sorted);
        return sorted.get(sorted.size() / 2);
    }

    /** Header names in any case to their values, without the id that each request gets of its own. */
    private static Map<String, List<String>> headersOf(MvcTestResult result) {
        Map<String, List<String>> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (String name : result.getResponse().getHeaderNames()) {
            if (!name.equalsIgnoreCase("X-Request-Id")) {
                headers.put(name, result.getResponse().getHeaders(name));
            }
        }
        return headers;
    }

    private static List<String> recipients(MimeMessage message) throws Exception {
        Address[] all = message.getAllRecipients();
        return all == null
                ? List.of()
                : Arrays.stream(all).map(Address::toString).toList();
    }

    /** The columns of the table that hold the text, in clear, anywhere in their value: text, JSON and bytea alike. */
    private List<String> columnsHolding(String table, String value) {
        List<String> found = new ArrayList<>();
        List<Map<String, Object>> columns = jdbc.queryForList(
                "SELECT column_name, data_type FROM information_schema.columns "
                        + "WHERE table_schema = current_schema() AND table_name = ?",
                table);
        assertThat(columns).as("columns of %s", table).isNotEmpty();
        for (Map<String, Object> column : columns) {
            String name = (String) column.get("column_name");
            String condition = "bytea".equals(column.get("data_type"))
                    ? "position(convert_to(?::text, 'UTF8') in \"%s\") > 0".formatted(name)
                    : "strpos(\"%s\"::text, ?) > 0".formatted(name);
            Integer rows =
                    jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE " + condition, Integer.class, value);
            if (rows != null && rows > 0) {
                found.add(name);
            }
        }
        return found;
    }

    private MvcTestResult login(String email) {
        return mvc.post()
                .uri("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}
                        """.formatted(email, PASSWORD))
                .exchange();
    }

    private MvcTestResult verifyEmail(String token) {
        return mvc.post()
                .uri("/api/v1/auth/verify-email")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\": \"%s\"}".formatted(token))
                .exchange();
    }

    private MvcTestResult register(String email, String displayName, String password) {
        String body = """
                {"email": "%s", "displayName": "%s", "password": "%s"}
                """.formatted(email, displayName, password);
        return post(body);
    }

    private MvcTestResult post(String body) {
        return mvc.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .exchange();
    }
}
