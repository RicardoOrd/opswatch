package io.github.ricardoord.opswatch.notification.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.web.WebProperties;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class RecipientConfirmationEmailsTest {

    private static final String TOKEN = "oct_" + "A".repeat(43);
    private static final Instant EXPIRES_AT = Instant.parse("2026-12-18T12:30:00Z");

    @Test
    void theEmailHasTheTokenAndExplainsTheEndpointWithoutALinkWhenThereIsNoBaseUrl() {
        RecipientConfirmationEmails emails = new RecipientConfirmationEmails(new WebProperties(""));

        MailMessage message = emails.confirmation("luis@example.com", "CharityLink", "On call", EXPIRES_AT, TOKEN);

        assertThat(message.to()).containsExactly("luis@example.com");
        assertThat(message.subject()).isEqualTo(RecipientConfirmationEmails.SUBJECT);
        assertThat(message.text())
                .contains("\"On call\"")
                .contains("\"CharityLink\"")
                .contains("expires on 2026-12-18 12:30 UTC")
                .contains("OpsWatch sends nothing to it until you confirm")
                .contains(TOKEN)
                .contains("POST /api/v1/notification-recipients/confirm")
                .doesNotContain("http");
        assertThat(message.html()).contains(TOKEN).contains("POST /api/v1/notification-recipients/confirm");
        assertThat(message.html()).doesNotContain("<a ").doesNotContain("href=\"http");
    }

    @Test
    void withABaseUrlTheLinkCarriesTheTokenInTheFragmentOnly() {
        RecipientConfirmationEmails emails =
                new RecipientConfirmationEmails(new WebProperties("https://opswatch.example.com/"));

        MailMessage message = emails.confirmation("luis@example.com", "CharityLink", "On call", EXPIRES_AT, TOKEN);

        String link = "https://opswatch.example.com/notification-recipients/confirm#token=" + TOKEN;
        assertThat(message.text()).contains(link);
        assertThat(message.html()).contains("href=\"" + link + "\"");
        // Nothing but the fragment carries it: no query, no path
        assertThat(message.text().replace(link, "")).doesNotContain("?token").doesNotContain("/" + TOKEN);
        assertThat(message.html().replace(link, "")).doesNotContain("?token").doesNotContain("/" + TOKEN);
    }

    @Test
    void theNamesTypedByUsersAreEscapedInTheHtmlAndTheSubjectIsFixed() {
        RecipientConfirmationEmails emails = new RecipientConfirmationEmails(new WebProperties(""));

        MailMessage message = emails.confirmation(
                "luis@example.com", "<script>alert(1)</script> & Co", "<b>On call</b>", EXPIRES_AT, TOKEN);

        assertThat(message.html())
                .doesNotContain("<script>")
                .doesNotContain("<b>On call</b>")
                .contains("&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co")
                .contains("&lt;b&gt;On call&lt;/b&gt;");
        assertThat(message.subject()).isEqualTo("Confirm that you want to receive OpsWatch notices");
        assertThat(message.toString()).doesNotContain(TOKEN).doesNotContain("script");
    }

    @Test
    void theTokenOnlyAppearsWhereItIsMeantToBeCopied() {
        RecipientConfirmationEmails emails = new RecipientConfirmationEmails(new WebProperties(""));

        MailMessage message = emails.confirmation("luis@example.com", "CharityLink", "On call", EXPIRES_AT, TOKEN);

        // Once as the token, once in the example of the request body
        assertThat(message.text().split(TOKEN, -1)).hasSize(3);
    }
}
