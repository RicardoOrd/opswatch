package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.organization.Role;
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
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.thymeleaf.TemplateEngine;
import org.thymeleaf.context.Context;

/**
 * Writes the invitation email, in text and in HTML, with the templates of {@code organization/email/} and the engine
 * of {@link MailTemplateEngines}. In English, like the account emails.
 *
 * <p>The text is fixed: whoever invites adds nothing to it, so an invitation cannot carry a message to a third party
 * (T-35). What does vary (the names of the organization and of the person inviting, typed by users) goes through
 * {@code th:text} in the HTML, which escapes it (T-34), and the subject is fixed text, so no input reaches a header.
 *
 * <p>The token goes in the link's fragment, which a browser never sends to a server, and in the body, for whoever
 * calls the API.
 */
@Component
@EnableConfigurationProperties(WebProperties.class)
class InvitationEmails {

    /** The prefix of an invitation token: a secret scanner recognizes a leaked one, and another purpose's is rejected. */
    static final String TOKEN_PREFIX = "oit_";

    static final String LOCATION = "organization/email/";
    static final String ACCEPT_PATH = "/invitations/accept";
    static final String SUBJECT = "You have been invited to an OpsWatch organization";

    private static final DateTimeFormatter EXPIRY = DateTimeFormatter.ofPattern(
                    "yyyy-MM-dd HH:mm 'UTC'", Locale.ENGLISH)
            .withZone(ZoneOffset.UTC);

    private final TemplateEngine engine = MailTemplateEngines.forLocation(LOCATION);
    private final WebProperties web;

    InvitationEmails(WebProperties web) {
        this.web = web;
    }

    MailMessage invitation(
            String to, String inviterName, String organizationName, Role role, Instant expiresAt, String token) {
        Map<String, Object> variables = new HashMap<>();
        variables.put("inviterName", inviterName);
        variables.put("organizationName", organizationName);
        variables.put("role", role.name());
        variables.put("expiresAt", EXPIRY.format(expiresAt));
        variables.put("token", token);
        String base = web.urlOf(ACCEPT_PATH);
        if (base != null) {
            variables.put("acceptUrl", base + "#token=" + token);
        }
        Context context = new Context(Locale.ENGLISH, variables);
        return new MailMessage(
                List.of(to),
                SUBJECT,
                engine.process("invitation.txt", context),
                engine.process("invitation.html", context));
    }
}
