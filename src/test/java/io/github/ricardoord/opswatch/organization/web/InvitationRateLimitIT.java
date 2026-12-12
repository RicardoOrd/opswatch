package io.github.ricardoord.opswatch.organization.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.organization.application.InvitationService;
import io.github.ricardoord.opswatch.organization.web.InvitationKit.Caller;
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
 * The limits on creating and resending invitations (T-35): per organization and per user, shared by both operations.
 * Its own Spring context, with small limits instead of the high ones of the {@code test} profile.
 */
@IntegrationTest
@TestPropertySource(
        properties = {
            "opswatch.organization.invitations.rate-limit-per-organization=3/1h",
            "opswatch.organization.invitations.rate-limit-per-user=5/1h"
        })
class InvitationRateLimitIT {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    private InvitationKit kit;
    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();
    private final Logger serviceLog = (Logger) LoggerFactory.getLogger(InvitationService.class);

    @BeforeEach
    void setUp() {
        kit = new InvitationKit(mvc, jdbc);
        logs.start();
        serviceLog.addAppender(logs);
    }

    @AfterEach
    void tearDown() {
        serviceLog.detachAppender(logs);
    }

    @Test
    void theFourthInvitationInAnHourToOneOrganizationIsRejectedWithRetryAfter() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        for (int i = 0; i < 3; i++) {
            assertThat(kit.invite(owner, org, uniqueEmail(), "VIEWER")).hasStatus(201);
        }

        MvcTestResult rejected = kit.invite(owner, org, uniqueEmail(), "VIEWER");

        assertThat(rejected).hasStatus(429);
        assertThat(rejected).bodyJson().extractingPath("$.code").isEqualTo("rate-limited");
        assertThat(Long.parseLong(rejected.getResponse().getHeader(HttpHeaders.RETRY_AFTER)))
                .isBetween(1L, 3600L);
        assertThat(reasons()).containsExactly("invitations-per-organization");
        assertThat(kit.list(owner, org, ""))
                .bodyJson()
                .extractingPath("$.page.totalElements")
                .isEqualTo(3);
        // Another organization of the same user still has room
        assertThat(kit.invite(owner, kit.organizationOf(owner), uniqueEmail(), "VIEWER"))
                .hasStatus(201);
    }

    @Test
    void resendingSpendsTheSameLimitAsInviting() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        UUID id = kit.invitationId(kit.invite(owner, org, uniqueEmail(), "VIEWER"));
        assertThat(kit.resend(owner, id)).hasStatus(202);
        assertThat(kit.resend(owner, id)).hasStatus(202);

        assertThat(kit.resend(owner, id)).hasStatus(429);
        assertThat(kit.invite(owner, org, uniqueEmail(), "VIEWER")).hasStatus(429);
    }

    @Test
    void aUserCannotGetAroundTheLimitOfAnOrganizationWithSeveralOfThem() {
        Caller owner = kit.signedIn("Ana");
        UUID first = kit.organizationOf(owner);
        UUID second = kit.organizationOf(owner);
        for (int i = 0; i < 3; i++) {
            assertThat(kit.invite(owner, first, uniqueEmail(), "VIEWER")).hasStatus(201);
        }
        for (int i = 0; i < 2; i++) {
            assertThat(kit.invite(owner, second, uniqueEmail(), "VIEWER")).hasStatus(201);
        }

        // The second organization has sent two of its three, but this user has sent five of five
        assertThat(kit.invite(owner, second, uniqueEmail(), "VIEWER")).hasStatus(429);
        assertThat(reasons()).containsExactly("invitations-per-user");
    }

    @Test
    void whoMayNotInviteNeverSpendsTheLimitsOfTheOrganizationOrAnyoneElse() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller viewer = kit.memberOf(org, io.github.ricardoord.opswatch.organization.Role.VIEWER);
        Caller outsider = kit.signedIn("Mallory");
        UUID id = kit.invitationId(kit.invite(owner, org, uniqueEmail(), "MEMBER"));

        for (int i = 0; i < 10; i++) {
            assertThat(kit.invite(viewer, org, uniqueEmail(), "VIEWER")).hasStatus(403);
            assertThat(kit.invite(outsider, org, uniqueEmail(), "VIEWER")).hasStatus(404);
            assertThat(kit.resend(viewer, id)).hasStatus(403);
            assertThat(kit.resend(outsider, id)).hasStatus(404);
        }

        // Two of the organization's three are left
        assertThat(kit.invite(owner, org, uniqueEmail(), "VIEWER")).hasStatus(201);
        assertThat(kit.invite(owner, org, uniqueEmail(), "VIEWER")).hasStatus(201);
        assertThat(kit.invite(owner, org, uniqueEmail(), "VIEWER")).hasStatus(429);
    }

    /** The limit that was reached each time, from the security events. Rejected requests log once per burst. */
    private List<String> reasons() {
        return logs.list.stream()
                .filter(event -> event.getKeyValuePairs().stream()
                        .anyMatch(pair ->
                                pair.key.equals("event.action") && "org.invitation.rate_limited".equals(pair.value)))
                .flatMap(event -> event.getKeyValuePairs().stream()
                        .filter(pair -> pair.key.equals("event.reason"))
                        .map(pair -> String.valueOf(pair.value)))
                .toList();
    }
}
