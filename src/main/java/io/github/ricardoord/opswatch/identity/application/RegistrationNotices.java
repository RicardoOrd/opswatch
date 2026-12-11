package io.github.ricardoord.opswatch.identity.application;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Decides, in the registration transaction, whether an account gets the warning that somebody tried to register with its
 * email: at most one per hour. One statement does it ({@code INSERT ... ON CONFLICT ... DO UPDATE ... WHERE}), so the
 * limit holds across instances and restarts, and of two simultaneous attempts only one changes the row.
 */
@Component
class RegistrationNotices {

    static final Duration INTERVAL = Duration.ofHours(1);

    private final JdbcClient jdbc;
    private final Clock clock;

    RegistrationNotices(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /**
     * Must run inside the transaction that publishes the warning: if it rolls back, the claim goes with it.
     *
     * @return true if the account is due a warning, and the hour starts now; false if it got one less than an hour ago
     */
    boolean claim(UUID userId) {
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        int changed = jdbc.sql("""
                        INSERT INTO registration_notices (user_id, notified_at) VALUES (:userId, :now)
                        ON CONFLICT (user_id) DO UPDATE SET notified_at = EXCLUDED.notified_at
                        WHERE registration_notices.notified_at <= :cutoff""")
                .param("userId", userId)
                .param("now", at(now))
                .param("cutoff", at(now.minus(INTERVAL)))
                .update();
        return changed == 1;
    }

    private static OffsetDateTime at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
