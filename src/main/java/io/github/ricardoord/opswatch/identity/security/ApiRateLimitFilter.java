package io.github.ricardoord.opswatch.identity.security;

import io.github.ricardoord.opswatch.shared.error.RateLimitExceededException;
import io.github.ricardoord.opswatch.shared.ratelimit.KeyedRateLimiter;
import io.github.ricardoord.opswatch.shared.ratelimit.RateLimit;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Clock;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerExceptionResolver;

/**
 * The general rate limit of the API (docs/security/security-architecture.md#8-rate-limiting): every request that
 * arrives with a valid access token counts against the user, whatever the endpoint and the outcome, before the
 * controller runs. The key is the {@code sub} of the token, so every session and address of a user shares one bucket.
 *
 * <p>It sits in the security filter chain right after {@code BearerTokenAuthenticationFilter} and is built by
 * {@link SecurityConfiguration}, never a bean: Spring Boot would register a {@code Filter} bean in the servlet
 * container too, outside the chain and before the authentication. Requests without a JWT do not count: the public
 * routes have their own limits per address ({@link AuthRateLimiter}), and a rejected token already got a {@code 401}.
 *
 * <p>The {@code 429} goes through the {@link HandlerExceptionResolver}, like the {@code 401} and the {@code 403}: a
 * filter does not reach {@code ProblemDetailsHandler} on its own. It adds to the limits of the endpoints, and a request
 * this filter rejects does not reach them. In memory ({@link KeyedRateLimiter}).
 */
final class ApiRateLimitFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(ApiRateLimitFilter.class);

    private static final String REASON = "api-per-user";

    private final KeyedRateLimiter limiter;
    private final HandlerExceptionResolver resolver;

    ApiRateLimitFilter(RateLimit limit, Clock clock, HandlerExceptionResolver resolver) {
        this.limiter = new KeyedRateLimiter(limit, clock);
        this.resolver = resolver;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String userId = userId(SecurityContextHolder.getContext().getAuthentication());
        if (userId != null) {
            try {
                limiter.consume(userId, () -> logLimitReached(userId, request.getRemoteAddr()));
            } catch (RateLimitExceededException ex) {
                resolver.resolveException(request, response, null, ex);
                return;
            }
        }
        chain.doFilter(request, response);
    }

    /** The {@code sub} of the access token, or {@code null} when the request does not carry a valid JWT. */
    private static @Nullable String userId(@Nullable Authentication authentication) {
        if (authentication instanceof JwtAuthenticationToken jwt && jwt.isAuthenticated()) {
            return jwt.getToken().getSubject();
        }
        return null;
    }

    /** A security event (docs/devops/observability.md#eventos-de-seguridad). */
    private static void logLimitReached(String userId, String clientAddress) {
        log.atWarn()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "api.rate_limited")
                .addKeyValue("event.reason", REASON)
                .addKeyValue("user.id", userId)
                .addKeyValue("client.address", clientAddress)
                .log("Rate limit {} reached", REASON);
    }
}
