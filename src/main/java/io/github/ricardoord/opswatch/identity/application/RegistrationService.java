package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.identity.RegistrationAttemptedForExistingAccount;
import io.github.ricardoord.opswatch.identity.VerificationEmailRequested;
import io.github.ricardoord.opswatch.identity.domain.User;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import io.github.ricardoord.opswatch.shared.error.InvalidFieldException;
import io.github.ricardoord.opswatch.shared.id.IdGenerator;
import io.github.ricardoord.opswatch.shared.security.EmailHash;
import java.time.Clock;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.hibernate.exception.ConstraintViolationException;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Registers accounts without telling the caller whether the email was already taken (T-06). Both paths do the same
 * work: the bcrypt of the password received and one transaction with a write and an event. The emails go out after the
 * commit, from listeners ({@code AccountEmailListener}).
 *
 * <p>Not transactional as a whole on purpose: bcrypt takes about 250 ms at cost 12, and hashing inside a transaction
 * would hold a database connection for that long. The hash is computed first, for a new and for an existing email
 * alike, and the writes run in short transactions of their own.
 */
@Service
public class RegistrationService {

    private static final Logger log = LoggerFactory.getLogger(RegistrationService.class);
    private static final String EMAIL_UNIQUE_INDEX = "ux_users_email";

    private final UserRepository users;
    private final PasswordEncoder passwordEncoder;
    private final RegistrationSwitch registrationSwitch;
    private final CommonPasswords commonPasswords;
    private final RegistrationNotices notices;
    private final IdGenerator ids;
    private final Clock clock;
    private final TransactionTemplate transactions;
    private final ApplicationEventPublisher events;

    public RegistrationService(
            UserRepository users,
            PasswordEncoder passwordEncoder,
            RegistrationSwitch registrationSwitch,
            CommonPasswords commonPasswords,
            RegistrationNotices notices,
            IdGenerator ids,
            Clock clock,
            TransactionTemplate transactions,
            ApplicationEventPublisher events) {
        this.users = users;
        this.passwordEncoder = passwordEncoder;
        this.registrationSwitch = registrationSwitch;
        this.commonPasswords = commonPasswords;
        this.notices = notices;
        this.ids = ids;
        this.clock = clock;
        this.transactions = transactions;
        this.events = events;
    }

    /**
     * With a new email, creates the account (unverified) and publishes {@link VerificationEmailRequested}. With a
     * registered one, touches nothing of the account and, if it was not warned in the last hour, publishes
     * {@link RegistrationAttemptedForExistingAccount}. Two simultaneous registrations of one email end as one of each.
     *
     * @param password already validated against {@link io.github.ricardoord.opswatch.identity.domain.PasswordRules}
     * @param clientAddress for the security log only
     * @return what happened, for the log and the tests: the API answers the same for both
     * @throws RegistrationClosedException if the operator closed registration (403). Checked first of all, before the
     *     password, the email and the hash: the answer is the same for every email and costs no bcrypt
     * @throws InvalidFieldException with {@code common-password} on {@code password} if it is a common password
     */
    public RegistrationOutcome register(String email, String displayName, String password, String clientAddress) {
        if (!registrationSwitch.isOpen()) {
            logRejected(clientAddress);
            throw new RegistrationClosedException();
        }
        // Before looking at the email: the answer about the password must not depend on whether the account exists
        commonPasswords.rejectIfCommon("password", password);
        String normalizedEmail = User.normalizeEmail(email);
        // Even if the account exists and the hash is thrown away: the time must not tell the two cases apart
        String passwordHash = passwordEncoder.encode(password);

        RegistrationOutcome outcome;
        try {
            outcome = Objects.requireNonNull(
                    transactions.execute(status -> registerOrWarn(normalizedEmail, displayName, passwordHash)));
        } catch (DataIntegrityViolationException ex) {
            if (!EMAIL_UNIQUE_INDEX.equals(violatedConstraint(ex))) {
                throw ex;
            }
            // Lost the race: the winner's account exists now, and this request is an attempt on it
            outcome = Objects.requireNonNull(transactions.execute(status -> warnOwnerOf(normalizedEmail)));
        }
        logRequested(normalizedEmail, clientAddress, outcome);
        return outcome;
    }

    private RegistrationOutcome registerOrWarn(String normalizedEmail, String displayName, String passwordHash) {
        Optional<User> existing = users.findByEmail(normalizedEmail);
        if (existing.isPresent()) {
            warn(existing.get().id());
            return RegistrationOutcome.EXISTING;
        }
        User user = User.register(ids.next(), normalizedEmail, displayName, passwordHash, clock);
        // Flushes now: the unique index settles simultaneous registrations here, not at the commit
        users.saveAndFlush(user);
        events.publishEvent(new VerificationEmailRequested(user.id()));
        return RegistrationOutcome.NEW;
    }

    private RegistrationOutcome warnOwnerOf(String normalizedEmail) {
        User existing = users.findByEmail(normalizedEmail)
                .orElseThrow(() -> new IllegalStateException("The email violated its unique index but has no account"));
        warn(existing.id());
        return RegistrationOutcome.EXISTING;
    }

    /** At most one warning per account and hour, decided by the database in this transaction. */
    private void warn(UUID userId) {
        if (notices.claim(userId)) {
            events.publishEvent(new RegistrationAttemptedForExistingAccount(userId));
        }
    }

    /** A security event (docs/devops/observability.md#eventos-de-seguridad): the email only as a hash. */
    private static void logRequested(String normalizedEmail, String clientAddress, RegistrationOutcome outcome) {
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "auth.register.requested")
                .addKeyValue("event.outcome", outcome == RegistrationOutcome.NEW ? "new" : "existing")
                .addKeyValue("user.email.hash", EmailHash.of(normalizedEmail))
                .addKeyValue("client.address", clientAddress)
                .log("Registration requested");
    }

    /** A security event: the address only. The email was never read, and nothing that identifies it is kept. */
    private static void logRejected(String clientAddress) {
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "auth.register.rejected")
                .addKeyValue("event.outcome", "closed")
                .addKeyValue("client.address", clientAddress)
                .log("Registration rejected: it is closed");
    }

    private static @Nullable String violatedConstraint(Throwable ex) {
        for (Throwable cause = ex; cause != null; cause = cause.getCause()) {
            if (cause instanceof ConstraintViolationException violation) {
                return violation.getConstraintName();
            }
        }
        return null;
    }
}
