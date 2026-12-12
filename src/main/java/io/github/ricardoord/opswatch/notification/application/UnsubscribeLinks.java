package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.shared.web.ApiProperties;
import io.github.ricardoord.opswatch.shared.web.WebProperties;
import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * What every email to a recipient of a channel carries so that its owner can opt out (OW-049): the footer, with the
 * {@code ous_} token and, if there is a web client, the link that opens it; and the headers of RFC 8058, with the
 * {@code ouc_} token in the URL, if the API has a public address. Shared by the confirmation email and the notices, so
 * that both say the same.
 *
 * <p>Nothing here logs a token. Each confirmation id gives its own tokens, so a message to a recipient never carries
 * those of another.
 */
@Component
@EnableConfigurationProperties({WebProperties.class, ApiProperties.class})
public class UnsubscribeLinks {

    static final String WEB_PATH = "/notification-recipients/unsubscribe";
    static final String ONE_CLICK_PATH = "/api/v1/notification-recipients/one-click-unsubscribe";

    /** RFC 2369. */
    public static final String LIST_UNSUBSCRIBE = "List-Unsubscribe";

    /** RFC 8058. */
    public static final String LIST_UNSUBSCRIBE_POST = "List-Unsubscribe-Post";

    private final UnsubscribeTokens tokens;
    private final WebProperties web;
    private final ApiProperties api;

    public UnsubscribeLinks(UnsubscribeTokens tokens, WebProperties web, ApiProperties api) {
        this.tokens = tokens;
        this.web = web;
        this.api = api;
    }

    /**
     * The footer of an email to the address of a confirmation.
     *
     * @param token the {@code ous_} token, to opt out and to undo it
     * @param url the link of the web client, with the token in its fragment, or null without {@code opswatch.web.base-url}
     */
    public record Footer(String token, @Nullable String url) {

        /** Never the token: it opts the address out. */
        @Override
        public String toString() {
            return "Footer[token=<redacted>, url=" + (url == null ? "none" : "<redacted>") + "]";
        }
    }

    public Footer footer(UUID confirmationId) {
        String token = tokens.linkToken(confirmationId);
        String base = web.urlOf(WEB_PATH);
        return new Footer(token, base == null ? null : base + "#token=" + token);
    }

    /**
     * The headers of an email to the address of a confirmation: empty without {@code opswatch.api.base-url}, because
     * there is no URL for a mail provider to call.
     */
    public Map<String, String> headers(UUID confirmationId) {
        String url = api.urlOf(ONE_CLICK_PATH);
        if (url == null) {
            return Map.of();
        }
        return Map.of(
                LIST_UNSUBSCRIBE,
                "<" + url + "?token=" + tokens.oneClickToken(confirmationId) + ">",
                LIST_UNSUBSCRIBE_POST,
                "List-Unsubscribe=One-Click");
    }
}
