package io.github.ricardoord.opswatch.notification.web;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.notification.application.RecipientConfirmations;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * The limits by client address of the opt-out of the recipients (OW-049): {@code unsubscribe} and {@code resubscribe}
 * share 10 attempts a minute (here 3), and the one-click request has its own, higher (here 4). The properties are exactly
 * those of {@link RecipientConfirmationRateLimitIT}, so that both share one Spring context: another set would open
 * another pool of connections to PostgreSQL. The limiters live as long as the context, so each limit is exhausted in one
 * test only.
 */
@IntegrationTest
@TestPropertySource(
        properties = {
            "opswatch.notification.recipients.rate-limit-per-organization=3/1h",
            "opswatch.notification.recipients.rate-limit-per-user=5/1h",
            "opswatch.notification.recipients.confirm-per-ip=3/1m",
            // The same set as RecipientConfirmationRateLimitIT, so both share one Spring context
            "opswatch.notification.recipients.unsubscribe-per-ip=3/1m",
            "opswatch.notification.recipients.one-click-per-ip=4/1m"
        })
class RecipientOptOutRateLimitIT {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    private RecipientKit kit;

    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();
    private final Logger serviceLog = (Logger) LoggerFactory.getLogger(RecipientConfirmations.class);

    @BeforeEach
    void setUp() {
        kit = new RecipientKit(mvc, jdbc, tokens);
        logs.start();
        serviceLog.addAppender(logs);
    }

    @AfterEach
    void tearDown() {
        serviceLog.detachAppender(logs);
    }

    @Test
    void theLimitsAreSeparateAndTheFourthAttemptOfEachInAMinuteGets429() {
        // unsubscribe and resubscribe count together: three attempts, whichever endpoint
        assertThat(kit.unsubscribe(OpaqueTokens.newValue("ous_"))).hasStatus(400);
        assertThat(kit.resubscribe(OpaqueTokens.newValue("ous_"))).hasStatus(400);
        assertThat(kit.unsubscribe(OpaqueTokens.newValue("ous_"))).hasStatus(400);

        MvcTestResult unsubscribeRejected = kit.unsubscribe(OpaqueTokens.newValue("ous_"));
        MvcTestResult resubscribeRejected = kit.resubscribe(OpaqueTokens.newValue("ous_"));

        for (MvcTestResult rejected : List.of(unsubscribeRejected, resubscribeRejected)) {
            assertThat(rejected).hasStatus(429);
            assertThat(rejected).bodyJson().extractingPath("$.code").isEqualTo("rate-limited");
            assertThat(Long.parseLong(rejected.getResponse().getHeader(HttpHeaders.RETRY_AFTER)))
                    .isBetween(1L, 60L);
        }
        // The one-click request has its own limit: four attempts, the fifth is rejected
        for (int i = 0; i < 4; i++) {
            assertThat(kit.oneClick(OpaqueTokens.newValue("ouc_"))).hasStatus(400);
        }
        MvcTestResult oneClickRejected = kit.oneClick(OpaqueTokens.newValue("ouc_"));
        assertThat(oneClickRejected).hasStatus(429);
        assertThat(oneClickRejected).bodyJson().extractingPath("$.code").isEqualTo("rate-limited");
        assertThat(Long.parseLong(oneClickRejected.getResponse().getHeader(HttpHeaders.RETRY_AFTER)))
                .isBetween(1L, 60L);
        // Exhausting one does not give back the other, and a limit of the confirmation is another one again
        assertThat(kit.unsubscribe(OpaqueTokens.newValue("ous_"))).hasStatus(429);
        // Once per burst: a limiter that was exhausted logs the first rejection only
        assertThat(reasons()).isNotEmpty().allMatch("per-ip"::equals);
    }

    private List<String> reasons() {
        return logs.list.stream()
                .filter(event -> event.getKeyValuePairs().stream()
                        .anyMatch(pair -> pair.key.equals("event.action")
                                && "notification.recipient.rate_limited".equals(pair.value)))
                .flatMap(event -> event.getKeyValuePairs().stream()
                        .filter(pair -> pair.key.equals("event.reason"))
                        .map(pair -> String.valueOf(pair.value)))
                .toList();
    }
}
