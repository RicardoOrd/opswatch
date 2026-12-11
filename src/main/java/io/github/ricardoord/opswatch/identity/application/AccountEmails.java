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
 *
 * <p>Only the emails that carry a token ({@link #verification}, {@link #passwordReset}) put it in the link, and in the
 * fragment, which a browser never sends to a server. The warnings link to the page that asks for a reset, never with a
 * token.
 */
@Component
@EnableConfigurationProperties(WebProperties.class)
class AccountEmails {

    static final String LOCATION = "identity/email/";
    static final String VERIFY_PATH = "/verify-email";
    static final String RESET_PATH = "/reset-password";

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

    /**
     * The email with the token to choose a new password, with the same shape as {@link #verification}: a link with the
     * token in the fragment when there is a base URL, the endpoint to call otherwise.
     */
    MailMessage passwordReset(String to, String displayName, String token) {
        Map<String, Object> variables = new HashMap<>();
        variables.put("displayName", displayName);
        variables.put("token", token);
        variables.put("validFor", describe(tokens.resetPasswordTtl()));
        String base = web.urlOf(RESET_PATH);
        if (base != null) {
            variables.put("resetUrl", base + "#token=" + token);
        }
        return render(to, "Reset your OpsWatch password", "password-reset", variables);
    }

    /**
     * The warning that the password changed, for its owner to act if it was not them. It carries no token: the way
     * out is to ask for a reset, with the API or, with a base URL, the page of the client.
     */
    MailMessage passwordChanged(String to, String displayName) {
        return render(to, "Your OpsWatch password was changed", "password-changed", withResetPage(displayName));
    }

    /**
     * The warning to the owner of an account that somebody tried to register again. It carries no token, and explains
     * how to reset the password: it is the way out of an account that was never verified.
     */
    MailMessage registrationAttempt(String to, String displayName) {
        return render(
                to,
                "Someone tried to register with your OpsWatch email address",
                "registration-attempt",
                withResetPage(displayName));
    }

    /** The name and, with a base URL, the page where a reset is asked for (without a token). */
    private Map<String, Object> withResetPage(String displayName) {
        Map<String, Object> variables = new HashMap<>();
        variables.put("displayName", displayName);
        String resetPage = web.urlOf(RESET_PATH);
        if (resetPage != null) {
            variables.put("resetPageUrl", resetPage);
        }
        return variables;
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
