package io.github.ricardoord.opswatch.identity.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.aUser;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** The daily purge of account tokens against PostgreSQL. */
@IntegrationTest
class AccountTokenPurgeJobIT {

    @Autowired
    private AccountTokenPurgeJob purgeJob;

    @Autowired
    private AccountTokens accountTokens;

    @Autowired
    private UserRepository users;

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void deletesTokensUsedOrExpiredBeforeTheGracePeriodAndKeepsTheRest() {
        UUID userId = users.save(aUser().build()).id();
        Instant now = Instant.now();
        Instant longAgo = now.minus(Duration.ofDays(10));
        Instant recently = now.minus(Duration.ofDays(1));
        Instant later = now.plus(Duration.ofHours(24));

        UUID expiredLongAgo = insert(userId, longAgo, null);
        UUID usedLongAgo = insert(userId, later, longAgo);
        UUID usedAndExpiredLongAgo = insert(userId, longAgo, longAgo);
        UUID expiredRecently = insert(userId, recently, null);
        UUID usedRecently = insert(userId, later, recently);
        UUID active = insert(userId, later, null);

        assertThat(purgeJob.purge()).isGreaterThanOrEqualTo(3);

        assertThat(existing(expiredLongAgo, usedLongAgo, usedAndExpiredLongAgo, expiredRecently, usedRecently, active))
                .containsExactlyInAnyOrder(expiredRecently, usedRecently, active);
    }

    /** Invalidating is expiring, so the purge needs no case of its own for it. */
    @Test
    void aTokenReplacedByANewerOneCountsAsExpiredForThePurge() {
        UUID userId = users.save(aUser().build()).id();
        String replaced = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);
        String current = accountTokens.issue(userId, AccountTokenPurpose.VERIFY_EMAIL);

        // Both rows come from the application clock: comparing with the database's now() would depend on the skew
        // between the two clocks
        assertThat(expiresAt(replaced)).isBeforeOrEqualTo(createdAt(current));
        assertThat(expiresAt(current)).isAfter(createdAt(current));
    }

    private UUID insert(UUID userId, Instant expiresAt, @Nullable Instant usedAt) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                """
                INSERT INTO account_tokens (id, user_id, purpose, token_hash, created_at, expires_at, used_at)
                VALUES (?, ?, 'VERIFY_EMAIL', ?, ?, ?, ?)
                """,
                id,
                userId,
                TokenHash.sha256(id.toString()),
                utc(expiresAt.minus(Duration.ofDays(1))),
                utc(expiresAt),
                usedAt == null ? null : utc(usedAt));
        return id;
    }

    private Instant expiresAt(String token) {
        return instantOf("expires_at", token);
    }

    private Instant createdAt(String token) {
        return instantOf("created_at", token);
    }

    private Instant instantOf(String column, String token) {
        OffsetDateTime value = jdbc.queryForObject(
                "SELECT " + column + " FROM account_tokens WHERE token_hash = ?", OffsetDateTime.class, (Object)
                        TokenHash.sha256(token));
        return Objects.requireNonNull(value).toInstant();
    }

    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    private List<UUID> existing(UUID... ids) {
        String placeholders = String.join(", ", Collections.nCopies(ids.length, "?"));
        return jdbc.queryForList(
                "SELECT id FROM account_tokens WHERE id IN (" + placeholders + ")", UUID.class, (Object[]) ids);
    }
}
