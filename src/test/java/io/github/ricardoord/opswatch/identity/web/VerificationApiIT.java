package io.github.ricardoord.opswatch.identity.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.identity.application.AccountTokenPurpose;
import io.github.ricardoord.opswatch.identity.application.AccountTokens;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * {@code POST /api/v1/auth/verify-email} through the real security chain, against PostgreSQL. The tokens come from
 * {@link AccountTokens}, as the listener of the email will issue them (OW-037, F3).
 */
@IntegrationTest
@ExtendWith(OutputCaptureExtension.class)
class VerificationApiIT {

    private static final String PASSWORD = "correct horse battery";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccountTokens accountTokens;

    @Test
    void verifiesTheAccountAndFromThenOnItCanSignIn() throws Exception {
        String email = registeredUnverified();
        UUID userId = userId(email);
        String token = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        assertThat(login(email)).hasStatus(403);

        MvcTestResult result = verify(token);

        assertThat(result).hasStatus(204);
        assertThat(result.getResponse().getContentAsString()).isEmpty();
        assertThat(verifiedAt(userId)).isNotNull();
        assertThat(login(email)).hasStatus(200);
    }

    @Test
    void aTokenWorksOnlyOnce() {
        String email = registeredUnverified();
        String token = accountTokens.issue(userId(email), AccountTokenPurpose.VERIFY_EMAIL);
        assertThat(verify(token)).hasStatus(204);

        assertInvalidToken(verify(token));
    }

    @Test
    void anExpiredTokenIsRejectedAndTheAccountStaysUnverified() {
        String email = registeredUnverified();
        UUID userId = userId(email);
        String token = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        jdbc.update("UPDATE account_tokens SET expires_at = now() - interval '1 second' WHERE user_id = ?", userId);

        assertInvalidToken(verify(token));

        assertThat(verifiedAt(userId)).isNull();
    }

    @Test
    void aTokenReplacedByANewerOneIsRejectedAndTheNewerOneWorks() {
        String email = registeredUnverified();
        UUID userId = userId(email);
        String first = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        String second = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);

        assertInvalidToken(verify(first));
        assertThat(verifiedAt(userId)).isNull();
        assertThat(verify(second)).hasStatus(204);
        assertThat(verifiedAt(userId)).isNotNull();
    }

    @Test
    void rejectsMalformedUnknownAndOtherPurposeTokensWithTheSame400() throws Exception {
        String email = registeredUnverified();
        UUID userId = userId(email);
        String token = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        MvcTestResult unknown = verify("ovt_" + "A".repeat(43));
        String expected = withoutRequestId(unknown);

        for (String invalid : new String[] {
            "not-a-token", "ovt_", "ort_" + token.substring(4), token.substring(4), "ovt_" + "A".repeat(100)
        }) {
            MvcTestResult result = verify(invalid);
            assertInvalidToken(result);
            assertThat(withoutRequestId(result)).as(invalid).isEqualTo(expected);
        }
        assertInvalidToken(unknown);
        // None of those spent or replaced the real token
        assertThat(verify(token)).hasStatus(204);
    }

    @Test
    void verifyingAnAlreadyVerifiedAccountSucceedsAndKeepsTheFirstMoment() {
        String email = registeredUnverified();
        UUID userId = userId(email);
        assertThat(verify(accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL)))
                .hasStatus(204);
        Instant firstMoment = verifiedAt(userId);

        assertThat(verify(accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL)))
                .hasStatus(204);

        assertThat(verifiedAt(userId)).isEqualTo(firstMoment);
    }

    @Test
    void listsAMissingOrBlankTokenAsAValidationError() {
        for (String body : new String[] {"{}", "{\"token\": \"  \"}", "{\"token\": null}"}) {
            MvcTestResult result = post(body);

            assertThat(result).hasStatus(400).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
            assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
            assertThat(result)
                    .bodyJson()
                    .extractingPath("$.errors[*].field")
                    .asArray()
                    .contains("token");
        }
    }

    @Test
    void logsTheOutcomeWithoutTheTokenOrTheEmail(CapturedOutput output) {
        String email = registeredUnverified();
        String token = accountTokens.issue(userId(email), AccountTokenPurpose.VERIFY_EMAIL);
        String wrong = "ovt_" + "B".repeat(43);

        assertThat(verify(wrong)).hasStatus(400);
        assertThat(verify(token)).hasStatus(204);

        assertThat(output)
                .contains("Email verification failed")
                .contains("Email verified")
                .doesNotContain(token)
                .doesNotContain(wrong)
                .doesNotContain(email);
    }

    @Test
    void isDocumentedInOpenApiWithItsErrors() {
        MvcTestResult result = mvc.get().uri("/v3/api-docs").exchange();

        assertThat(result).hasStatus(200);
        assertThat(result)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/auth/verify-email'].post.responses")
                .asMap()
                .containsKeys("204", "400", "429");
        assertThat(result).bodyJson().doesNotHavePath("$.paths['/api/v1/auth/verify-email'].post.security");
    }

    private String registeredUnverified() {
        String email = uniqueEmail();
        MvcTestResult result = mvc.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "displayName": "Ana", "password": "%s"}
                        """.formatted(email, PASSWORD))
                .exchange();
        assertThat(result).hasStatus2xxSuccessful();
        return email;
    }

    private UUID userId(String email) {
        return jdbc.queryForObject("SELECT id FROM users WHERE email = ?", UUID.class, email);
    }

    private Instant verifiedAt(UUID userId) {
        return jdbc.queryForObject(
                "SELECT email_verified_at FROM users WHERE id = ?",
                (rs, i) ->
                        rs.getTimestamp(1) == null ? null : rs.getTimestamp(1).toInstant(),
                userId);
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

    private MvcTestResult verify(String token) {
        return post("{\"token\": \"%s\"}".formatted(token));
    }

    private MvcTestResult post(String body) {
        return mvc.post()
                .uri("/api/v1/auth/verify-email")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .exchange();
    }

    private static void assertInvalidToken(MvcTestResult result) {
        assertThat(result).hasStatus(400).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("invalid-token");
    }

    private static String withoutRequestId(MvcTestResult result) throws Exception {
        return result.getResponse().getContentAsString().replaceAll("\"requestId\":\"[^\"]*\"", "");
    }
}
