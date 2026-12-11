package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.identity.PasswordChanged;
import io.github.ricardoord.opswatch.identity.PasswordResetRequested;
import io.github.ricardoord.opswatch.identity.RegistrationAttemptedForExistingAccount;
import io.github.ricardoord.opswatch.identity.VerificationEmailRequested;
import io.github.ricardoord.opswatch.identity.domain.User;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import io.github.ricardoord.opswatch.identity.domain.UserStatus;
import io.github.ricardoord.opswatch.shared.mail.MailTransport;
import java.util.Optional;
import java.util.UUID;
import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Sends the emails of an account after the transaction that asked for them has committed (docs/architecture/events.md),
 * so that nothing leaves while the request can still roll back, and in another thread, so that the answer of the API
 * does not wait for the SMTP server. With the publication in the registry: if the application stops before this
 * finishes, the next start runs it again.
 *
 * <p>If the SMTP server does not take the message, the exception goes up: the publication stays {@code FAILED} and
 * {@code EventPublicationRetryJob} runs the listener again. Delivery is at least once. The verification listener issues
 * a new token on every run, which cancels the one of an earlier email that may have gone out, so only the latest email
 * works. The password reset listener does the same. A listener that finds the account gone, disabled or already
 * verified (or, for a reset, not active) ends without sending: a reminder to somebody who no longer needs it helps
 * nobody.
 *
 * <p>{@code @ApplicationModuleListener} wraps each method in a transaction of its own; the {@code NOT_SUPPORTED} on the
 * methods takes that transaction away, because sending is an SMTP exchange of seconds that must not hold a connection.
 * The publication stays registered either way: the registry hangs from the {@code @TransactionalEventListener} the
 * annotation carries.
 *
 * <p>Renaming this class or its methods leaves the pending publications without a listener: Spring Modulith marks them
 * {@code FAILED} on the next start. Complete or migrate them first.
 */
@Component
class AccountEmailListener {

    private final UserRepository users;
    private final AccountTokens accountTokens;
    private final AccountEmails emails;
    private final MailTransport mail;

    AccountEmailListener(UserRepository users, AccountTokens accountTokens, AccountEmails emails, MailTransport mail) {
        this.users = users;
        this.accountTokens = accountTokens;
        this.emails = emails;
        this.mail = mail;
    }

    /**
     * Issues the token (a short transaction of its own, in {@link AccountTokens#issue}) and sends it, outside any
     * transaction: an SMTP exchange can take seconds and must not hold a database connection.
     */
    @ApplicationModuleListener
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void on(VerificationEmailRequested event) {
        Optional<User> user = users.findById(event.userId());
        if (user.isEmpty() || !needsVerification(user.get())) {
            return;
        }
        String token = accountTokens.issue(event.userId(), AccountTokenPurpose.VERIFY_EMAIL);
        mail.send(emails.verification(user.get().email(), user.get().displayName(), token));
    }

    /** Only sends: the decision to warn was taken, with the hourly limit, in the registration transaction. */
    @ApplicationModuleListener
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void on(RegistrationAttemptedForExistingAccount event) {
        Optional<User> user = findAccount(event.userId());
        user.ifPresent(account -> mail.send(emails.registrationAttempt(account.email(), account.displayName())));
    }

    /**
     * Like the verification, issues the token (which cancels the one of an earlier email) and sends it outside any
     * transaction. For an active account whether it is verified or not: the reset is how an unverified account gets
     * out of a registration that was not its owner's.
     */
    @ApplicationModuleListener
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void on(PasswordResetRequested event) {
        Optional<User> user = findAccount(event.userId()).filter(account -> account.status() == UserStatus.ACTIVE);
        if (user.isEmpty()) {
            return;
        }
        String token = accountTokens.issue(event.userId(), AccountTokenPurpose.RESET_PASSWORD);
        mail.send(emails.passwordReset(user.get().email(), user.get().displayName(), token));
    }

    /** Only sends: it carries no token, and goes to the account even if it has been disabled since. */
    @ApplicationModuleListener
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void on(PasswordChanged event) {
        Optional<User> user = findAccount(event.userId());
        user.ifPresent(account -> mail.send(emails.passwordChanged(account.email(), account.displayName())));
    }

    private Optional<User> findAccount(UUID userId) {
        return users.findById(userId);
    }

    private static boolean needsVerification(User user) {
        return user.status() == UserStatus.ACTIVE && user.emailVerifiedAt() == null;
    }
}
