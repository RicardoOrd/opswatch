package io.github.ricardoord.opswatch.identity.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Serves the single-page application packaged under {@code static/} (ADR-014). It only runs in the chain of the web
 * interface, so it never sees the API.
 *
 * <ul>
 *   <li>{@code index.html} (and any route of the SPA) gets a Content-Security-Policy with a nonce of its own, minted per
 *       request, and {@code no-store}: the nonce changes on every response, so no cache may keep one.
 *   <li>A static file that exists gets its cache policy and goes on to Spring's resource handler: one year and
 *       {@code immutable} when its name carries the build hash ({@code main-ABCD1234.js}), {@code no-cache} otherwise.
 *   <li>Anything else goes on untouched, so a missing {@code /nope.js} is a Problem Details {@code 404}, never HTML.
 * </ul>
 *
 * <p>A path is a route of the SPA when its last segment has no dot and no static file has that name. The template is
 * read once; if the application was built without the frontend ({@code -Dfrontend.skip}) there is none and every
 * request goes on to the resource handler.
 */
final class SpaFilter extends OncePerRequestFilter {

    static final String NONCE_PLACEHOLDER = "__CSP_NONCE__";
    static final String CSP_TEMPLATE = "default-src 'self'; script-src 'self'; style-src 'self' 'nonce-%s'; "
            + "img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; "
            + "form-action 'self'; frame-ancestors 'none'";
    static final String HASHED_CACHE_CONTROL = "public, max-age=31536000, immutable";
    static final String UNHASHED_CACHE_CONTROL = "no-cache";

    private static final Logger log = LoggerFactory.getLogger(SpaFilter.class);
    private static final String STATIC_ROOT = "static";
    private static final String INDEX = "/index.html";
    private static final int NONCE_BYTES = 16;

    /** {@code <name>-<HASH>.<ext>}, the hash being the 8 characters of {@code [A-Z0-9]} that the Angular build adds. */
    private static final Pattern HASHED_NAME = Pattern.compile("^.+-[A-Z0-9]{8}\\.[A-Za-z0-9]+$");

    private final SecureRandom random = new SecureRandom();
    private final @Nullable String template;

    SpaFilter() {
        this.template = readIndex();
        if (template == null) {
            log.warn("static/index.html is not on the classpath: the web interface is not served");
        } else if (!template.contains(NONCE_PLACEHOLDER)) {
            log.warn(
                    "static/index.html has no {} marker: its scripts and styles will not match the nonce",
                    NONCE_PLACEHOLDER);
        }
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = SpaRoutes.pathOf(request);
        if (path.isEmpty()) {
            path = "/";
        }
        String lastSegment = path.substring(path.lastIndexOf('/') + 1);

        if (template != null && (path.equals(INDEX) || (!lastSegment.contains(".") && !staticFileExists(path)))) {
            serveIndex(request, response);
            return;
        }
        if (lastSegment.contains(".") && staticFileExists(path)) {
            response.setHeader(HttpHeaders.CACHE_CONTROL, cacheControlOf(lastSegment));
        }
        chain.doFilter(request, response);
    }

    static boolean isHashed(String fileName) {
        return HASHED_NAME.matcher(fileName).matches();
    }

    static String cacheControlOf(String fileName) {
        return isHashed(fileName) ? HASHED_CACHE_CONTROL : UNHASHED_CACHE_CONTROL;
    }

    private void serveIndex(HttpServletRequest request, HttpServletResponse response) throws IOException {
        byte[] nonceBytes = new byte[NONCE_BYTES];
        random.nextBytes(nonceBytes);
        String nonce = Base64.getEncoder().encodeToString(nonceBytes);
        byte[] body = template.replace(NONCE_PLACEHOLDER, nonce).getBytes(StandardCharsets.UTF_8);

        response.setStatus(HttpServletResponse.SC_OK);
        response.setContentType(MediaType.TEXT_HTML_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8);
        response.setHeader("Content-Security-Policy", CSP_TEMPLATE.formatted(nonce));
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        response.setContentLength(body.length);
        if (!HttpMethod.HEAD.matches(request.getMethod())) {
            response.getOutputStream().write(body);
        }
    }

    private static boolean staticFileExists(String path) {
        if (path.contains("..") || path.contains("//") || path.contains("\\")) {
            return false;
        }
        Resource resource = new ClassPathResource(STATIC_ROOT + path);
        // A directory (such as /media) is not a file: a route of the SPA may share its name
        return resource.exists() && resource.isReadable();
    }

    private static @Nullable String readIndex() {
        Resource resource = new ClassPathResource(STATIC_ROOT + INDEX);
        if (!resource.exists()) {
            return null;
        }
        try (var in = resource.getInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot read static/index.html", e);
        }
    }
}
