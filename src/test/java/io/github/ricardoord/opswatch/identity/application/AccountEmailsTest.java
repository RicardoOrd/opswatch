package io.github.ricardoord.opswatch.identity.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.identity.security.AccountTokenProperties;
import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.web.WebProperties;
import java.time.Duration;
import org.junit.jupiter.api.Test;

class AccountEmailsTest {

    private static final String TOKEN = "ovt_" + "A".repeat(43);

    private final AccountTokenProperties tokens = new AccountTokenProperties(Duration.ofHours(24));

    @Test
    void theVerificationEmailHasTheTokenAndExplainsTheEndpointWithoutALinkWhenThereIsNoBaseUrl() {
        AccountEmails emails = new AccountEmails(new WebProperties(""), tokens);

        MailMessage message = emails.verification("ana@example.com", "Ana", TOKEN);

        assertThat(message.to()).containsExactly("ana@example.com");
        assertThat(message.subject()).isEqualTo("Verify your OpsWatch email address");
        assertThat(message.text())
                .contains("Hello Ana,")
                .contains(TOKEN)
                .contains("POST /api/v1/auth/verify-email")
                .contains("expires in 24 hours")
                .doesNotContain("http");
        assertThat(message.html()).contains(TOKEN).contains("POST /api/v1/auth/verify-email");
        assertThat(message.html()).doesNotContain("<a ").doesNotContain("href=\"http");
    }

    @Test
    void withABaseUrlTheLinkCarriesTheTokenInTheFragmentOnly() {
        AccountEmails emails = new AccountEmails(new WebProperties("https://opswatch.example.com/"), tokens);

        MailMessage message = emails.verification("ana@example.com", "Ana", TOKEN);

        String link = "https://opswatch.example.com/verify-email#token=" + TOKEN;
        assertThat(message.text()).contains(link);
        assertThat(message.html()).contains("href=\"" + link + "\"");
        // Never in a place the server would receive: no query string anywhere
        assertThat(message.text()).doesNotContain("?token").doesNotContain("?");
        assertThat(message.html()).doesNotContain("?token");
    }

    @Test
    void everyUserValueIsEscapedInTheHtmlAndNeverReachesTheSubject() {
        AccountEmails emails = new AccountEmails(new WebProperties(""), tokens);
        String name = "<script>alert(1)</script> & \"Ana\"";

        for (MailMessage message : new MailMessage[] {
            emails.verification("ana@example.com", name, TOKEN), emails.registrationAttempt("ana@example.com", name)
        }) {
            assertThat(message.html())
                    .contains("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Ana&quot;")
                    .doesNotContain("<script>");
            assertThat(message.subject()).doesNotContain("script").doesNotContain("Ana");
        }
    }

    @Test
    void theWarningSaysWhatHappenedAndNothingMore() {
        AccountEmails emails = new AccountEmails(new WebProperties("https://opswatch.example.com"), tokens);

        MailMessage message = emails.registrationAttempt("ana@example.com", "Ana");

        assertThat(message.subject()).isEqualTo("Someone tried to register with your OpsWatch email address");
        assertThat(message.text())
                .contains("tried to create an OpsWatch account with this email address")
                .contains("sign in with your account")
                .doesNotContain("ovt_")
                .doesNotContain("http")
                .doesNotContainIgnoringCase("reset");
        assertThat(message.html()).doesNotContainIgnoringCase("reset").doesNotContain("href");
    }

    @Test
    void describesTheLifetimeForAPerson() {
        assertThat(AccountEmails.describe(Duration.ofHours(24))).isEqualTo("24 hours");
        assertThat(AccountEmails.describe(Duration.ofHours(1))).isEqualTo("1 hour");
        assertThat(AccountEmails.describe(Duration.ofMinutes(90))).isEqualTo("90 minutes");
        assertThat(AccountEmails.describe(Duration.ofSeconds(20))).isEqualTo("1 minute");
    }
}
