package io.github.ricardoord.opswatch.monitoring.engine;

import static io.github.ricardoord.opswatch.monitoring.engine.PastSchedule.EPOCH;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.monitoring.application.MonitorService;
import io.github.ricardoord.opswatch.monitoring.application.SuspendedMonitorsJob;
import io.github.ricardoord.opswatch.monitoring.domain.MonitorRepository;
import io.github.ricardoord.opswatch.organization.AccountSuspensions;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * What the job leaves the engine (OW-061): a monitor it paused is not claimed, while one due next to it is. The monitors
 * are due in 2001 ({@link PastSchedule}), so the claim sees only the ones of this test.
 */
@IntegrationTest
class SuspendedMonitorsEngineIT {

    @Autowired
    private CheckClaimer claimer;

    @Autowired
    private AccountSuspensions suspensions;

    @Autowired
    private MonitorRepository monitors;

    @Autowired
    private MonitorService service;

    @Autowired
    private JdbcTemplate jdbc;

    private PastSchedule past;

    @BeforeEach
    void clearThePast() {
        past = new PastSchedule(jdbc);
        past.clear();
    }

    @AfterEach
    void unschedule() {
        past.clear();
    }

    @Test
    void aSuspendedMonitorDueIsNotClaimedAndTheOneNextToItIs() {
        UUID suspended = past.monitorDueAt(EPOCH);
        UUID other = past.monitorDueAt(EPOCH);
        UUID creator = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, email_verified_at, status, created_at, updated_at)
                VALUES (?, ?, 'Ana', '{bcrypt}not-a-real-hash', now(), 'DISABLED', now(), now())""", creator, creator + "@example.com");
        jdbc.update("UPDATE monitors SET created_by = ? WHERE id = ?", creator, suspended);

        new SuspendedMonitorsJob(suspensions, monitors, service).pauseSuspended();

        List<UUID> claimed = claimer.claim(10, EPOCH.plusSeconds(5)).stream()
                .map(check -> check.monitor().monitorId())
                .toList();
        assertThat(claimed).containsExactly(other);
    }
}
