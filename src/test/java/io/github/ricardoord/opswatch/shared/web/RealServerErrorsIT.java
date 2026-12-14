package io.github.ricardoord.opswatch.shared.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.github.ricardoord.opswatch.identity.TestAccounts;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.identity.web.RateLimitServerTest;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * What Tomcat does with a request that MockMvc cannot send as a scanner does: a query parameter with no name, and a
 * direct request to {@code /error}. Its context is the one of {@link RateLimitServerTest}.
 */
@RateLimitServerTest
class RealServerErrorsIT {

    private static final String PASSWORD = "correct horse battery";
    private static final HttpClient CLIENT = HttpClient.newHttpClient();

    @LocalServerPort
    private int port;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    @Test
    void aQueryParameterWithoutANameIsNotAServerError() throws Exception {
        String token = signedIn();
        try (UnexpectedErrorLog log = new UnexpectedErrorLog()) {
            for (String query :
                    List.of("page=0&size=20&=", "page=0&=&sort=name%2Casc", "=&size=20&sort=name%2Casc", "=x", "=")) {
                HttpResponse<String> response = send("GET", "/api/v1/organizations?" + query, token);
                assertThat(response.statusCode()).as(query).isEqualTo(400);
                assertThat(JsonPath.<String>read(response.body(), "$.code"))
                        .as(query)
                        .isEqualTo("invalid-parameter");
            }
            assertThat(log.errors()).isEmpty();
        }
    }

    @Test
    void aDirectRequestToErrorIsA404ProblemLikeAnyUnknownRoute() throws Exception {
        String token = signedIn();
        HttpResponse<String> unknown = send("GET", "/api/v1/not-declared", token);
        try (UnexpectedErrorLog log = new UnexpectedErrorLog()) {
            for (String method : List.of("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD")) {
                for (String bearer : new String[] {token, null}) {
                    HttpResponse<String> response = send(method, "/error", bearer);
                    assertThat(response.statusCode()).as(method + " /error").isIn(404, 401);
                    if (!method.equals("HEAD")) {
                        assertThat(response.headers().firstValue(HttpHeaders.CONTENT_TYPE))
                                .hasValue(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
                        assertThat(response.body()).doesNotContain("Exception").doesNotContain("trace");
                    }
                    if (bearer != null) {
                        assertThat(response.statusCode()).isEqualTo(404);
                        if (!method.equals("HEAD")) {
                            assertThat(JsonPath.<String>read(response.body(), "$.code"))
                                    .isEqualTo(JsonPath.<String>read(unknown.body(), "$.code"));
                        }
                    }
                }
            }
            assertThat(log.errors()).isEmpty();
        }
    }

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

    private HttpResponse<String> send(String method, String path, String token)
            throws IOException, InterruptedException {
        HttpRequest.Builder request = HttpRequest.newBuilder(uri(path))
                .method(
                        method,
                        method.equals("GET") || method.equals("HEAD") || method.equals("DELETE")
                                ? BodyPublishers.noBody()
                                : BodyPublishers.ofString("{}"))
                .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE);
        if (token != null) {
            request.header(HttpHeaders.AUTHORIZATION, "Bearer " + token);
        }
        return CLIENT.send(request.build(), BodyHandlers.ofString());
    }

    /** To 127.0.0.1 and not localhost, which could resolve to ::1. */
    private URI uri(String path) {
        return URI.create("http://127.0.0.1:" + port + path);
    }
}
