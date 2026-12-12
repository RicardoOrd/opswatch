package io.github.ricardoord.opswatch.organization.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.web.WebProperties;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class InvitationEmailsTest {

    private static final String TOKEN = "oit_" + "A".repeat(43);
    private static final Instant EXPIRES_AT = Instant.parse("2026-12-18T12:30:00Z");

    @Test
    void theEmailHasTheTokenAndExplainsTheEndpointWithoutALinkWhenThereIsNoBaseUrl() {
        InvitationEmails emails = new InvitationEmails(new WebProperties(""));

        MailMessage message =
                emails.invitation("luis@example.com", "Ana", "CharityLink", Role.MEMBER, EXPIRES_AT, TOKEN);

        assertThat(message.to()).containsExactly("luis@example.com");
        assertThat(message.subject()).isEqualTo(InvitationEmails.SUBJECT);
        assertThat(message.text())
                .contains("Ana invited you")
                .contains("\"CharityLink\"")
                .contains("the role MEMBER")
                .contains("expires on 2026-12-18 12:30 UTC")
                .contains("register with this address, verify it, and then accept")
                .contains(TOKEN)
                .contains("POST /api/v1/invitations/accept")
                .doesNotContain("http");
        assertThat(message.html()).contains(TOKEN).contains("POST /api/v1/invitations/accept");
        assertThat(message.html()).doesNotContain("<a ").doesNotContain("href=\"http");
    }

    @Test
    void withABaseUrlTheLinkCarriesTheTokenInTheFragmentOnly() {
        InvitationEmails emails = new InvitationEmails(new WebProperties("https://opswatch.example.com/"));

        MailMessage message =
                emails.invitation("luis@example.com", "Ana", "CharityLink", Role.VIEWER, EXPIRES_AT, TOKEN);

        String link = "https://opswatch.example.com/invitations/accept#token=" + TOKEN;
        assertThat(message.text()).contains(link);
        assertThat(message.html()).contains("href=\"" + link + "\"");
        // Nothing but the fragment carries it: no query, no path
        assertThat(message.text().replace(link, "")).doesNotContain("?token").doesNotContain("/" + TOKEN);
    }

    @Test
    void theNamesTypedByUsersAreEscapedInTheHtmlAndTheSubjectIsFixed() {
        InvitationEmails emails = new InvitationEmails(new WebProperties(""));

        MailMessage message = emails.invitation(
                "luis@example.com", "<b>Ana</b>", "<script>alert(1)</script> & Co", Role.ADMIN, EXPIRES_AT, TOKEN);

        assertThat(message.html())
                .doesNotContain("<script>")
                .doesNotContain("<b>Ana</b>")
                .contains("&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co")
                .contains("&lt;b&gt;Ana&lt;/b&gt;");
        assertThat(message.subject()).isEqualTo("You have been invited to an OpsWatch organization");
        assertThat(message.toString()).doesNotContain(TOKEN).doesNotContain("script");
    }
}
