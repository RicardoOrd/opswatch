package io.github.ricardoord.opswatch.notification.web;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.notification.application.RecipientConfirmations;
import io.github.ricardoord.opswatch.notification.web.RecipientKit.Caller;
import io.github.ricardoord.opswatch.notification.web.RecipientKit.Organization;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.util.List;
import java.util.UUID;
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
 * The limits on asking the recipients of a channel to confirm (T-35): one request per address and organization every 24
 * hours, 20 an hour per organization and per user (here 3 and 5), shared by creating a channel, changing its recipients and
 * resending, and 10 a minute per client address to confirm (here 3). Its own Spring context, with small limits instead of
 * the high ones of the {@code test} profile. {@link RecipientOptOutRateLimitIT} uses the same one.
 */
@IntegrationTest
@TestPropertySource(
        properties = {
            "opswatch.notification.recipients.rate-limit-per-organization=3/1h",
            "opswatch.notification.recipients.rate-limit-per-user=5/1h",
            "opswatch.notification.recipients.confirm-per-ip=3/1m",
            // The same set as RecipientOptOutRateLimitIT, so both share one Spring context
            "opswatch.notification.recipients.unsubscribe-per-ip=3/1m",
            "opswatch.notification.recipients.one-click-per-ip=4/1m"
        })
class RecipientConfirmationRateLimitIT {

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

    /** The 24 hours and the budget work on what is asked for, not on what is typed. */
    @Test
    void anAddressRemovedAndAddedBackIsNotAskedForAgainInADay() {
        Organization org = kit.organization();
        String address = RecipientKit.address();
        String other = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", address);
        kit.awaitToken(address, 1);

        assertThat(kit.patchRecipients(org.owner(), channel, other)).hasStatus(200);
        kit.awaitToken(other, 1);
        assertThat(kit.patchRecipients(org.owner(), channel, address, other)).hasStatus(200);

        // Both rows were asked for once, and the second change asked for nothing: it did not spend the budget either
        assertThat(requestsOf(org.id())).isEqualTo(2);
        assertThat(kit.emailsTo(address)).isOne();
        assertThat(kit.emailsTo(other)).isOne();
        assertThat(reasons()).isEmpty();
    }

    @Test
    void whenTheBudgetOfTheOrganizationRunsOutTheChannelIsSavedAnyway() {
        Organization org = kit.organization();
        String[] addresses = {
            RecipientKit.address(), RecipientKit.address(), RecipientKit.address(), RecipientKit.address()
        };

        MvcTestResult created = kit.createEmailChannel(org.owner(), org.id(), "Guardia", addresses);

        assertThat(created).hasStatus(201);
        assertThat(created)
                .bodyJson()
                .extractingPath("$.email.recipients[*].confirmed")
                .isEqualTo(List.of(false, false, false, false));
        // The first three fit; the fourth stays pending without a request
        assertThat(requestsOf(org.id())).isEqualTo(3);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM recipient_confirmations WHERE organization_id = ? AND requested_at IS NULL",
                        Integer.class,
                        org.id()))
                .isOne();
        assertThat(reasons()).containsExactly("per-organization");
        for (int i = 0; i < 3; i++) {
            kit.awaitToken(addresses[i], 1);
        }
    }

    @Test
    void removingAndAddingBackDoesNotGetAroundTheBudget() {
        Organization org = kit.organization();
        String a = RecipientKit.address();
        String b = RecipientKit.address();
        String c = RecipientKit.address();
        String d = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", a, b, c);
        // The listener sends after the commit, on its own thread, and only to an address the channel still lists: wait
        // for the three emails before b and c leave the channel, or one of them may never be sent
        for (String address : List.of(a, b, c)) {
            kit.awaitToken(address, 1);
        }
        assertThat(kit.patchRecipients(org.owner(), channel, a)).hasStatus(200);
        assertThat(kit.patchRecipients(org.owner(), channel, a, b, c)).hasStatus(200);

        // Room for none: a new address is saved with the channel and not asked for
        assertThat(kit.patchRecipients(org.owner(), channel, a, b, c, d)).hasStatus(200);

        assertThat(requestsOf(org.id())).isEqualTo(3);
        assertThat(kit.emailsTo(a)).isOne();
        assertThat(kit.emailsTo(b)).isOne();
        assertThat(kit.emailsTo(c)).isOne();
        assertThat(reasons()).containsExactly("per-organization");
        assertThat(kit.emailsTo(d)).isZero();
    }

    @Test
    void aResendWithSomethingToAskAndNoBudgetGets429WithRetryAfter() {
        Organization org = kit.organization();
        String[] addresses = {
            RecipientKit.address(), RecipientKit.address(), RecipientKit.address(), RecipientKit.address()
        };
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", addresses);

        MvcTestResult rejected = kit.resend(org.owner(), channel);

        assertThat(rejected).hasStatus(429);
        assertThat(rejected).bodyJson().extractingPath("$.code").isEqualTo("rate-limited");
        // Until the oldest of the three requests leaves the hour
        assertThat(Long.parseLong(rejected.getResponse().getHeader(HttpHeaders.RETRY_AFTER)))
                .isBetween(3500L, 3600L);
        assertThat(requestsOf(org.id())).isEqualTo(3);
        // The room comes back as the requests leave the period: the oldest one is now two hours old
        jdbc.update("""
                UPDATE recipient_confirmations SET requested_at = now() - interval '2 hours'
                WHERE id = (SELECT id FROM recipient_confirmations WHERE organization_id = ? AND requested_at IS NOT NULL
                            ORDER BY requested_at LIMIT 1)""", org.id());
        assertThat(kit.resend(org.owner(), channel)).hasStatus(202);
        // The address that had no request now has one
        kit.awaitToken(addresses[3], 1);
    }

    @Test
    void aResendWithNothingToAskIsAcceptedEvenIfTheBudgetIsSpent() {
        Organization org = kit.organization();
        Caller member = kit.member(org.id(), Role.ADMIN);
        String[] addresses = {RecipientKit.address(), RecipientKit.address(), RecipientKit.address()};
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", addresses);

        // All three were asked for in the last day, so the resend has nothing to ask
        assertThat(kit.resend(org.owner(), channel)).hasStatus(202);
        assertThat(kit.resend(member, channel)).hasStatus(202);
        assertThat(reasons()).isEmpty();
    }

    @Test
    void aUserCannotGetAroundTheBudgetOfAnOrganizationWithSeveralOfThem() {
        Caller owner = kit.user(true);
        Organization first = kit.organizationOf(owner);
        Organization second = kit.organizationOf(owner);
        kit.createdEmailChannel(
                owner, first.id(), "Guardia", RecipientKit.address(), RecipientKit.address(), RecipientKit.address());
        kit.createdEmailChannel(owner, second.id(), "Guardia", RecipientKit.address(), RecipientKit.address());

        // The second organization has asked for two of its three, but this user has asked for five of five
        String late = RecipientKit.address();
        MvcTestResult created = kit.createEmailChannel(owner, second.id(), "Another", late);

        assertThat(created).hasStatus(201);
        assertThat(requestsOf(second.id())).isEqualTo(2);
        assertThat(kit.emailsTo(late)).isZero();
        assertThat(reasons()).containsExactly("per-user");
        // Another user of the second organization still has room in the organization's budget
        Caller other = kit.member(second.id(), Role.ADMIN);
        String fresh = RecipientKit.address();
        assertThat(kit.createEmailChannel(other, second.id(), "Third", fresh)).hasStatus(201);
        assertThat(requestsOf(second.id())).isEqualTo(3);
        kit.awaitToken(fresh, 1);
    }

    @Test
    void whoMayNotChangeTheChannelNeverSpendsTheBudget() {
        Organization org = kit.organization();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", RecipientKit.address());
        Caller viewer = kit.member(org.id(), Role.VIEWER);
        Caller outsider = kit.user(true);

        for (int i = 0; i < 10; i++) {
            assertThat(kit.resend(viewer, channel)).hasStatus(403);
            assertThat(kit.resend(outsider, channel)).hasStatus(404);
            assertThat(kit.patchRecipients(viewer, channel, RecipientKit.address()))
                    .hasStatus(403);
        }

        // Two of the organization's three are left
        assertThat(kit.createEmailChannel(org.owner(), org.id(), "Two", RecipientKit.address(), RecipientKit.address()))
                .hasStatus(201);
        assertThat(requestsOf(org.id())).isEqualTo(3);
        assertThat(reasons()).isEmpty();
    }

    @Test
    void theFourthAttemptToConfirmInAMinuteFromTheSameAddressGets429() {
        for (int i = 0; i < 3; i++) {
            assertThat(kit.confirm(OpaqueTokens.newValue("oct_"))).hasStatus(400);
        }

        MvcTestResult rejected = kit.confirm(OpaqueTokens.newValue("oct_"));

        assertThat(rejected).hasStatus(429);
        assertThat(rejected).bodyJson().extractingPath("$.code").isEqualTo("rate-limited");
        assertThat(Long.parseLong(rejected.getResponse().getHeader(HttpHeaders.RETRY_AFTER)))
                .isBetween(1L, 60L);
        assertThat(reasons()).contains("per-ip");
    }

    /** The addresses of the organization that have been asked for. */
    private int requestsOf(UUID organization) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM recipient_confirmations WHERE organization_id = ? AND requested_at IS NOT NULL",
                Integer.class,
                organization);
    }

    /** The limit that was reached each time, from the security events. Rejected requests log once per burst. */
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
