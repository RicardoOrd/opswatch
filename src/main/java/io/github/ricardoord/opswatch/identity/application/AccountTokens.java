package io.github.ricardoord.opswatch.identity.application;

import io.github.ricardoord.opswatch.identity.security.AccountTokenProperties;
import io.github.ricardoord.opswatch.shared.id.IdGenerator;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Single-use tokens for email verification (and, with OW-047, password reset). A value is a purpose prefix plus 32
 * random bytes in Base64URL: 256 bits, so only its SHA-256 reaches the database. The clear value exists in memory and
 * in the email, nowhere else: not in events, not in logs.
 *
 * <p>Plain JDBC so that the database decides, in one statement, who gets a token: {@link #consume} spends it with the
 * conditions in the {@code WHERE}, and of two simultaneous calls with the same token the second finds it used.
 */
@Service
@EnableConfigurationProperties(AccountTokenProperties.class)
public class AccountTokens {

    private static final int TOKEN_BYTES = 32;
    /** Base64URL without padding: 32 bytes are 43 characters. */
    private static final Pattern ENCODED_BYTES = Pattern.compile("[A-Za-z0-9_-]{43}");

    private final JdbcClient jdbc;
    private final AccountTokenProperties properties;
    private final IdGenerator ids;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    public AccountTokens(JdbcClient jdbc, AccountTokenProperties properties, IdGenerator ids, Clock clock) {
        this.jdbc = jdbc;
        this.properties = properties;
        this.ids = ids;
        this.clock = clock;
    }

    /**
     * A new token for the account. The unused ones of the same purpose stop working, so only the latest email counts
     * (a retried publication sends a new token and the earlier one dies). Two simultaneous calls for the same account
     * take turns on its row: one of the two tokens survives.
     *
     * @return the token in clear, the only time it exists
     * @throws IllegalArgumentException if the account does not exist or the purpose is not issued yet
     */
    @Transactional
    public String issue(UUID userId, AccountTokenPurpose purpose) {
        Duration ttl = ttl(purpose);
        boolean exists = jdbc.sql("SELECT id FROM users WHERE id = :userId FOR NO KEY UPDATE")
                .param("userId", userId)
                .query(UUID.class)
                .optional()
                .isPresent();
        if (!exists) {
            throw new IllegalArgumentException("Unknown user " + userId);
        }

        Instant now = now();
        // Expiring is invalidating: the same answer as an expired token, and the purge deletes it later
        jdbc.sql("""
                        UPDATE account_tokens SET expires_at = :now
                        WHERE user_id = :userId AND purpose = :purpose AND used_at IS NULL AND expires_at > :now""")
                .param("now", at(now))
                .param("userId", userId)
                .param("purpose", purpose.name())
                .update();

        String value = purpose.prefix() + newValue();
        jdbc.sql("""
                        INSERT INTO account_tokens (id, user_id, purpose, token_hash, created_at, expires_at)
                        VALUES (:id, :userId, :purpose, :tokenHash, :now, :expiresAt)""")
                .param("id", ids.next())
                .param("userId", userId)
                .param("purpose", purpose.name())
                .param("tokenHash", TokenHash.sha256(value))
                .param("now", at(now))
                .param("expiresAt", at(now.plus(ttl)))
                .update();
        return value;
    }

    /**
     * Spends the token. Called inside the transaction of whatever the token authorizes, so that if that fails the
     * token is not lost.
     *
     * @return the account the token was issued to
     * @throws InvalidTokenException if the token is malformed, unknown, of another purpose, used, expired or replaced
     */
    public UUID consume(String token, AccountTokenPurpose purpose) {
        if (!isWellFormed(token, purpose)) {
            throw new InvalidTokenException();
        }
        return jdbc.sql("""
                        UPDATE account_tokens SET used_at = :now
                        WHERE token_hash = :tokenHash AND purpose = :purpose AND used_at IS NULL AND expires_at > :now
                        RETURNING user_id""")
                .param("now", at(now()))
                .param("tokenHash", TokenHash.sha256(token))
                .param("purpose", purpose.name())
                .query(UUID.class)
                .optional()
                .orElseThrow(InvalidTokenException::new);
    }

    /**
     * Deletes up to {@code batchSize} tokens that expired or were used before {@code cutoff}, in its own short
     * transaction (docs/database/data-retention.md).
     *
     * @return how many it deleted
     */
    @Transactional
    public int deleteSpentBefore(Instant cutoff, int batchSize) {
        return jdbc.sql("""
                        DELETE FROM account_tokens
                        WHERE id = ANY (ARRAY(
                            SELECT id FROM account_tokens
                            WHERE expires_at < :cutoff OR used_at < :cutoff
                            LIMIT :batchSize))""")
                .param("cutoff", at(cutoff))
                .param("batchSize", batchSize)
                .update();
    }

    /** The shape of a value of the purpose, so a wrong one never reaches the database. */
    static boolean isWellFormed(String token, AccountTokenPurpose purpose) {
        String prefix = purpose.prefix();
        return token.startsWith(prefix)
                && ENCODED_BYTES.matcher(token.substring(prefix.length())).matches();
    }

    private Duration ttl(AccountTokenPurpose purpose) {
        return switch (purpose) {
            case VERIFY_EMAIL -> properties.verifyEmailTtl();
            case RESET_PASSWORD -> throw new IllegalArgumentException("Password reset tokens are not issued yet");
        };
    }

    private String newValue() {
        byte[] bytes = new byte[TOKEN_BYTES];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** PostgreSQL keeps microseconds: truncating makes what is written match what a later read returns. */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    private static OffsetDateTime at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
