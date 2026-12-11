package io.github.ricardoord.opswatch.identity.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.aUser;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import io.github.ricardoord.opswatch.identity.security.AccountTokenProperties;
import io.github.ricardoord.opswatch.shared.id.IdGenerator;
import io.github.ricardoord.opswatch.shared.time.MutableClock;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.support.TransactionOperations;

/** Issuing and spending account tokens against PostgreSQL: single use, expiry, invalidation and concurrency. */
@IntegrationTest
class AccountTokensIT {

    private static final int REPETITIONS = 50;
    private static final int DEADLOCK_REPETITIONS = 20;
    private static final Duration TTL = Duration.ofHours(24);
    private static final Duration RESET_TTL = Duration.ofMinutes(30);

    @Autowired
    private AccountTokens accountTokens;

    @Autowired
    private UserRepository users;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private JdbcClient jdbcClient;

    @Autowired
    private IdGenerator ids;

    @Autowired
    private TransactionOperations transactions;

    @Autowired
    private Clock clock;

    @Test
    void issuesA256BitValueWithThePrefixOfItsPurposeAndStoresOnlyItsSha256() {
        UUID userId = user();

        String token = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);

        assertThat(token).matches("ovt_[A-Za-z0-9_-]{43}");
        assertThat(Base64.getUrlDecoder().decode(token.substring(4))).hasSize(32);
        assertThat(accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL))
                .as("every token is different")
                .isNotEqualTo(token);

        List<byte[]> stored = jdbc.query(
                "SELECT token_hash FROM account_tokens WHERE user_id = ?", (rs, i) -> rs.getBytes(1), userId);
        assertThat(stored).contains(TokenHash.sha256(token));
        // The clear value is in no column of the row
        Integer rowsWithTheValue = jdbc.queryForObject(
                "SELECT count(*) FROM account_tokens t WHERE t::text LIKE '%' || ? || '%'", Integer.class, token);
        assertThat(rowsWithTheValue).isZero();
        Integer rowsWithTheBody = jdbc.queryForObject(
                "SELECT count(*) FROM account_tokens t WHERE t::text LIKE '%' || ? || '%'",
                Integer.class, token.substring(4));
        assertThat(rowsWithTheBody).isZero();
    }

    @Test
    void aTokenWorksOnceAndNamesTheAccount() {
        UUID userId = user();
        String token = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);

        assertThat(accountTokens.consume(token, AccountTokenPurpose.VERIFY_EMAIL))
                .isEqualTo(userId);

        assertThatThrownBy(() -> accountTokens.consume(token, AccountTokenPurpose.VERIFY_EMAIL))
                .isInstanceOf(InvalidTokenException.class)
                .hasMessage(InvalidTokenException.DETAIL);
        assertThat(usedAt(token)).isNotNull();
    }

    @Test
    void aTokenExpiresAfterItsLifetimeAndNotBefore() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-11T10:00:00Z"));
        AccountTokens tokens = withClock(clock);
        UUID userId = user();
        UUID otherUserId = user();
        String expiring = tokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        String stillValid = tokens.issue(otherUserId, AccountTokenPurpose.VERIFY_EMAIL);

        clock.advance(TTL.minusSeconds(1));
        assertThat(tokens.consume(stillValid, AccountTokenPurpose.VERIFY_EMAIL)).isEqualTo(otherUserId);

        clock.advance(Duration.ofSeconds(1));
        assertThatThrownBy(() -> tokens.consume(expiring, AccountTokenPurpose.VERIFY_EMAIL))
                .isInstanceOf(InvalidTokenException.class);
        // An expired token stays in the table until the purge, and stays unusable
        assertThat(usedAt(expiring)).isNull();
    }

    @Test
    void issuingAnotherTokenInvalidatesTheUnusedOnesOfTheAccountOnly() {
        UUID userId = user();
        UUID otherUserId = user();
        String spent = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        accountTokens.consume(spent, AccountTokenPurpose.VERIFY_EMAIL);
        Instant spentAt = usedAt(spent);
        String first = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        String others = accountTokens.issue(otherUserId, AccountTokenPurpose.VERIFY_EMAIL);

        String second = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);

        assertThatThrownBy(() -> accountTokens.consume(first, AccountTokenPurpose.VERIFY_EMAIL))
                .isInstanceOf(InvalidTokenException.class);
        assertThat(accountTokens.consume(second, AccountTokenPurpose.VERIFY_EMAIL))
                .isEqualTo(userId);
        assertThat(accountTokens.consume(others, AccountTokenPurpose.VERIFY_EMAIL))
                .isEqualTo(otherUserId);
        assertThat(usedAt(spent)).as("a spent token is left as it was").isEqualTo(spentAt);
    }

    @Test
    void aTokenOfAnotherPurposeOrWithTheWrongPrefixIsRejectedAndNotSpent() {
        UUID userId = user();
        String token = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        String body = token.substring(4);
        String resetToken = "ort_" + "R".repeat(43);
        insertResetToken(userId, resetToken);

        assertInvalid(token, AccountTokenPurpose.RESET_PASSWORD);
        assertInvalid("ort_" + body, AccountTokenPurpose.VERIFY_EMAIL);
        assertInvalid("ort_" + body, AccountTokenPurpose.RESET_PASSWORD);
        assertInvalid(body, AccountTokenPurpose.VERIFY_EMAIL);
        assertInvalid("ovt_" + body.substring(1), AccountTokenPurpose.VERIFY_EMAIL);
        assertInvalid("", AccountTokenPurpose.VERIFY_EMAIL);
        assertInvalid(resetToken, AccountTokenPurpose.VERIFY_EMAIL);
        assertInvalid("ovt_" + "R".repeat(43), AccountTokenPurpose.VERIFY_EMAIL);

        // None of that spent the real ones
        assertThat(accountTokens.consume(token, AccountTokenPurpose.VERIFY_EMAIL))
                .isEqualTo(userId);
        assertThat(accountTokens.consume(resetToken, AccountTokenPurpose.RESET_PASSWORD))
                .isEqualTo(userId);
    }

    @Test
    void anUnknownAccountIsAProgrammingError() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> accountTokens.issue(UUID.randomUUID(), AccountTokenPurpose.VERIFY_EMAIL));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> accountTokens.issue(UUID.randomUUID(), AccountTokenPurpose.RESET_PASSWORD));
    }

    @Test
    void aResetTokenHasItsPrefixLivesThirtyMinutesAndIsNotAVerificationToken() {
        UUID userId = user();

        String token = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);

        assertThat(token).matches("ort_[A-Za-z0-9_-]{43}");
        Long seconds = jdbc.queryForObject(
                "SELECT EXTRACT(EPOCH FROM (expires_at - created_at))::bigint FROM account_tokens WHERE token_hash = ?",
                Long.class,
                (Object) TokenHash.sha256(token));
        Duration lifetime = Duration.ofSeconds(Objects.requireNonNull(seconds));
        assertThat(lifetime).isEqualTo(Duration.ofMinutes(30));
        assertInvalid(token, AccountTokenPurpose.VERIFY_EMAIL);
        assertThat(accountTokens.consume(token, AccountTokenPurpose.RESET_PASSWORD))
                .isEqualTo(userId);
    }

    @Test
    void issuingAResetTokenLeavesTheVerificationTokensAlone() {
        UUID userId = user();
        String verification = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        String first = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);

        String second = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);

        assertInvalid(first, AccountTokenPurpose.RESET_PASSWORD);
        assertThat(accountTokens.consume(second, AccountTokenPurpose.RESET_PASSWORD))
                .isEqualTo(userId);
        assertThat(accountTokens.consume(verification, AccountTokenPurpose.VERIFY_EMAIL))
                .isEqualTo(userId);
    }

    @Test
    void invalidateUnusedStopsTheUnusedTokensOfThatPurposeAndAccountOnly() {
        UUID userId = user();
        UUID otherUserId = user();
        String spent = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
        accountTokens.consume(spent, AccountTokenPurpose.RESET_PASSWORD);
        Instant spentAt = usedAt(spent);
        // Two unused ones at once cannot be made with issue: it replaces. A second row inserted by hand stands for it
        String unused = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
        String verification = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        String others = accountTokens.issue(otherUserId, AccountTokenPurpose.RESET_PASSWORD);
        String insertedByHand = "ort_" + "H".repeat(43);
        insertResetToken(userId, insertedByHand);

        transactions.executeWithoutResult(
                status -> accountTokens.invalidateUnused(userId, AccountTokenPurpose.RESET_PASSWORD));

        assertInvalid(unused, AccountTokenPurpose.RESET_PASSWORD);
        assertInvalid(insertedByHand, AccountTokenPurpose.RESET_PASSWORD);
        assertThat(usedAt(spent)).as("a spent token is left as it was").isEqualTo(spentAt);
        assertThat(accountTokens.consume(verification, AccountTokenPurpose.VERIFY_EMAIL))
                .isEqualTo(userId);
        assertThat(accountTokens.consume(others, AccountTokenPurpose.RESET_PASSWORD))
                .isEqualTo(otherUserId);
    }

    @Test
    void invalidateUnusedNeedsATransaction() {
        assertThatThrownBy(() -> accountTokens.invalidateUnused(user(), AccountTokenPurpose.RESET_PASSWORD))
                .isInstanceOf(IllegalTransactionStateException.class);
    }

    /** Without the condition in the {@code WHERE}, both would read the token as unused and both would win. */
    @Test
    void ofTwoSimultaneousSpendsOfTheSameTokenExactlyOneWins() throws Exception {
        UUID userId = user();

        try (ExecutorService executor = Executors.newFixedThreadPool(2)) {
            for (int i = 0; i < REPETITIONS; i++) {
                String token = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
                CountDownLatch start = new CountDownLatch(1);
                List<Future<Boolean>> outcomes = new ArrayList<>();
                for (int thread = 0; thread < 2; thread++) {
                    outcomes.add(executor.submit(() -> {
                        start.await();
                        try {
                            accountTokens.consume(token, AccountTokenPurpose.VERIFY_EMAIL);
                            return true;
                        } catch (InvalidTokenException ex) {
                            return false;
                        }
                    }));
                }
                start.countDown();

                List<Boolean> results = new ArrayList<>();
                for (Future<Boolean> outcome : outcomes) {
                    results.add(outcome.get(30, TimeUnit.SECONDS));
                }
                assertThat(results).as("repetition %d", i).containsExactlyInAnyOrder(true, false);
            }
        }
    }

    /** Two emails sent at once for one account (a retry racing the first attempt): only one token may survive. */
    @Test
    void ofTwoSimultaneousIssuesForTheSameAccountExactlyOneTokenSurvives() throws Exception {
        try (ExecutorService executor = Executors.newFixedThreadPool(2)) {
            for (int i = 0; i < REPETITIONS; i++) {
                UUID userId = user();
                CountDownLatch start = new CountDownLatch(1);
                List<Future<String>> issued = new ArrayList<>();
                for (int thread = 0; thread < 2; thread++) {
                    issued.add(executor.submit(() -> {
                        start.await();
                        return accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
                    }));
                }
                start.countDown();

                // Both calls are over before any token is spent
                List<String> tokens = new ArrayList<>();
                for (Future<String> token : issued) {
                    tokens.add(token.get(30, TimeUnit.SECONDS));
                }
                int spent = 0;
                for (String token : tokens) {
                    try {
                        accountTokens.consume(token, AccountTokenPurpose.VERIFY_EMAIL);
                        spent++;
                    } catch (InvalidTokenException ex) {
                        // the one the other call replaced
                    }
                }
                assertThat(spent).as("repetition %d", i).isOne();
            }
        }
    }

    /**
     * The lock order: an {@code issue} takes the account first and then its tokens, so a {@code consume} that is part
     * of a transaction writing the account (a reset, a verification) has to take them in the same order. Spending the
     * token first and writing the account later crosses with the issue of a new token and ends in a deadlock, which
     * PostgreSQL breaks by failing one of the two with an exception that is not {@link InvalidTokenException}.
     */
    @Test
    void aSpendInsideATransactionThatWritesTheAccountNeverDeadlocksWithAnIssueForTheSameAccount() throws Exception {
        try (ExecutorService executor = Executors.newFixedThreadPool(2)) {
            for (int i = 0; i < DEADLOCK_REPETITIONS; i++) {
                UUID userId = user();
                String token = accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
                CountDownLatch start = new CountDownLatch(1);
                Future<Boolean> spend = executor.submit(() -> {
                    start.await();
                    try {
                        transactions.executeWithoutResult(status -> {
                            accountTokens.consume(token, AccountTokenPurpose.RESET_PASSWORD);
                            // What the caller does with the token: write the account
                            jdbc.update("UPDATE users SET updated_at = updated_at WHERE id = ?", userId);
                        });
                        return true;
                    } catch (InvalidTokenException ex) {
                        // The issue got in first and replaced the token
                        return false;
                    }
                });
                Future<String> issue = executor.submit(() -> {
                    start.await();
                    return accountTokens.issue(userId, AccountTokenPurpose.RESET_PASSWORD);
                });
                start.countDown();

                // Any other exception, a deadlock above all, comes out of get() and fails the test
                spend.get(30, TimeUnit.SECONDS);
                String latest = issue.get(30, TimeUnit.SECONDS);
                assertThat(latest).as("repetition %d", i).startsWith("ort_");
                // Whatever the order, one token can still be spent, and only one
                assertThat(unusedResetTokens(userId)).as("repetition %d", i).isOne();
            }
        }
    }

    private int unusedResetTokens(UUID userId) {
        // The clock of the application, not now() of the database: they are not the same one
        Integer count =
                jdbc.queryForObject("""
                SELECT count(*) FROM account_tokens
                WHERE user_id = ? AND purpose = 'RESET_PASSWORD' AND used_at IS NULL AND expires_at > ?""", Integer.class, userId, clock.instant().atOffset(ZoneOffset.UTC));
        return count == null ? 0 : count;
    }

    private void assertInvalid(String token, AccountTokenPurpose purpose) {
        assertThatThrownBy(() -> accountTokens.consume(token, purpose))
                .as("%s as %s", token, purpose)
                .isInstanceOf(InvalidTokenException.class);
    }

    private UUID user() {
        return users.save(aUser().build()).id();
    }

    /** The application with a clock that only moves when the test says so. The database is the real one. */
    private AccountTokens withClock(MutableClock clock) {
        return new AccountTokens(jdbcClient, new AccountTokenProperties(TTL, RESET_TTL), new IdGenerator(clock), clock);
    }

    /** A reset token with a value chosen by the test, next to the ones the application issues. */
    private void insertResetToken(UUID userId, String value) {
        jdbc.update("""
                INSERT INTO account_tokens (id, user_id, purpose, token_hash, created_at, expires_at)
                VALUES (?, ?, 'RESET_PASSWORD', ?, now(), now() + interval '1 hour')""", ids.next(), userId, TokenHash.sha256(value));
    }

    private Instant usedAt(String token) {
        return jdbc.queryForObject(
                "SELECT used_at FROM account_tokens WHERE token_hash = ?",
                (rs, i) ->
                        rs.getTimestamp(1) == null ? null : rs.getTimestamp(1).toInstant(),
                (Object) TokenHash.sha256(token));
    }
}
