package io.github.ricardoord.opswatch.shared.web;

import java.net.URI;
import org.jspecify.annotations.Nullable;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Where the web client lives (docs/devops/environments.md#correo), for the links of the emails the application sends.
 * In {@code shared} because every module that writes such an email needs it: the account emails of {@code identity}
 * now, the password reset and the invitations later.
 *
 * @param baseUrl the public URL of the web client, without a trailing slash, or empty when there is none: an email
 *     then carries no link and explains how to use the token. In {@code staging} and {@code production} it has to be
 *     {@code https} ({@code DeploymentGuardrails})
 */
@ConfigurationProperties("opswatch.web")
public record WebProperties(@DefaultValue("") String baseUrl) {

    public WebProperties {
        baseUrl = baseUrl.strip();
        if (baseUrl.endsWith("/")) {
            baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
        }
        if (!baseUrl.isEmpty()) {
            requireWebUrl(baseUrl);
        }
    }

    /** The URL that opens the page of the client at {@code path}, such as {@code /verify-email}, or null without a base. */
    public @Nullable String urlOf(String path) {
        return baseUrl.isEmpty() ? null : baseUrl + path;
    }

    private static void requireWebUrl(String value) {
        URI uri;
        try {
            uri = URI.create(value);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("opswatch.web.base-url is not a valid URL", ex);
        }
        boolean web = "http".equals(uri.getScheme()) || "https".equals(uri.getScheme());
        if (!web || uri.getHost() == null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new IllegalArgumentException(
                    "opswatch.web.base-url must be an http(s) URL without query or fragment");
        }
    }
}
