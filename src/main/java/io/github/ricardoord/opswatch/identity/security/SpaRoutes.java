package io.github.ricardoord.opswatch.identity.security;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Locale;
import org.springframework.http.HttpMethod;
import org.springframework.security.web.util.matcher.RequestMatcher;

/**
 * The requests that belong to the web interface: a {@code GET} or {@code HEAD} to a path outside the reserved prefixes.
 * Everything else (any other method, the API, the actuator, the documentation, {@code /error}) keeps going to the chain
 * that already handled it, so deny by default still holds for it.
 *
 * <p>The path is the one Spring MVC sees (decoded, without path parameters), so {@code /%61pi/...} cannot slip past the
 * prefix check.
 */
final class SpaRoutes implements RequestMatcher {

    /** Matched as a whole segment: {@code /api} and {@code /api/...}, not {@code /apixyz}. */
    private static final String[] RESERVED_SEGMENTS = {"/api", "/actuator", "/error"};

    /** Matched as a plain prefix, so {@code /swagger-ui.html} and {@code /v3/api-docs/swagger-config} are covered. */
    private static final String[] RESERVED_PREFIXES = {"/v3/api-docs", "/swagger-ui"};

    @Override
    public boolean matches(HttpServletRequest request) {
        String method = request.getMethod();
        return (HttpMethod.GET.matches(method) || HttpMethod.HEAD.matches(method)) && !isReserved(pathOf(request));
    }

    static String pathOf(HttpServletRequest request) {
        String servletPath = request.getServletPath();
        String pathInfo = request.getPathInfo();
        return pathInfo == null ? servletPath : servletPath + pathInfo;
    }

    /** Case-insensitive: {@code /API/v1/me} must not get HTML where its client expects JSON. */
    static boolean isReserved(String rawPath) {
        String path = rawPath.toLowerCase(Locale.ROOT);
        for (String segment : RESERVED_SEGMENTS) {
            if (path.equals(segment) || path.startsWith(segment + "/")) {
                return true;
            }
        }
        for (String prefix : RESERVED_PREFIXES) {
            if (path.startsWith(prefix)) {
                return true;
            }
        }
        return false;
    }
}
