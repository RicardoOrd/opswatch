package io.github.ricardoord.opswatch.identity.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.aUser;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.identity.PasswordChanged;
import io.github.ricardoord.opswatch.identity.PasswordResetRequested;
import io.github.ricardoord.opswatch.identity.RegistrationAttemptedForExistingAccount;
import io.github.ricardoord.opswatch.identity.VerificationEmailRequested;
import io.github.ricardoord.opswatch.identity.domain.User;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.mail.MailSendException;
import io.github.ricardoord.opswatch.shared.mail.MailTransport;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * What {@link AccountEmailListener} decides, called directly (so on this thread and without the registry) against
 * PostgreSQL and with a transport that records. How it runs inside the application, after the commit and on its own
 * thread, is {@code AccountEmailDeliveryIT}.
 */
@IntegrationTest
class AccountEmailListenerIT {

    @Autowired
    private UserRepository users;

    @Autowired
    private AccountTokens accountTokens;

    @Autowired
    private AccountEmails emails;

    @Autowired
    private JdbcTemplate jdbc;

    private final MailTransport mail = mock(MailTransport.class);
    private AccountEmailListener listener;

    @BeforeEach
    void buildTheListener() {
        listener = new AccountEmailListener(users, accountTokens, emails, mail);
    }

    @Test
    void sendsTheTokenToAnActiveAccountThatIsNotVerified() {
        User user = users.saveAndFlush(aUser().withDisplayName("Ana").build());

        listener.on(new VerificationEmailRequested(user.id()));

        MailMessage message = sent();
        assertThat(message.to()).containsExactly(user.email());
        assertThat(message.text()).contains("Hello Ana,");
        // The token of the email is the one that was stored, and works once
        String token = token(message);
        assertThat(accountTokens.consume(token, AccountTokenPurpose.VERIFY_EMAIL))
                .isEqualTo(user.id());
    }

    @Test
    void doesNothingForAnAccountThatIsVerifiedDisabledOrGone() {
        User verified = users.saveAndFlush(aUser().verified().build());
        User disabled = users.saveAndFlush(aUser().disabled().build());

        listener.on(new VerificationEmailRequested(verified.id()));
        listener.on(new VerificationEmailRequested(disabled.id()));
        listener.on(new VerificationEmailRequested(UUID.randomUUID()));

        verify(mail, never()).send(any());
        assertThat(tokensOf(verified.id())).isZero();
        assertThat(tokensOf(disabled.id())).isZero();
    }

    @Test
    void whenTheSendFailsItLeavesTheErrorToTheRegistryAndTheNextRunIssuesAnotherToken() {
        User user = users.saveAndFlush(aUser().build());
        MailSendException failure = new MailSendException("SMTP server unreachable", null);
        doThrow(failure).when(mail).send(any());

        assertThatThrownBy(() -> listener.on(new VerificationEmailRequested(user.id())))
                .isSameAs(failure);
        String lost = token(sent());

        reset(mail);
        listener.on(new VerificationEmailRequested(user.id()));

        String delivered = token(sent());
        assertThat(delivered).isNotEqualTo(lost);
        assertThatThrownBy(() -> accountTokens.consume(lost, AccountTokenPurpose.VERIFY_EMAIL))
                .isInstanceOf(InvalidTokenException.class);
        assertThat(accountTokens.consume(delivered, AccountTokenPurpose.VERIFY_EMAIL))
                .isEqualTo(user.id());
    }

    @Test
    void theWarningOnlySendsAndCarriesNoToken() {
        User user = users.saveAndFlush(aUser().withDisplayName("Ana").build());

        listener.on(new RegistrationAttemptedForExistingAccount(user.id()));

        MailMessage message = sent();
        assertThat(message.to()).containsExactly(user.email());
        assertThat(message.text())
                .contains("sign in with your account")
                .contains("POST /api/v1/auth/password-reset")
                .doesNotContain("ovt_")
                .doesNotContain("ort_");
        assertThat(tokensOf(user.id())).isZero();
    }

    @Test
    void theWarningDoesNothingForAnAccountThatIsGone() {
        listener.on(new RegistrationAttemptedForExistingAccount(UUID.randomUUID()));

        verify(mail, never()).send(any());
    }

    @Test
    void theWarningFailsLikeTheVerificationWhenTheSendFails() {
        User user = users.saveAndFlush(aUser().build());
        doThrow(new MailSendException("SMTP server unreachable", null))
                .when(mail)
                .send(any());

        assertThatThrownBy(() -> listener.on(new RegistrationAttemptedForExistingAccount(user.id())))
                .isInstanceOf(MailSendException.class);
    }

    @Test
    void sendsTheResetTokenToAnActiveAccountVerifiedOrNot() {
        User unverified = users.saveAndFlush(aUser().withDisplayName("Ana").build());
        User verified = users.saveAndFlush(aUser().verified().build());

        listener.on(new PasswordResetRequested(unverified.id()));
        listener.on(new PasswordResetRequested(verified.id()));

        ArgumentCaptor<MailMessage> captor = ArgumentCaptor.forClass(MailMessage.class);
        verify(mail, times(2)).send(captor.capture());
        MailMessage first = captor.getAllValues().get(0);
        assertThat(first.to()).containsExactly(unverified.email());
        assertThat(first.subject()).isEqualTo("Reset your OpsWatch password");
        assertThat(first.text()).contains("Hello Ana,");
        String token = resetToken(first);
        // The token of the email is the one that was stored, and works once
        assertThat(accountTokens.consume(token, AccountTokenPurpose.RESET_PASSWORD))
                .isEqualTo(unverified.id());
        assertThat(captor.getAllValues().get(1).to()).containsExactly(verified.email());
    }

    @Test
    void doesNotSendAResetToADisabledOrMissingAccount() {
        User disabled = users.saveAndFlush(aUser().disabled().build());

        listener.on(new PasswordResetRequested(disabled.id()));
        listener.on(new PasswordResetRequested(UUID.randomUUID()));

        verify(mail, never()).send(any());
        assertThat(tokensOf(disabled.id())).isZero();
    }

    @Test
    void aRetriedResetIssuesAnotherTokenAndTheLostOneDies() {
        User user = users.saveAndFlush(aUser().build());
        MailSendException failure = new MailSendException("SMTP server unreachable", null);
        doThrow(failure).when(mail).send(any());

        assertThatThrownBy(() -> listener.on(new PasswordResetRequested(user.id())))
                .isSameAs(failure);
        String lost = resetToken(sent());

        reset(mail);
        listener.on(new PasswordResetRequested(user.id()));

        String delivered = resetToken(sent());
        assertThat(delivered).isNotEqualTo(lost);
        assertThatThrownBy(() -> accountTokens.consume(lost, AccountTokenPurpose.RESET_PASSWORD))
                .isInstanceOf(InvalidTokenException.class);
        assertThat(accountTokens.consume(delivered, AccountTokenPurpose.RESET_PASSWORD))
                .isEqualTo(user.id());
    }

    @Test
    void thePasswordChangedNoticeOnlySendsAndCarriesNoToken() {
        User user = users.saveAndFlush(aUser().withDisplayName("Ana").verified().build());

        listener.on(new PasswordChanged(user.id()));

        MailMessage message = sent();
        assertThat(message.to()).containsExactly(user.email());
        assertThat(message.subject()).isEqualTo("Your OpsWatch password was changed");
        assertThat(message.text()).contains("Hello Ana,").doesNotContain("ovt_").doesNotContain("ort_");
        assertThat(tokensOf(user.id())).isZero();
    }

    @Test
    void thePasswordChangedNoticeDoesNothingForAnAccountThatIsGone() {
        listener.on(new PasswordChanged(UUID.randomUUID()));

        verify(mail, never()).send(any());
    }

    @Test
    void thePasswordChangedNoticeFailsWhenTheSendFailsSoTheRegistryRetriesIt() {
        User user = users.saveAndFlush(aUser().build());
        doThrow(new MailSendException("SMTP server unreachable", null))
                .when(mail)
                .send(any());

        assertThatThrownBy(() -> listener.on(new PasswordChanged(user.id()))).isInstanceOf(MailSendException.class);
    }

    private static String resetToken(MailMessage message) {
        Matcher matcher = Pattern.compile("ort_[A-Za-z0-9_-]{43}").matcher(message.text());
        assertThat(matcher.find()).as("a reset token in %s", message.subject()).isTrue();
        return matcher.group();
    }

    private MailMessage sent() {
        ArgumentCaptor<MailMessage> captor = ArgumentCaptor.forClass(MailMessage.class);
        verify(mail).send(captor.capture());
        return captor.getValue();
    }

    private static String token(MailMessage message) {
        Matcher matcher = Pattern.compile("ovt_[A-Za-z0-9_-]{43}").matcher(message.text());
        assertThat(matcher.find()).as("a token in %s", message.subject()).isTrue();
        return matcher.group();
    }

    private int tokensOf(UUID userId) {
        Integer count =
                jdbc.queryForObject("SELECT count(*) FROM account_tokens WHERE user_id = ?", Integer.class, userId);
        return count == null ? 0 : count;
    }
}
