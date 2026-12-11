package io.github.ricardoord.opswatch.identity.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.identity.security.AccountTokenProperties;
import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.web.WebProperties;
import java.time.Duration;
import org.junit.jupiter.api.Test;

class AccountEmailsTest {

    private static final String TOKEN = "ovt_" + "A".repeat(43);
    private static final String RESET_TOKEN = "ort_" + "B".repeat(43);

    private final AccountTokenProperties tokens =
            new AccountTokenProperties(Duration.ofHours(24), Duration.ofMinutes(30));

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
            emails.verification("ana@example.com", name, TOKEN),
            emails.registrationAttempt("ana@example.com", name),
            emails.passwordReset("ana@example.com", name, RESET_TOKEN),
            emails.passwordChanged("ana@example.com", name)
        }) {
            assertThat(message.html())
                    .contains("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Ana&quot;")
                    .doesNotContain("<script>");
            assertThat(message.subject()).doesNotContain("script").doesNotContain("Ana");
        }
    }

    @Test
    void theWarningSaysWhatHappenedAndHowToResetWithoutAToken() {
        AccountEmails emails = new AccountEmails(new WebProperties(""), tokens);

        MailMessage message = emails.registrationAttempt("ana@example.com", "Ana");

        assertThat(message.subject()).isEqualTo("Someone tried to register with your OpsWatch email address");
        assertThat(message.text())
                .contains("tried to create an OpsWatch account with this email address")
                .contains("sign in with your account")
                // The way out of an account that was never verified (OW-037, pre-hijacking)
                .contains("forgot your password")
                .contains("never verified")
                .contains("also verifies your email address")
                .contains("POST /api/v1/auth/password-reset")
                .doesNotContain("password-reset/confirm")
                .doesNotContain("ovt_")
                .doesNotContain("ort_")
                .doesNotContain("http");
        assertThat(message.html()).contains("POST /api/v1/auth/password-reset").doesNotContain("href");
    }

    @Test
    void theWarningLinksToTheResetPageWithoutAFragmentWhenThereIsABaseUrl() {
        AccountEmails emails = new AccountEmails(new WebProperties("https://opswatch.example.com/"), tokens);

        MailMessage message = emails.registrationAttempt("ana@example.com", "Ana");

        assertThat(message.text())
                .contains("https://opswatch.example.com/reset-password")
                .doesNotContain("#");
        assertThat(message.html()).contains("href=\"https://opswatch.example.com/reset-password\"");
        assertThat(message.html()).doesNotContain("#token").doesNotContain("?");
    }

    @Test
    void thePasswordResetEmailHasTheTokenAndExplainsTheEndpointWithoutALinkWhenThereIsNoBaseUrl() {
        AccountEmails emails = new AccountEmails(new WebProperties(""), tokens);

        MailMessage message = emails.passwordReset("ana@example.com", "Ana", RESET_TOKEN);

        assertThat(message.to()).containsExactly("ana@example.com");
        assertThat(message.subject()).isEqualTo("Reset your OpsWatch password");
        assertThat(message.text())
                .contains("Hello Ana,")
                .contains(RESET_TOKEN)
                .contains("POST /api/v1/auth/password-reset/confirm")
                .contains("\"newPassword\"")
                .contains("expires in 30 minutes")
                .contains("ends every session")
                .contains("If you did not ask for this, ignore this email")
                .contains("Do not share the token")
                .doesNotContain("http");
        assertThat(message.html()).contains(RESET_TOKEN).contains("POST /api/v1/auth/password-reset/confirm");
        assertThat(message.html()).contains("30 minutes").doesNotContain("<a ").doesNotContain("href=\"http");
    }

    @Test
    void thePasswordResetLinkCarriesTheTokenInTheFragmentOnly() {
        AccountEmails emails = new AccountEmails(new WebProperties("https://opswatch.example.com/"), tokens);

        MailMessage message = emails.passwordReset("ana@example.com", "Ana", RESET_TOKEN);

        String link = "https://opswatch.example.com/reset-password#token=" + RESET_TOKEN;
        assertThat(message.text()).contains(link);
        assertThat(message.html()).contains("href=\"" + link + "\"");
        // Never in a place the server would receive: no query string anywhere, and one place for the token in a link
        assertThat(message.text()).doesNotContain("?");
        assertThat(message.html()).doesNotContain("?token").doesNotContain("reset-password/" + RESET_TOKEN);
        assertThat(message.text().split("reset-password#token=")).hasSize(2);
    }

    @Test
    void thePasswordChangedNoticeHasNoTokenAndSaysWhatToDoIfItWasNotThem() {
        AccountEmails emails = new AccountEmails(new WebProperties(""), tokens);

        MailMessage message = emails.passwordChanged("ana@example.com", "Ana");

        assertThat(message.to()).containsExactly("ana@example.com");
        assertThat(message.subject()).isEqualTo("Your OpsWatch password was changed");
        assertThat(message.text())
                .contains("Hello Ana,")
                .contains("password of your OpsWatch account was changed")
                .contains("every session of your account was ended")
                .contains("If it was not you, reset your password now")
                .contains("POST /api/v1/auth/password-reset")
                .doesNotContain("password-reset/confirm")
                .doesNotContain("ovt_")
                .doesNotContain("ort_")
                .doesNotContain("http");
        assertThat(message.html()).contains("POST /api/v1/auth/password-reset").doesNotContain("href");
    }

    @Test
    void thePasswordChangedNoticeLinksToTheResetPageWithoutATokenWhenThereIsABaseUrl() {
        AccountEmails emails = new AccountEmails(new WebProperties("https://opswatch.example.com"), tokens);

        MailMessage message = emails.passwordChanged("ana@example.com", "Ana");

        assertThat(message.text())
                .contains("https://opswatch.example.com/reset-password")
                .doesNotContain("#");
        assertThat(message.html()).contains("href=\"https://opswatch.example.com/reset-password\"");
        assertThat(message.html()).doesNotContain("#token").doesNotContain("ort_");
    }

    @Test
    void describesTheLifetimeForAPerson() {
        assertThat(AccountEmails.describe(Duration.ofHours(24))).isEqualTo("24 hours");
        assertThat(AccountEmails.describe(Duration.ofHours(1))).isEqualTo("1 hour");
        assertThat(AccountEmails.describe(Duration.ofMinutes(90))).isEqualTo("90 minutes");
        assertThat(AccountEmails.describe(Duration.ofSeconds(20))).isEqualTo("1 minute");
    }
}
