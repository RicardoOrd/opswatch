package io.github.ricardoord.opswatch.monitoring.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.monitoring.application.SuspendedMonitorsFixtures.Org;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.TestPropertySource;

/**
 * The job switched on, as in a deployment: nobody calls it, and a monitor of a disabled account ends paused. A context of
 * its own, closed after the class: while it is open the job pauses the monitors of every disabled account of the shared
 * database, which is what the other tests must not see.
 */
@IntegrationTest
@TestPropertySource(
        properties = {"opswatch.monitoring.suspension.enabled=true", "opswatch.monitoring.suspension.interval=100ms"})
@DirtiesContext
class SuspendedMonitorsSchedulingIT {

    @Autowired
    private SuspendedMonitorsJob job;

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void aMonitorOfADisabledAccountIsPausedWithNobodyCallingTheJob() {
        assertThat(job).isNotNull();
        SuspendedMonitorsFixtures data = new SuspendedMonitorsFixtures(jdbc);
        Org org = data.organization();
        data.member(org, data.account("ACTIVE"), "OWNER");
        UUID monitor = data.monitor(org, data.account("DISABLED"));

        await().atMost(Duration.ofSeconds(20))
                .untilAsserted(() -> assertThat(jdbc.queryForObject(
                                "SELECT status FROM monitor_state WHERE monitor_id = ?", String.class, monitor))
                        .isEqualTo("PAUSED"));
    }
}
