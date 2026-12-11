package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.identity.PasswordChanged;
import io.github.ricardoord.opswatch.identity.PasswordResetRequested;
import io.github.ricardoord.opswatch.identity.domain.RevocationReason;
import io.github.ricardoord.opswatch.identity.domain.User;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import io.github.ricardoord.opswatch.identity.domain.UserStatus;
import io.github.ricardoord.opswatch.identity.security.EmailHash;
import io.github.ricardoord.opswatch.shared.error.InvalidFieldException;
import java.time.Clock;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.spi.LoggingEventBuilder;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionOperations;

/**
 * Lets somebody who forgot their password set a new one by proving that they control the email (T-06). Two steps:
 * {@link #request} queues an email with a single-use token, and {@link #confirm} spends it.
 *
 * <p>The request answers the same for every email, so it cannot be used to find out who has an account. The reset
 * also works for an account whose email was never verified: it is the safe way out of an account that somebody else
 * registered with an email that is not theirs, because the token proves that the owner of the mailbox is the one who
 * picks the password (the decisions of OW-037).
 */
@Service
public class PasswordResetService {

    private static final Logger log = LoggerFactory.getLogger(PasswordResetService.class);
    private static final String NEW_PASSWORD_FIELD = "newPassword";

    private final UserRepository users;
    private final AccountTokens accountTokens;
    private final PasswordEncoder passwordEncoder;
    private final CommonPasswords commonPasswords;
    private final RefreshTokenService refreshTokens;
    private final TransactionOperations transactions;
    private final Clock clock;
    private final ApplicationEventPublisher events;

    public PasswordResetService(
            UserRepository users,
            AccountTokens accountTokens,
            PasswordEncoder passwordEncoder,
            CommonPasswords commonPasswords,
            RefreshTokenService refreshTokens,
            TransactionOperations transactions,
            Clock clock,
            ApplicationEventPublisher events) {
        this.users = users;
        this.accountTokens = accountTokens;
        this.passwordEncoder = passwordEncoder;
        this.commonPasswords = commonPasswords;
        this.refreshTokens = refreshTokens;
        this.transactions = transactions;
        this.clock = clock;
        this.events = events;
    }

    /**
     * Asks for the reset email. Whatever the account is, the caller sees the same: this publishes
     * {@link PasswordResetRequested} for an active account, verified or not, and says nothing otherwise. The listener
     * issues the token and sends the email after the commit; an earlier token stops working then. The rate limits
     * (per address and per email) are checked before, by the controller.
     *
     * @param email as the caller wrote it
     * @param clientAddress for the security log only
     */
    @Transactional
    public void request(String email, String clientAddress) {
        String normalizedEmail = User.normalizeEmail(email);
        Optional<User> account = users.findByEmail(normalizedEmail).filter(user -> user.status() == UserStatus.ACTIVE);
        account.ifPresent(user -> events.publishEvent(new PasswordResetRequested(user.id())));
        LoggingEventBuilder event = log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "auth.password.reset_requested")
                .addKeyValue("event.outcome", account.isPresent() ? "requested" : "no-active-account")
                .addKeyValue("user.email.hash", EmailHash.of(normalizedEmail));
        account.ifPresent(user -> event.addKeyValue("user.id", user.id()));
        event.addKeyValue("client.address", clientAddress).log("Password reset requested");
    }

    /**
     * Spends the token, sets the password, verifies the email and ends every session of the account, in one
     * transaction: if any step fails the token is not lost. A common password is rejected before the token is spent,
     * and an account that is gone or disabled is answered like any invalid token, leaving the token unspent.
     *
     * <p>Not transactional as a whole on purpose: bcrypt takes about 250 ms and must not hold a database connection,
     * so the hash is computed first and only the writes run in the transaction, as in {@code ProfileService}. A token
     * of the wrong shape is rejected before that, without paying for bcrypt.
     *
     * @param newPassword already validated against {@link io.github.ricardoord.opswatch.identity.domain.PasswordRules}
     * @param clientAddress for the security log only
     * @throws InvalidTokenException if the token is malformed, unknown, used, expired or replaced, or its account is
     *     not active
     * @throws InvalidFieldException with {@code common-password} on {@code newPassword} if it is a common password
     */
    public void confirm(String token, String newPassword, String clientAddress) {
        if (!AccountTokens.isWellFormed(token, AccountTokenPurpose.RESET_PASSWORD)) {
            logFailure(clientAddress);
            throw new InvalidTokenException();
        }
        // Before spending the token: the person can pick another password and use the same link
        commonPasswords.rejectIfCommon(NEW_PASSWORD_FIELD, newPassword);
        String newHash = passwordEncoder.encode(newPassword);

        Reset reset;
        try {
            reset = Objects.requireNonNull(transactions.execute(status -> reset(token, newHash)));
        } catch (InvalidTokenException ex) {
            logFailure(clientAddress);
            throw ex;
        }
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "auth.password.reset")
                .addKeyValue("user.id", reset.userId())
                .addKeyValue("user.email.hash", EmailHash.of(reset.email()))
                .addKeyValue("sessions.revoked", reset.sessionsRevoked())
                .addKeyValue("client.address", clientAddress)
                .log("Password reset");
    }

    private Reset reset(String token, String newHash) {
        UUID userId = accountTokens.consume(token, AccountTokenPurpose.RESET_PASSWORD);
        // The rollback of this exception leaves the token unspent: the same answer as for an unknown one
        User user = users.findById(userId)
                .filter(found -> found.status() == UserStatus.ACTIVE)
                .orElseThrow(InvalidTokenException::new);
        user.changePassword(newHash, clock);
        // Whoever holds the token controls the mailbox. Idempotent for a verified account
        user.verifyEmail(clock);
        // Another reset requested meanwhile must not outlive this change
        accountTokens.invalidateUnused(userId, AccountTokenPurpose.RESET_PASSWORD);
        int revoked = refreshTokens.revokeAllOf(userId, RevocationReason.PASSWORD_CHANGED);
        events.publishEvent(new PasswordChanged(userId));
        return new Reset(userId, user.email(), revoked);
    }

    /** A security event: somebody guessed or replayed a token. Never with the token or the password. */
    private static void logFailure(String clientAddress) {
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "auth.password.reset_failed")
                .addKeyValue("client.address", clientAddress)
                .log("Password reset failed");
    }

    private record Reset(UUID userId, String email, int sessionsRevoked) {}
}
