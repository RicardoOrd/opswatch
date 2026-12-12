package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.mail.MailTemplateEngines;
import io.github.ricardoord.opswatch.shared.web.WebProperties;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.thymeleaf.TemplateEngine;
import org.thymeleaf.context.Context;

/**
 * Writes the email that asks an address to confirm that it wants to receive the notices of a channel, in text and in
 * HTML, with the templates of {@code notification/email/} and the engine of {@link MailTemplateEngines}. In English, like
 * the account emails.
 *
 * <p>The text is fixed: whoever sets the channel up adds nothing to it, so a channel cannot carry a message to a third
 * party (T-35). What does vary (the names of the organization and of the channel, typed by users) goes through
 * {@code th:text} in the HTML, which escapes it (T-34), and the subject is fixed text with no link to track the
 * reading, so no input reaches a header.
 *
 * <p>The token goes in the link's fragment, which a browser never sends to a server, and in the body, for whoever calls
 * the API. It is never written to a log. The email also carries the opt-out token ({@code ous_}, OW-049), the same way:
 * it is the only email that reaches an address nobody confirmed, so whoever wants nothing from the organization can cut
 * it from here, and undo it with the same token. The footer and the {@code List-Unsubscribe} headers (with
 * {@code opswatch.api.base-url}) come from {@link UnsubscribeLinks}, as in the notices.
 */
@Component
@EnableConfigurationProperties(WebProperties.class)
class RecipientConfirmationEmails {

    /** The prefix of a recipient confirmation token: a secret scanner recognizes a leaked one, and another purpose's is rejected. */
    static final String TOKEN_PREFIX = "oct_";

    static final String LOCATION = "notification/email/";
    static final String CONFIRM_PATH = "/notification-recipients/confirm";
    static final String SUBJECT = "Confirm that you want to receive OpsWatch notices";

    private static final DateTimeFormatter EXPIRY = DateTimeFormatter.ofPattern(
                    "yyyy-MM-dd HH:mm 'UTC'", Locale.ENGLISH)
            .withZone(ZoneOffset.UTC);

    private final TemplateEngine engine = MailTemplateEngines.forLocation(LOCATION);
    private final WebProperties web;
    private final UnsubscribeLinks unsubscribe;

    RecipientConfirmationEmails(WebProperties web, UnsubscribeLinks unsubscribe) {
        this.web = web;
        this.unsubscribe = unsubscribe;
    }

    /**
     * @param confirmationId the confirmation the email is for: its footer and its {@code List-Unsubscribe} headers
     *     opt out this address
     */
    MailMessage confirmation(
            String to,
            String organizationName,
            String channelName,
            Instant expiresAt,
            String token,
            UUID confirmationId) {
        Map<String, Object> variables = new HashMap<>();
        variables.put("organizationName", organizationName);
        variables.put("channelName", channelName);
        variables.put("expiresAt", EXPIRY.format(expiresAt));
        variables.put("token", token);
        UnsubscribeLinks.Footer footer = unsubscribe.footer(confirmationId);
        variables.put("unsubscribeToken", footer.token());
        String base = web.urlOf(CONFIRM_PATH);
        if (base != null) {
            variables.put("confirmUrl", base + "#token=" + token);
        }
        if (footer.url() != null) {
            variables.put("unsubscribeUrl", footer.url());
        }
        Context context = new Context(Locale.ENGLISH, variables);
        return new MailMessage(
                List.of(to),
                SUBJECT,
                engine.process("recipient-confirmation.txt", context),
                engine.process("recipient-confirmation.html", context),
                unsubscribe.headers(confirmationId));
    }
}
