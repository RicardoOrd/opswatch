package io.github.ricardoord.opswatch.monitoring.engine;

import static io.github.ricardoord.opswatch.monitoring.engine.PastSchedule.EPOCH;
import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * How many monitors are scheduled against one host (docs/security/ssrf-protection.md): the gauge, and the warning that
 * comes once per crossing of the threshold. The shared database holds the monitors of other tests, so each test uses a
 * host of its own and reads the baseline before adding to it; the shared context runs no engine, so each test builds
 * its own instance.
 */
@IntegrationTest
class MonitorHostConcentrationIT {

    @Autowired
    private JdbcClient jdbcClient;

    @Autowired
    private JdbcTemplate jdbc;

    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private final ListAppender<ILoggingEvent> events = new ListAppender<>();
    private final Logger logger = (Logger) LoggerFactory.getLogger(MonitorHostConcentration.class);
    private PastSchedule past;

    @BeforeEach
    void clearThePastAndListen() {
        past = new PastSchedule(jdbc);
        past.clear();
        events.start();
        logger.addAppender(events);
    }

    @AfterEach
    void stopListeningAndUnschedule() {
        logger.detachAppender(events);
        events.stop();
        past.clear();
    }

    /**
     * Scheduled, not paused, not deleted, and by host: the case, the port and the path do not make another host. N is
     * above whatever the other tests left, so that the largest group is this one.
     */
    @Test
    void publishesTheMostMonitorsScheduledAgainstOneHost() {
        MonitorHostConcentration concentration = concentration(1_000_000);
        int baseline = concentration.count();
        String host = "crowded-" + UUID.randomUUID() + ".example.com";
        int scheduled = baseline + 6;
        past.monitorsDueAt(scheduled - 2, EPOCH, 60, 10_000, PastSchedule.urlOf(host));
        past.monitorsDueAt(2, EPOCH, 60, 10_000, "https://" + host.toUpperCase() + ":8443/other?token=secret");
        UUID paused = past.monitorDueAt(EPOCH, host);
        past.unschedule(paused);
        UUID deleted = past.monitorDueAt(EPOCH, host);
        jdbc.update("UPDATE monitors SET deleted_at = now() WHERE id = ?", deleted);

        assertThat(concentration.count()).isEqualTo(scheduled);

        assertThat(meters.get(EngineMetrics.HOSTS_MAX_MONITORS).gauge().value()).isEqualTo((double) scheduled);
    }

    @Test
    void warnsOnceWhenAHostGoesAboveTheThresholdAndOnceWhenItComesBackDown() {
        MonitorHostConcentration concentration = concentration(3);
        String host = "target-" + UUID.randomUUID() + ".example.com";
        List<UUID> monitors = past.monitorsDueAt(3, EPOCH, 60, 10_000, PastSchedule.urlOf(host));

        // At the threshold, not above it
        concentration.count();
        assertThat(eventsOf(host)).isEmpty();

        monitors.add(past.monitorDueAt(EPOCH, host));
        concentration.count();
        assertThat(eventsOf(host)).singleElement().satisfies(event -> {
            assertThat(event.getLevel()).isEqualTo(Level.WARN);
            assertThat(keyValues(event))
                    .containsEntry("event.category", "security")
                    .containsEntry("event.action", "monitor.host_concentration")
                    .containsEntry("url.domain", host)
                    .containsEntry("monitors.count", "4");
            assertThat(event.getFormattedMessage()).contains(host).doesNotContain("://");
        });

        // Still above: not repeated every minute
        concentration.count();
        concentration.count();
        assertThat(eventsOf(host)).hasSize(1);

        past.unschedule(monitors.get(0));
        past.unschedule(monitors.get(1));
        concentration.count();
        assertThat(eventsOf(host)).hasSize(2).last().satisfies(event -> {
            assertThat(event.getLevel()).isEqualTo(Level.INFO);
            assertThat(keyValues(event))
                    .containsEntry("event.action", "monitor.host_concentration")
                    .containsEntry("url.domain", host)
                    .containsEntry("monitors.count", "2");
        });

        concentration.count();
        assertThat(eventsOf(host)).hasSize(2);

        // Above again: a new crossing
        past.monitorDueAt(EPOCH, host);
        past.monitorDueAt(EPOCH, host);
        concentration.count();
        assertThat(eventsOf(host))
                .hasSize(3)
                .last()
                .satisfies(event -> assertThat(event.getLevel()).isEqualTo(Level.WARN));
    }

    /** A host whose last monitor is deleted is no longer above anything: it says so once, with zero. */
    @Test
    void saysSoWhenTheHostLeavesTheScheduleAltogether() {
        MonitorHostConcentration concentration = concentration(1);
        String host = "gone-" + UUID.randomUUID() + ".example.com";
        List<UUID> monitors = past.monitorsDueAt(2, EPOCH, 60, 10_000, PastSchedule.urlOf(host));
        concentration.count();
        monitors.forEach(past::unschedule);

        concentration.count();
        concentration.count();

        assertThat(eventsOf(host)).hasSize(2).last().satisfies(event -> {
            assertThat(event.getLevel()).isEqualTo(Level.INFO);
            assertThat(keyValues(event)).containsEntry("monitors.count", "0");
        });
    }

    private MonitorHostConcentration concentration(int warning) {
        MonitoringEngineProperties properties = new MonitoringEngineProperties(
                true,
                Duration.ofSeconds(1),
                200,
                500,
                5,
                Duration.ofMillis(200),
                Duration.ofSeconds(5),
                Duration.ofSeconds(5),
                10,
                Duration.ofSeconds(5),
                warning,
                "OpsWatch-Test/0");
        return new MonitorHostConcentration(jdbcClient, properties, meters);
    }

    /** Only those of the host of the test: other tests leave hosts above the threshold in the shared database. */
    private List<ILoggingEvent> eventsOf(String host) {
        return events.list.stream()
                .filter(event -> host.equals(keyValues(event).get("url.domain")))
                .toList();
    }

    /** The key-value pairs of the event: the console pattern does not print them. */
    private static Map<String, String> keyValues(ILoggingEvent event) {
        return event.getKeyValuePairs().stream()
                .collect(Collectors.toMap(pair -> pair.key, pair -> String.valueOf(pair.value)));
    }
}
