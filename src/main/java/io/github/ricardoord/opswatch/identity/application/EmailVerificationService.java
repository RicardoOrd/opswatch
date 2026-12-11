package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.identity.domain.User;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import io.github.ricardoord.opswatch.identity.security.EmailHash;
import java.time.Clock;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Confirms that the owner of an email controls it, with the token that was sent there. */
@Service
public class EmailVerificationService {

    private static final Logger log = LoggerFactory.getLogger(EmailVerificationService.class);

    private final AccountTokens accountTokens;
    private final UserRepository users;
    private final Clock clock;

    public EmailVerificationService(AccountTokens accountTokens, UserRepository users, Clock clock) {
        this.accountTokens = accountTokens;
        this.users = users;
        this.clock = clock;
    }

    /**
     * Spends the token and marks the account as verified, in one transaction: if the second step fails, the token is
     * not lost. Verifying an account that is already verified succeeds and changes nothing.
     *
     * @param clientAddress for the security log only
     * @throws InvalidTokenException if the token is malformed, unknown, used, expired or replaced
     */
    @Transactional
    public void verify(String token, String clientAddress) {
        UUID userId;
        try {
            userId = accountTokens.consume(token, AccountTokenPurpose.VERIFY_EMAIL);
        } catch (InvalidTokenException ex) {
            logFailure(clientAddress);
            throw ex;
        }
        User user = users.findById(userId).orElseThrow(InvalidTokenException::new);
        user.verifyEmail(clock);
        logVerified(user, clientAddress);
    }

    /** A security event (docs/devops/observability.md#eventos-de-seguridad): somebody guessed or replayed a token. */
    private static void logFailure(String clientAddress) {
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "auth.email.verification_failed")
                .addKeyValue("client.address", clientAddress)
                .log("Email verification failed");
    }

    /** A security event: the email only as a hash. */
    private static void logVerified(User user, String clientAddress) {
        log.atInfo()
                .addKeyValue("event.category", "security")
                .addKeyValue("event.action", "auth.email.verified")
                .addKeyValue("user.id", user.id())
                .addKeyValue("user.email.hash", EmailHash.of(user.email()))
                .addKeyValue("client.address", clientAddress)
                .log("Email verified");
    }
}
