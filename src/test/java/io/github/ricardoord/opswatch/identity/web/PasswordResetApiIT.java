package io.github.ricardoord.opswatch.identity.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.jayway.jsonpath.JsonPath;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestJwtKeys;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestAccounts;
import io.github.ricardoord.opswatch.identity.TestEmails;
import io.github.ricardoord.opswatch.identity.application.AccountTokenPurpose;
import io.github.ricardoord.opswatch.identity.application.AccountTokens;
import io.github.ricardoord.opswatch.identity.application.PasswordResetService;
import io.github.ricardoord.opswatch.identity.security.EmailHash;
import jakarta.mail.internet.MimeMessage;
import jakarta.servlet.http.Cookie;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * {@code POST /api/v1/auth/password-reset} and {@code /password-reset/confirm} through the real security chain,
 * against PostgreSQL, the real sessions and the emails of {@link TestMailServer} (OW-047). The flows that matter most
 * read the token from the email, as a person would; the tests of the state of a token (used, expired, replaced) take
 * it from {@link AccountTokens}, as the listener of the email does.
 *
 * <p>An account registered through the API gets a verification email too, even when the test then marks it as
 * verified: every email is read by subject, never the first one that arrived.
 */
@IntegrationTest
@ExtendWith(OutputCaptureExtension.class)
class PasswordResetApiIT {

    private static final String PASSWORD = "correct horse battery";
    private static final String NEW_PASSWORD = "another long passphrase";
    private static final String RESET_SUBJECT = "Reset your OpsWatch password";
    private static final String CHANGED_SUBJECT = "Your OpsWatch password was changed";
    private static final String COMMON_PASSWORD = "QwertyQWERTY";
    private static final String COOKIE = "opswatch_refresh";
    private static final Pattern COOKIE_VALUE = Pattern.compile(COOKIE + "=([^;]*)");
    private static final Duration EMAIL_WAIT = Duration.ofSeconds(60);
    private static final Duration QUIET = Duration.ofMillis(1500);

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccountTokens accountTokens;

    @Test
    void theRequestAnswersTheSameForARegisteredAndAnUnknownEmailAndOnlyTheRegisteredOneGetsTheEmail() throws Exception {
        String registered = verifiedAccount();
        String unknown = uniqueEmail();

        MvcTestResult forRegistered = requestReset(registered);
        MvcTestResult forUnknown = requestReset(unknown);
        MvcTestResult forRegisteredInOtherCase = requestReset("  " + registered.toUpperCase(Locale.ROOT) + " ");

        for (MvcTestResult result : List.of(forRegistered, forUnknown, forRegisteredInOtherCase)) {
            assertThat(result).hasStatus(202);
            assertThat(result.getResponse().getContentAsByteArray()).isEmpty();
            assertThat(headersOf(result)).isEqualTo(headersOf(forUnknown));
            assertThat(result.getResponse().getContentAsString())
                    .isEqualTo(forUnknown.getResponse().getContentAsString());
        }
        Awaitility.await()
                .atMost(EMAIL_WAIT)
                .until(() ->
                        !TestMailServer.messagesTo(registered, RESET_SUBJECT).isEmpty());
        Awaitility.await().during(QUIET).atMost(EMAIL_WAIT).untilAsserted(() -> {
            assertThat(TestMailServer.messagesTo(unknown)).isEmpty();
            // One email per request that reached the account: the second one replaced the token of the first
            assertThat(TestMailServer.messagesTo(registered, RESET_SUBJECT)).hasSizeBetween(1, 2);
        });
    }

    @Test
    void aDisabledAccountGetsNoEmailAndTheAnswerIsTheSame() {
        String email = verifiedAccount();
        jdbc.update("UPDATE users SET status = 'DISABLED' WHERE email = ?", email);

        MvcTestResult result = requestReset(email);

        assertThat(result).hasStatus(202);
        Awaitility.await()
                .during(QUIET)
                .atMost(EMAIL_WAIT)
                .untilAsserted(() -> assertThat(TestMailServer.messagesTo(email, RESET_SUBJECT))
                        .isEmpty());
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM account_tokens WHERE user_id = ? AND purpose = 'RESET_PASSWORD'",
                        Integer.class,
                        userId(email)))
                .isZero();
    }

    @Test
    void anAccountThatNeverVerifiedItsEmailGetsTheResetAndAfterwardsIsVerifiedAndCanSignIn() {
        String email = unverifiedAccount();
        UUID userId = userId(email);
        assertThat(login(email, PASSWORD)).hasStatus(403);

        assertThat(requestReset(email)).hasStatus(202);
        String token = awaitResetToken(email, 1);
        assertThat(confirm(token, NEW_PASSWORD)).hasStatus(204);

        assertThat(emailVerifiedAt(userId)).isNotNull();
        assertThat(login(email, NEW_PASSWORD)).hasStatus(200);
        // The password of whoever registered it is gone
        assertThat(login(email, PASSWORD)).hasStatus(401);
    }

    @Test
    void theTokenOfTheEmailChangesThePasswordOnceAndEndsEverySession() throws Exception {
        String email = verifiedAccount();
        MvcTestResult firstSession = login(email, PASSWORD);
        MvcTestResult secondSession = login(email, PASSWORD);
        String someoneElse = verifiedAccount();
        MvcTestResult otherSession = login(someoneElse, PASSWORD);
        String refreshToken = refreshToken(firstSession);
        assertThat(requestReset(email)).hasStatus(202);
        String token = awaitResetToken(email, 1);

        MvcTestResult result = confirm(token, NEW_PASSWORD);

        assertThat(result).hasStatus(204);
        assertThat(result.getResponse().getContentAsString()).isEmpty();
        assertThat(login(email, NEW_PASSWORD)).hasStatus(200);
        assertThat(login(email, PASSWORD)).hasStatus(401);
        assertThat(refresh(refreshToken)).hasStatus(401);
        assertThat(refresh(refreshToken(secondSession))).hasStatus(401);
        assertThat(refresh(refreshToken(otherSession))).hasStatus(200);
        // Once: the same token again
        assertInvalidToken(confirm(token, "yet another passphrase"));
        assertThat(login(email, NEW_PASSWORD)).hasStatus(200);
    }

    @Test
    void theResetWarnsTheOwnerThatThePasswordChangedWithoutAToken() {
        String email = verifiedAccount();
        assertThat(requestReset(email)).hasStatus(202);
        String token = awaitResetToken(email, 1);

        assertThat(confirm(token, NEW_PASSWORD)).hasStatus(204);

        Awaitility.await()
                .atMost(EMAIL_WAIT)
                .until(() -> !TestMailServer.messagesTo(email, CHANGED_SUBJECT).isEmpty());
        MimeMessage notice = TestMailServer.messagesTo(email, CHANGED_SUBJECT).getFirst();
        assertThat(TestEmails.text(notice))
                .contains("was changed")
                .doesNotContain("ort_")
                .doesNotContain("ovt_");
        assertThat(TestEmails.html(notice)).doesNotContain("ort_");
    }

    @Test
    void aTokenUsedAnExpiredOneAReplacedOneAndAMalformedOneAreAllTheSame400() throws Exception {
        String email = verifiedAccount();
        UUID userId = userId(email);
        String used = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
        assertThat(confirm(used, NEW_PASSWORD)).hasStatus(204);
        MvcTestResult unknown = confirm("ort_" + "A".repeat(43), NEW_PASSWORD);
        String expected = withoutRequestId(unknown);

        String expired = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
        // The same clock on both sides: not compared with now() of the database
        jdbc.update("UPDATE account_tokens SET expires_at = created_at WHERE user_id = ?", userId);
        String replaced = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
        String latest = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
        String verification = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);

        for (String invalid : new String[] {
            used,
            expired,
            replaced,
            "not-a-token",
            "ort_",
            "ort_" + "A".repeat(100),
            // Of another purpose, and without the prefix
            verification,
            "ovt_" + latest.substring(4),
            latest.substring(4)
        }) {
            MvcTestResult result = confirm(invalid, "yet another passphrase");
            assertInvalidToken(result);
            assertThat(withoutRequestId(result)).as(invalid).isEqualTo(expected);
        }
        assertInvalidToken(unknown);
        // None of those spent or replaced the real one, or changed the password
        assertThat(login(email, NEW_PASSWORD)).hasStatus(200);
        assertThat(confirm(latest, "the latest passphrase")).hasStatus(204);
        assertThat(login(email, "the latest passphrase")).hasStatus(200);
    }

    @Test
    void aSecondRequestReplacesTheTokenOfTheFirstEmail() {
        String email = verifiedAccount();
        assertThat(requestReset(email)).hasStatus(202);
        String first = awaitResetToken(email, 1);
        assertThat(requestReset(email)).hasStatus(202);
        String second = awaitResetToken(email, 2);

        assertThat(second).isNotEqualTo(first);
        assertInvalidToken(confirm(first, NEW_PASSWORD));
        assertThat(login(email, PASSWORD)).hasStatus(200);
        assertThat(confirm(second, NEW_PASSWORD)).hasStatus(204);
    }

    @Test
    void aResetThatSucceedsInvalidatesTheOtherUnusedResetTokens() {
        String email = verifiedAccount();
        UUID userId = userId(email);
        String token = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
        // A second one that issue() would have replaced: left by hand, as a race between two requests could
        String other = "ort_" + "O".repeat(43);
        jdbc.update("""
                INSERT INTO account_tokens (id, user_id, purpose, token_hash, created_at, expires_at)
                SELECT ?, user_id, purpose, sha256(convert_to(?, 'UTF8')), created_at, expires_at
                FROM account_tokens WHERE user_id = ? AND purpose = 'RESET_PASSWORD'""", UUID.randomUUID(), other, userId);

        assertThat(confirm(token, NEW_PASSWORD)).hasStatus(204);

        assertInvalidToken(confirm(other, "yet another passphrase"));
        assertThat(login(email, NEW_PASSWORD)).hasStatus(200);
    }

    @Test
    void aCommonPasswordIsRejectedWithoutSpendingTheToken() throws Exception {
        String email = verifiedAccount();
        String token = accountTokens.issue(userId(email), AccountTokenPurpose.RESET_PASSWORD);

        MvcTestResult result = confirm(token, COMMON_PASSWORD);

        assertThat(result).hasStatus(400).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
        assertThat(result).bodyJson().extractingPath("$.errors[0].field").isEqualTo("newPassword");
        assertThat(result).bodyJson().extractingPath("$.errors[0].code").isEqualTo("common-password");
        assertThat(result.getResponse().getContentAsString()).doesNotContainIgnoringCase(COMMON_PASSWORD);
        assertThat(login(email, PASSWORD)).hasStatus(200);
        // The same token still works
        assertThat(confirm(token, NEW_PASSWORD)).hasStatus(204);
        assertThat(login(email, NEW_PASSWORD)).hasStatus(200);
    }

    @Test
    void aPasswordThatBreaksThePolicyIsRejectedWithoutSpendingTheToken() {
        String email = verifiedAccount();
        String token = accountTokens.issue(userId(email), AccountTokenPurpose.RESET_PASSWORD);

        MvcTestResult result = confirm(token, "too short");

        assertThat(result).hasStatus(400);
        assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
        assertThat(result).bodyJson().extractingPath("$.errors[0].field").isEqualTo("newPassword");
        assertThat(result).bodyJson().extractingPath("$.errors[0].code").isEqualTo("password-policy");
        assertThat(confirm(token, NEW_PASSWORD)).hasStatus(204);
    }

    @Test
    void aDisabledAccountIsAnInvalidTokenAndTheTokenIsNotSpent() {
        String email = verifiedAccount();
        UUID userId = userId(email);
        String token = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
        jdbc.update("UPDATE users SET status = 'DISABLED' WHERE id = ?", userId);

        assertInvalidToken(confirm(token, NEW_PASSWORD));

        // The rollback left the token as it was, and the password too
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM account_tokens WHERE user_id = ? AND used_at IS NULL "
                                + "AND purpose = 'RESET_PASSWORD'",
                        Integer.class,
                        userId))
                .isOne();
        jdbc.update("UPDATE users SET status = 'ACTIVE' WHERE id = ?", userId);
        assertThat(login(email, PASSWORD)).hasStatus(200);
    }

    @Test
    void ofTwoSimultaneousConfirmationsWithTheSameTokenExactlyOneWins() throws Exception {
        String email = verifiedAccount();
        String token = accountTokens.issue(userId(email), AccountTokenPurpose.RESET_PASSWORD);
        CountDownLatch start = new CountDownLatch(1);

        List<Integer> statuses = new ArrayList<>();
        try (ExecutorService executor = Executors.newFixedThreadPool(2)) {
            List<Future<MvcTestResult>> outcomes = new ArrayList<>();
            for (String password : List.of(NEW_PASSWORD, "the other passphrase")) {
                outcomes.add(executor.submit(() -> {
                    start.await();
                    return confirm(token, password);
                }));
            }
            start.countDown();
            for (Future<MvcTestResult> outcome : outcomes) {
                MvcTestResult result = outcome.get(60, TimeUnit.SECONDS);
                statuses.add(result.getResponse().getStatus());
                if (result.getResponse().getStatus() == 400) {
                    assertInvalidToken(result);
                }
            }
        }

        assertThat(statuses).containsExactlyInAnyOrder(204, 400);
        // Exactly one of the two passwords is the current one
        int accepted = 0;
        for (String password : List.of(NEW_PASSWORD, "the other passphrase")) {
            if (login(email, password).getResponse().getStatus() == 200) {
                accepted++;
            }
        }
        assertThat(accepted).isOne();
    }

    @Test
    void thePasswordChangedNoticeAlsoComesFromTheChangeOfPasswordOfTheSignedInUser() throws Exception {
        String email = verifiedAccount();
        String accessToken = JsonPath.read(login(email, PASSWORD).getResponse().getContentAsString(), "$.accessToken");

        MvcTestResult result = mvc.post()
                .uri("/api/v1/me/password")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"currentPassword": "%s", "newPassword": "%s"}
                        """.formatted(PASSWORD, NEW_PASSWORD))
                .exchange();

        assertThat(result).hasStatus(204);
        Awaitility.await()
                .atMost(EMAIL_WAIT)
                .until(() -> !TestMailServer.messagesTo(email, CHANGED_SUBJECT).isEmpty());
        assertThat(TestEmails.text(
                        TestMailServer.messagesTo(email, CHANGED_SUBJECT).getFirst()))
                .doesNotContain("ort_");
    }

    @Test
    void aMissingOrMalformedEmailIsAValidationError() {
        for (String body : new String[] {"{}", "{\"email\": \" \"}", "{\"email\": \"not-an-email\"}"}) {
            MvcTestResult result = postRequest(body);

            assertThat(result).hasStatus(400).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
            assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
            assertThat(result)
                    .bodyJson()
                    .extractingPath("$.errors[*].field")
                    .asArray()
                    .contains("email");
        }
    }

    @Test
    void aMissingTokenOrPasswordIsAValidationErrorOnThatField() {
        String token = "ort_" + "A".repeat(43);
        Map<String, String> bodiesByField = Map.of(
                "token", "{\"newPassword\": \"%s\"}".formatted(NEW_PASSWORD),
                "newPassword", "{\"token\": \"%s\"}".formatted(token));

        bodiesByField.forEach((field, body) -> {
            MvcTestResult result = postConfirm(body);

            assertThat(result).hasStatus(400).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
            assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
            assertThat(result)
                    .bodyJson()
                    .extractingPath("$.errors[*].field")
                    .asArray()
                    .contains(field);
        });
        assertThat(postConfirm("{\"token\": \"  \", \"newPassword\": \"%s\"}".formatted(NEW_PASSWORD)))
                .hasStatus(400);
    }

    @Test
    void logsTheSecurityEventsWithTheEmailAsAHashAndWithoutTokensOrPasswords(CapturedOutput output) {
        String email = verifiedAccount();
        String wrong = "ort_" + "B".repeat(43);
        Logger logger = (Logger) LoggerFactory.getLogger(PasswordResetService.class);
        ListAppender<ILoggingEvent> events = new ListAppender<>();
        events.start();
        logger.addAppender(events);
        String token;
        try {
            assertThat(requestReset(email)).hasStatus(202);
            assertThat(requestReset(uniqueEmail())).hasStatus(202);
            token = awaitResetToken(email, 1);
            assertThat(confirm(wrong, NEW_PASSWORD)).hasStatus(400);
            assertThat(confirm(token, NEW_PASSWORD)).hasStatus(204);
        } finally {
            logger.detachAppender(events);
        }

        List<Map<String, Object>> logged = events.list.stream()
                .map(event -> {
                    Map<String, Object> pairs = new TreeMap<>();
                    event.getKeyValuePairs().forEach(pair -> pairs.put(pair.key, pair.value));
                    return pairs;
                })
                .toList();
        assertThat(logged)
                .anySatisfy(pairs -> {
                    assertThat(pairs).containsEntry("event.action", "auth.password.reset_requested");
                    assertThat(pairs).containsEntry("event.outcome", "requested");
                    assertThat(pairs).containsEntry("user.email.hash", EmailHash.of(email));
                    assertThat(pairs).containsKeys("user.id", "client.address");
                })
                .anySatisfy(pairs -> {
                    assertThat(pairs).containsEntry("event.action", "auth.password.reset_requested");
                    assertThat(pairs).containsEntry("event.outcome", "no-active-account");
                    assertThat(pairs).doesNotContainKey("user.id");
                })
                .anySatisfy(pairs -> {
                    assertThat(pairs).containsEntry("event.action", "auth.password.reset_failed");
                    assertThat(pairs).containsKey("client.address");
                })
                .anySatisfy(pairs -> {
                    assertThat(pairs).containsEntry("event.action", "auth.password.reset");
                    assertThat(pairs).containsEntry("user.email.hash", EmailHash.of(email));
                    assertThat(pairs).containsEntry("sessions.revoked", 0);
                    assertThat(pairs).containsKeys("user.id", "client.address");
                });
        assertThat(output.getAll())
                .contains("Password reset requested")
                .contains("Password reset failed")
                .doesNotContain(token)
                .doesNotContain(wrong)
                .doesNotContain(NEW_PASSWORD)
                .doesNotContain(email);
    }

    @Test
    void bothEndpointsAreDocumentedInOpenApiWithTheirErrorsAndWithoutSecurity() {
        MvcTestResult result = mvc.get().uri("/v3/api-docs").exchange();

        assertThat(result).hasStatus(200);
        assertThat(result)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/auth/password-reset'].post.responses")
                .asMap()
                .containsKeys("202", "400", "429");
        assertThat(result)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/auth/password-reset/confirm'].post.responses")
                .asMap()
                .containsKeys("204", "400", "429");
        assertThat(result).bodyJson().doesNotHavePath("$.paths['/api/v1/auth/password-reset'].post.security");
        assertThat(result).bodyJson().doesNotHavePath("$.paths['/api/v1/auth/password-reset/confirm'].post.security");
    }

    /** Registered through the API and marked as verified: it can sign in with {@link #PASSWORD}. */
    private String verifiedAccount() {
        String email = uniqueEmail();
        TestAccounts.registerVerified(mvc, jdbc, email, "Ana", PASSWORD);
        return email;
    }

    /** Registered through the API, as it stays until somebody follows the link of its verification email. */
    private String unverifiedAccount() {
        String email = uniqueEmail();
        MvcTestResult registration = mvc.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "displayName": "Ana", "password": "%s"}
                        """.formatted(email, PASSWORD))
                .exchange();
        assertThat(registration).hasStatus(202);
        TestMailServer.awaitMessageTo(email, EMAIL_WAIT);
        return email;
    }

    /** The token of the {@code count}-th reset email of the address, once it has arrived. */
    private static String awaitResetToken(String email, int count) {
        Awaitility.await()
                .atMost(EMAIL_WAIT)
                .until(() -> TestMailServer.messagesTo(email, RESET_SUBJECT).size() >= count);
        return TestEmails.resetToken(
                TestMailServer.messagesTo(email, RESET_SUBJECT).get(count - 1));
    }

    private UUID userId(String email) {
        return jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID.class, email);
    }

    private Object emailVerifiedAt(UUID userId) {
        return jdbc.queryForObject("SELECT email_verified_at FROM users WHERE id = ?", Object.class, userId);
    }

    private MvcTestResult requestReset(String email) {
        return postRequest("{\"email\": \"%s\"}".formatted(email));
    }

    private MvcTestResult postRequest(String body) {
        return mvc.post()
                .uri("/api/v1/auth/password-reset")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .exchange();
    }

    private MvcTestResult confirm(String token, String newPassword) {
        return postConfirm("{\"token\": \"%s\", \"newPassword\": \"%s\"}".formatted(token, newPassword));
    }

    private MvcTestResult postConfirm(String body) {
        return mvc.post()
                .uri("/api/v1/auth/password-reset/confirm")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .exchange();
    }

    private MvcTestResult login(String email, String password) {
        return mvc.post()
                .uri("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}
                        """.formatted(email, password))
                .exchange();
    }

    private MvcTestResult refresh(String refreshToken) {
        return mvc.post()
                .uri("/api/v1/auth/refresh")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.ORIGIN, TestJwtKeys.ISSUER)
                .cookie(new Cookie(COOKIE, refreshToken))
                .exchange();
    }

    private static String refreshToken(MvcTestResult login) {
        assertThat(login).hasStatus(200);
        String setCookie = login.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertThat(setCookie).isNotNull();
        Matcher matcher = COOKIE_VALUE.matcher(setCookie);
        assertThat(matcher.find()).isTrue();
        return matcher.group(1);
    }

    private static Map<String, List<String>> headersOf(MvcTestResult result) {
        Map<String, List<String>> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (String name : result.getResponse().getHeaderNames()) {
            if (!name.equalsIgnoreCase("X-Request-Id")) {
                headers.put(name, result.getResponse().getHeaders(name));
            }
        }
        return headers;
    }

    private static void assertInvalidToken(MvcTestResult result) {
        assertThat(result).hasStatus(400).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("invalid-token");
    }

    private static String withoutRequestId(MvcTestResult result) throws Exception {
        return result.getResponse().getContentAsString().replaceAll("\"requestId\":\"[^\"]*\"", "");
    }
}
