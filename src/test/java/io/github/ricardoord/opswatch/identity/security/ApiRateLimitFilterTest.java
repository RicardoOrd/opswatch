package io.github.ricardoord.opswatch.identity.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.shared.error.RateLimitExceededException;
import io.github.ricardoord.opswatch.shared.ratelimit.RateLimit;
import io.github.ricardoord.opswatch.shared.time.MutableClock;
import jakarta.servlet.ServletException;
import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.servlet.HandlerExceptionResolver;

class ApiRateLimitFilterTest {

    private static final String ADDRESS = "203.0.113.10";

    private final MutableClock clock = new MutableClock(Instant.parse("2026-12-14T10:00:00Z"));
    private final HandlerExceptionResolver resolver = mock(HandlerExceptionResolver.class);
    // 3 per minute: a token every 20 s
    private final ApiRateLimitFilter filter = new ApiRateLimitFilter(RateLimit.valueOf("3/1m"), clock, resolver);

    private final Logger logger = (Logger) LoggerFactory.getLogger(ApiRateLimitFilter.class);
    private final ListAppender<ILoggingEvent> events = new ListAppender<>();

    @BeforeEach
    void captureTheEvents() {
        events.start();
        logger.addAppender(events);
    }

    @AfterEach
    void cleanUp() {
        logger.detachAppender(events);
        SecurityContextHolder.clearContext();
    }

    @Test
    void countsEveryRequestAgainstTheSubOfTheToken() throws Exception {
        UUID user = UUID.randomUUID();
        for (int i = 0; i < 3; i++) {
            assertThat(request(jwt(user), "198.51.100." + i)).isTrue();
        }

        // The address does not matter: the key is the user
        assertThat(request(jwt(user), "198.51.100.200")).isFalse();
        // Another user from the same address has his own bucket
        assertThat(request(jwt(UUID.randomUUID()), "198.51.100.0")).isTrue();
    }

    @Test
    void rejectsThroughTheResolverWithTheTimeToTheNextToken() throws Exception {
        UUID user = UUID.randomUUID();
        for (int i = 0; i < 3; i++) {
            request(jwt(user), ADDRESS);
        }

        MockHttpServletRequest rejected = new MockHttpServletRequest("GET", "/api/v1/me");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();
        SecurityContextHolder.getContext().setAuthentication(jwt(user));
        filter.doFilter(rejected, response, chain);

        ArgumentCaptor<Exception> exception = ArgumentCaptor.forClass(Exception.class);
        verify(resolver).resolveException(any(), any(), isNull(), exception.capture());
        assertThat(exception.getValue())
                .isInstanceOfSatisfying(
                        RateLimitExceededException.class,
                        ex -> assertThat(ex.retryAfterSeconds()).isEqualTo(20));
        assertThat(chain.getRequest()).as("the chain does not go on").isNull();
    }

    @Test
    void aTokenRefillsGraduallyInsteadOfAllAtOnce() throws Exception {
        UUID user = UUID.randomUUID();
        for (int i = 0; i < 3; i++) {
            request(jwt(user), ADDRESS);
        }
        assertThat(request(jwt(user), ADDRESS)).isFalse();

        clock.advance(Duration.ofSeconds(20));

        assertThat(request(jwt(user), ADDRESS)).isTrue();
        assertThat(request(jwt(user), ADDRESS)).isFalse();
    }

    @Test
    void doesNotCountWithoutAuthentication() throws Exception {
        for (int i = 0; i < 20; i++) {
            assertThat(request(null, ADDRESS)).isTrue();
        }

        verify(resolver, never()).resolveException(any(), any(), any(), any());
    }

    @Test
    void doesNotCountAnAuthenticationThatIsNotAJwt() throws Exception {
        var basic = UsernamePasswordAuthenticationToken.authenticated(
                "ana", "n/a", AuthorityUtils.createAuthorityList("ROLE_USER"));
        for (int i = 0; i < 20; i++) {
            assertThat(request(basic, ADDRESS)).isTrue();
        }

        verify(resolver, never()).resolveException(any(), any(), any(), any());
    }

    @Test
    void logsOneSecurityEventPerBurstWithTheUserAndTheAddress() throws Exception {
        UUID user = UUID.randomUUID();
        for (int i = 0; i < 3; i++) {
            request(jwt(user), ADDRESS);
        }
        for (int i = 0; i < 5; i++) {
            assertThat(request(jwt(user), ADDRESS)).isFalse();
        }

        verify(resolver, times(5)).resolveException(any(), any(), isNull(), any());
        assertThat(events.list).singleElement().satisfies(event -> {
            assertThat(event.getKeyValuePairs())
                    .extracting(pair -> pair.key, pair -> pair.value)
                    .contains(
                            tuple("event.category", "security"),
                            tuple("event.action", "api.rate_limited"),
                            tuple("event.reason", "api-per-user"),
                            tuple("user.id", user.toString()),
                            tuple("client.address", ADDRESS));
        });

        clock.advance(Duration.ofSeconds(20));
        assertThat(request(jwt(user), ADDRESS)).isTrue();
        assertThat(request(jwt(user), ADDRESS)).isFalse();

        // Another burst, another event
        assertThat(events.list).hasSize(2);
    }

    /** Runs the filter as the given authentication; {@code true} when the request went on down the chain. */
    private boolean request(@Nullable Authentication authentication, String address)
            throws ServletException, IOException {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/me");
        request.setRemoteAddr(address);
        MockFilterChain chain = new MockFilterChain();
        SecurityContextHolder.getContext().setAuthentication(authentication);
        filter.doFilter(request, new MockHttpServletResponse(), chain);
        return chain.getRequest() != null;
    }

    private static JwtAuthenticationToken jwt(UUID user) {
        Jwt jwt = Jwt.withTokenValue("token")
                .header("alg", "RS256")
                .subject(user.toString())
                .issuedAt(Instant.parse("2026-12-14T10:00:00Z"))
                .expiresAt(Instant.parse("2026-12-14T10:15:00Z"))
                .build();
        return new JwtAuthenticationToken(jwt, List.of());
    }
}
