package io.github.ricardoord.opswatch.shared.web;

import java.net.URI;
import org.jspecify.annotations.Nullable;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Where this API is reachable from outside (docs/devops/environments.md), for the URLs that an email carries and that a
 * mail provider calls, such as {@code List-Unsubscribe} (RFC 8058). It is not the address of the web client
 * ({@link WebProperties}): the two need not share a domain. The property {@code opswatch.api.docs-public} lives under
 * the same prefix and is read apart.
 *
 * @param baseUrl the public URL of the API, without a trailing slash, or empty when there is none: an email then
 *     carries no such header. In {@code staging} and {@code production} it has to be {@code https}, which RFC 8058
 *     requires ({@code DeploymentGuardrails})
 */
@ConfigurationProperties("opswatch.api")
public record ApiProperties(@DefaultValue("") String baseUrl) {

    public ApiProperties {
        baseUrl = baseUrl.strip();
        if (baseUrl.endsWith("/")) {
            baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
        }
        if (!baseUrl.isEmpty()) {
            requireWebUrl(baseUrl);
        }
    }

    /** The URL of {@code path}, such as {@code /api/v1/notification-recipients/one-click-unsubscribe}, or null without a base. */
    public @Nullable String urlOf(String path) {
        return baseUrl.isEmpty() ? null : baseUrl + path;
    }

    private static void requireWebUrl(String value) {
        URI uri;
        try {
            uri = URI.create(value);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("opswatch.api.base-url is not a valid URL", ex);
        }
        boolean web = "http".equals(uri.getScheme()) || "https".equals(uri.getScheme());
        if (!web || uri.getHost() == null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new IllegalArgumentException(
                    "opswatch.api.base-url must be an http(s) URL without query or fragment");
        }
    }
}
