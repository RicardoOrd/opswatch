package io.github.ricardoord.opswatch.monitoring.engine;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.net.URI;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Measures how many monitors are scheduled against one host (docs/security/ssrf-protection.md), the signal that
 * several accounts aim OpsWatch at one target. Every minute it reads the URL of each scheduled monitor, groups them by
 * {@link TargetHost}, the key of the limit, and publishes the largest group as
 * {@code opswatch_monitor_hosts_max_monitors}. Computed in Java, not in SQL, so that the host is exactly the one the
 * limit uses.
 *
 * <p>When a host goes above {@code host-concentration-warning} it logs {@code monitor.host_concentration} at
 * {@code WARN}, and at {@code INFO} when it comes back down: once per crossing, not every minute while it stays above.
 * The host may be in the log; the URL, whose query may carry a token, never. What it remembers is in memory, so each
 * instance warns on its own.
 *
 * <p>Only where the engine runs: an instance that just serves the API has no use for it.
 */
@Component
@ConditionalOnBooleanProperty(name = "opswatch.monitoring.engine.enabled", matchIfMissing = true)
class MonitorHostConcentration {

    private static final Logger log = LoggerFactory.getLogger(MonitorHostConcentration.class);

    /** Only the column {@code url}: the rest of the monitor is not needed. */
    private static final String SCHEDULED_URLS = """
            SELECT m.url
            FROM monitors m
            JOIN monitor_state s ON s.monitor_id = m.id
            WHERE s.next_check_at IS NOT NULL
                AND m.deleted_at IS NULL""";

    private final JdbcClient jdbc;
    private final int warning;
    private final AtomicInteger largest = new AtomicInteger();

    /** The hosts above the threshold at the last count. */
    private Set<String> above = new HashSet<>();

    MonitorHostConcentration(JdbcClient jdbc, MonitoringEngineProperties properties, MeterRegistry meters) {
        this.jdbc = jdbc;
        this.warning = properties.hostConcentrationWarning();
        Gauge.builder(EngineMetrics.HOSTS_MAX_MONITORS, largest, AtomicInteger::get)
                .description("Most monitors scheduled against one host")
                .register(meters);
    }

    @Scheduled(fixedDelay = 1, timeUnit = TimeUnit.MINUTES)
    void scheduled() {
        count();
    }

    /** @return the most monitors scheduled against one host, also published as the gauge */
    synchronized int count() {
        Map<String, Integer> monitorsByHost = new HashMap<>();
        try (Stream<String> urls = jdbc.sql(SCHEDULED_URLS).query(String.class).stream()) {
            urls.forEach(url -> {
                String host = hostOf(url);
                if (host != null) {
                    monitorsByHost.merge(host, 1, Integer::sum);
                }
            });
        }
        int max = monitorsByHost.values().stream()
                .mapToInt(Integer::intValue)
                .max()
                .orElse(0);
        largest.set(max);
        warnOnCrossings(monitorsByHost);
        return max;
    }

    private void warnOnCrossings(Map<String, Integer> monitorsByHost) {
        Set<String> now = new HashSet<>();
        monitorsByHost.forEach((host, monitors) -> {
            if (monitors > warning) {
                now.add(host);
                if (!above.contains(host)) {
                    log.atWarn()
                            .addKeyValue("event.category", "security")
                            .addKeyValue("event.action", "monitor.host_concentration")
                            .addKeyValue("url.domain", host)
                            .addKeyValue("monitors.count", monitors)
                            .log("Host {} has {} monitors scheduled, above the {} that warn", host, monitors, warning);
                }
            }
        });
        for (String host : above) {
            if (!now.contains(host)) {
                int monitors = monitorsByHost.getOrDefault(host, 0);
                log.atInfo()
                        .addKeyValue("event.category", "security")
                        .addKeyValue("event.action", "monitor.host_concentration")
                        .addKeyValue("url.domain", host)
                        .addKeyValue("monitors.count", monitors)
                        .log(
                                "Host {} is back to {} monitors scheduled, within the {} that warn",
                                host,
                                monitors,
                                warning);
            }
        }
        above = now;
    }

    /** A saved URL always has a host; one that does not is skipped, not a reason to lose the count. */
    private static @Nullable String hostOf(String url) {
        try {
            return TargetHost.of(URI.create(url));
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }
}
