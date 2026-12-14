package io.github.ricardoord.opswatch.identity.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.github.ricardoord.opswatch.TestJwtKeys;
import io.github.ricardoord.opswatch.identity.TestAccounts;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.shared.time.MutableClock;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Duration;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * The general limit of the API (300 requests per minute and user, OW-041) through the real server. Its context is the
 * one of {@link RateLimitServerTest}, shared with {@code AuthRateLimitIT}; the clock only moves when a test says so.
 */
@RateLimitServerTest
class ApiRateLimitIT {

    private static final String PASSWORD = "correct horse battery";
    private static final int LIMIT = 300;
    private static final HttpClient CLIENT = HttpClient.newHttpClient();

    @LocalServerPort
    private int port;

    @Autowired
    private MutableClock clock;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    @BeforeEach
    void everyBucketIsFullAgain() {
        clock.advance(Duration.ofDays(1));
    }

    @Test
    void the301stRequestOfAUserInAMinuteIsRejectedWithRetryAfter() throws Exception {
        String token = signedIn();

        for (int i = 0; i < LIMIT; i++) {
            assertThat(me(token).statusCode()).isEqualTo(200);
        }

        assertRateLimited(me(token));
    }

    @Test
    void anotherUserKeepsHisOwnQuota() throws Exception {
        String exhausted = signedIn();
        String other = signedIn();
        for (int i = 0; i < LIMIT; i++) {
            assertThat(me(exhausted).statusCode()).isEqualTo(200);
        }
        assertRateLimited(me(exhausted));

        assertThat(me(other).statusCode()).isEqualTo(200);
    }

    @Test
    void aTokenRefillsEvery200Milliseconds() throws Exception {
        String token = signedIn();
        for (int i = 0; i < LIMIT; i++) {
            assertThat(me(token).statusCode()).isEqualTo(200);
        }
        assertRateLimited(me(token));

        clock.advance(Duration.ofMillis(200));

        assertThat(me(token).statusCode()).isEqualTo(200);
        assertRateLimited(me(token));
    }

    @Test
    void everyRequestOfTheUserCountsWhateverItsOutcome() throws Exception {
        String token = signedIn();
        for (int i = 0; i < LIMIT / 2; i++) {
            assertThat(me(token).statusCode()).isEqualTo(200);
        }
        for (int i = 0; i < LIMIT / 2; i++) {
            // No controller handles it: the filter runs before routing
            assertThat(get("/api/v1/not-declared", token).statusCode()).isIn(403, 404);
        }

        assertRateLimited(me(token));
    }

    @Test
    void requestsWithoutATokenDoNotSpendTheQuotaOfAnyUser() throws Exception {
        String token = signedIn();
        for (int i = 0; i < LIMIT - 1; i++) {
            assertThat(me(token).statusCode()).isEqualTo(200);
        }

        // Public route and protected route, both without a token (the refresh limit is 30 per minute)
        for (int i = 0; i < 10; i++) {
            assertThat(refreshWithoutCookie().statusCode()).isEqualTo(401);
            assertThat(get("/api/v1/me", null).statusCode()).isEqualTo(401);
        }

        assertThat(me(token).statusCode()).isEqualTo(200);
        assertRateLimited(me(token));
    }

    private static void assertRateLimited(HttpResponse<String> response) {
        assertThat(response.statusCode()).isEqualTo(429);
        // A token every 200 ms, rounded up to a whole second
        assertThat(response.headers().firstValue(HttpHeaders.RETRY_AFTER)).hasValue("1");
        assertThat(response.headers().firstValue(HttpHeaders.CONTENT_TYPE))
                .hasValue(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        assertThat(JsonPath.<String>read(response.body(), "$.code")).isEqualTo("rate-limited");
    }

    /** A verified account and its access token, without going through the login limits. */
    private String signedIn() throws IOException, InterruptedException {
        String email = uniqueEmail();
        String body = "{\"email\": \"%s\", \"displayName\": \"Ana\", \"password\": \"%s\"}".formatted(email, PASSWORD);
        HttpRequest register = HttpRequest.newBuilder(uri("/api/v1/auth/register"))
                .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                .POST(BodyPublishers.ofString(body))
                .build();
        assertThat(CLIENT.send(register, BodyHandlers.ofString()).statusCode()).isEqualTo(202);
        UUID userId = TestAccounts.verify(jdbc, email);
        return tokens.issue(userId).value();
    }

    private HttpResponse<String> me(String token) throws IOException, InterruptedException {
        return get("/api/v1/me", token);
    }

    private HttpResponse<String> get(String path, @Nullable String token) throws IOException, InterruptedException {
        HttpRequest.Builder request = HttpRequest.newBuilder(uri(path)).GET();
        if (token != null) {
            request.header(HttpHeaders.AUTHORIZATION, "Bearer " + token);
        }
        return CLIENT.send(request.build(), BodyHandlers.ofString());
    }

    private HttpResponse<String> refreshWithoutCookie() throws IOException, InterruptedException {
        HttpRequest request = HttpRequest.newBuilder(uri("/api/v1/auth/refresh"))
                .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                .header(HttpHeaders.ORIGIN, TestJwtKeys.ISSUER)
                .POST(BodyPublishers.ofString("{}"))
                .build();
        return CLIENT.send(request, BodyHandlers.ofString());
    }

    /** To 127.0.0.1 and not localhost, which could resolve to ::1. */
    private URI uri(String path) {
        return URI.create("http://127.0.0.1:" + port + path);
    }
}
