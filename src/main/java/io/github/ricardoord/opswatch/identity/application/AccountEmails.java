package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.identity.security.AccountTokenProperties;
import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.mail.MailTemplateEngines;
import io.github.ricardoord.opswatch.shared.web.WebProperties;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.thymeleaf.TemplateEngine;
import org.thymeleaf.context.Context;

/**
 * Writes the emails of an account, in text and in HTML, with the templates of {@code identity/email/} and the engine of
 * {@link MailTemplateEngines}. In English, like the notices.
 *
 * <p>The HTML templates write every value with {@code th:text}, which escapes it (T-34): the display name is typed by
 * whoever registers. The subjects are fixed text, so no input reaches a header.
 */
@Component
@EnableConfigurationProperties(WebProperties.class)
class AccountEmails {

    static final String LOCATION = "identity/email/";
    static final String VERIFY_PATH = "/verify-email";

    private final TemplateEngine engine = MailTemplateEngines.forLocation(LOCATION);
    private final WebProperties web;
    private final AccountTokenProperties tokens;

    AccountEmails(WebProperties web, AccountTokenProperties tokens) {
        this.web = web;
        this.tokens = tokens;
    }

    /**
     * The email with the token to verify the address. With {@code opswatch.web.base-url} it also has a link whose token
     * travels in the fragment, so it never reaches a server in a request; without it, it explains the endpoint.
     */
    MailMessage verification(String to, String displayName, String token) {
        Map<String, Object> variables = new HashMap<>();
        variables.put("displayName", displayName);
        variables.put("token", token);
        variables.put("validFor", describe(tokens.verifyEmailTtl()));
        String base = web.urlOf(VERIFY_PATH);
        if (base != null) {
            variables.put("verifyUrl", base + "#token=" + token);
        }
        return render(to, "Verify your OpsWatch email address", "verify-email", variables);
    }

    /** The warning to the owner of an account that somebody tried to register again. It carries no token and no link. */
    MailMessage registrationAttempt(String to, String displayName) {
        return render(
                to,
                "Someone tried to register with your OpsWatch email address",
                "registration-attempt",
                Map.of("displayName", displayName));
    }

    private MailMessage render(String to, String subject, String template, Map<String, Object> variables) {
        Context context = new Context(Locale.ENGLISH, variables);
        return new MailMessage(
                List.of(to),
                subject,
                engine.process(template + ".txt", context),
                engine.process(template + ".html", context));
    }

    /** "24 hours" or "90 minutes": for a person reading the email. */
    static String describe(Duration duration) {
        long hours = duration.toHours();
        if (hours > 0 && duration.equals(Duration.ofHours(hours))) {
            return hours + (hours == 1 ? " hour" : " hours");
        }
        long minutes = Math.max(1, duration.toMinutes());
        return minutes + (minutes == 1 ? " minute" : " minutes");
    }
}
