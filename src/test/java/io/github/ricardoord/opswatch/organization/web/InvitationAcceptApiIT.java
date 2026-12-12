package io.github.ricardoord.opswatch.organization.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestAccounts;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.organization.application.InvitationService;
import io.github.ricardoord.opswatch.organization.web.InvitationKit.Caller;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Supplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * Accepting an invitation with the token of the email, which the tests read from an SMTP server. Whoever it was sent to
 * joins with the role of the invitation; anyone else, and every token that cannot be used, gets the same
 * {@code invalid-token} and spends nothing.
 */
@IntegrationTest
class InvitationAcceptApiIT {

    private static final int REPETITIONS = 20;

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
    void thePersonInvitedWithoutAnAccountRegistersVerifiesAndJoinsWithTheRoleOfTheInvitation() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        String email = uniqueEmail();
        kit.invite(owner, org, email, "ADMIN");
        String token = kit.awaitToken(email, 1);

        // Registering with the invited email does not make anyone a member
        Caller luis = kit.registeredVerified(email);
        assertThat(kit.getOrganization(luis, org)).hasStatus(404);
        assertThat(membersOf(org)).isEqualTo(1);

        MvcTestResult accepted = kit.accept(luis, token);

        assertThat(accepted).hasStatus(200);
        assertThat(accepted).bodyJson().extractingPath("$.organizationId").isEqualTo(org.toString());
        assertThat(accepted).bodyJson().extractingPath("$.organizationName").isEqualTo("CharityLink");
        assertThat(accepted).bodyJson().extractingPath("$.role").isEqualTo("ADMIN");
        assertThat(accepted).bodyJson().extractingPath("$.joinedAt").isNotNull();
        assertThat(kit.getOrganization(luis, org))
                .bodyJson()
                .extractingPath("$.myRole")
                .isEqualTo("ADMIN");
        assertThat(kit.list(owner, org, ""))
                .bodyJson()
                .extractingPath("$.page.totalElements")
                .isEqualTo(0);
        assertThat(jdbc.queryForObject(
                        "SELECT accepted_by FROM invitations WHERE organization_id = ?", UUID.class, org))
                .isEqualTo(luis.id());
        // Once: the same token again, by anyone, is no use
        assertThat(kit.accept(luis, token))
                .hasStatus(400)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("invalid-token");
        assertThat(kit.accept(owner, token)).hasStatus(400);
        assertNoTokenInTheSecurityLog(token);
    }

    @Test
    void anotherAccountWithTheTokenGetsInvalidTokenAndTheInvitationSurvivesForWhoWasInvited() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller luis = kit.signedIn("Luis");
        kit.invite(owner, org, luis.email(), "MEMBER");
        String token = kit.awaitToken(luis.email(), 1);
        Caller mallory = kit.signedIn("Mallory");

        // The token leaked or was forwarded: the same answer as for a token that does not exist
        MvcTestResult stolen = kit.accept(mallory, token);
        MvcTestResult unknown = kit.accept(mallory, "oit_" + "A".repeat(43));
        assertThat(stolen).hasStatus(400).bodyJson().extractingPath("$.code").isEqualTo("invalid-token");
        // The same body, apart from the id of the request
        assertThat(withoutRequestId(stolen)).isEqualTo(withoutRequestId(unknown));
        assertThat(kit.getOrganization(mallory, org)).hasStatus(404);
        assertThat(jdbc.queryForObject(
                        "SELECT accepted_at FROM invitations WHERE organization_id = ? AND email = ?",
                        Object.class,
                        org,
                        luis.email()))
                .isNull();

        // Not spent: whoever it was meant for accepts afterwards
        assertThat(kit.accept(luis, token)).hasStatus(200);
        assertThat(kit.getOrganization(luis, org))
                .bodyJson()
                .extractingPath("$.myRole")
                .isEqualTo("MEMBER");
        assertNoTokenInTheSecurityLog(token);
    }

    @Test
    void anAccountThatHasNotVerifiedTheInvitedEmailCannotAcceptUntilItDoes() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        String email = uniqueEmail();
        kit.invite(owner, org, email, "VIEWER");
        String token = kit.awaitToken(email, 1);
        // Login refuses an unverified account, so this one has a session from before it lost the verification
        Caller squatter = kit.registeredVerified(email);
        jdbc.update("UPDATE users SET email_verified_at = NULL WHERE id = ?", squatter.id());

        assertThat(kit.accept(squatter, token))
                .hasStatus(400)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("invalid-token");
        assertThat(kit.getOrganization(squatter, org)).hasStatus(404);

        TestAccounts.verify(jdbc, email);
        assertThat(kit.accept(squatter, token)).hasStatus(200);
    }

    @Test
    void anExpiredOrRevokedInvitationAndAMalformedTokenAreInvalid() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller luis = kit.signedIn("Luis");
        UUID otherOrg = kit.organizationOf(owner);

        String expired = kit.insertInvitationWithToken(org, owner.id(), luis.email(), Role.MEMBER);
        jdbc.update("UPDATE invitations SET expires_at = now() - interval '1 hour' WHERE organization_id = ?", org);
        assertThat(kit.accept(luis, expired)).hasStatus(400);

        String revoked = kit.insertInvitationWithToken(otherOrg, owner.id(), luis.email(), Role.MEMBER);
        UUID revokedId =
                jdbc.queryForObject("SELECT id FROM invitations WHERE organization_id = ?", UUID.class, otherOrg);
        assertThat(kit.revoke(owner, revokedId)).hasStatus(204);
        assertThat(kit.accept(luis, revoked)).hasStatus(400);

        for (String token : List.of(
                "",
                "oit_",
                "ovt_" + "A".repeat(43),
                "oit_" + "A".repeat(42),
                "oit_" + "A".repeat(44),
                "oit_" + "A".repeat(42) + "=",
                "not a token")) {
            assertThat(kit.accept(luis, token)).as(token).hasStatus(400);
        }
        assertThat(InvitationKit.body(kit.accept(luis, "oit_" + "A".repeat(42) + "=")))
                .contains("invalid-token");
        assertThat(kit.accept(luis, "")).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
        assertThat(kit.getOrganization(luis, org)).hasStatus(404);
        assertThat(kit.getOrganization(luis, otherOrg)).hasStatus(404);
    }

    @Test
    void anInvitationToADeletedOrganizationCannotBeAccepted() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller luis = kit.signedIn("Luis");
        kit.invite(owner, org, luis.email(), "MEMBER");
        String token = kit.awaitToken(luis.email(), 1);
        assertThat(mvc.delete()
                        .uri("/api/v1/organizations/" + org)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + owner.token())
                        .exchange())
                .hasStatus(204);

        assertThat(kit.accept(luis, token))
                .hasStatus(400)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("invalid-token");
        assertThat(membersOf(org)).isEqualTo(1);
    }

    @Test
    void resendingKillsTheTokenOfTheEarlierEmailAndTheNewOneWorks() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller luis = kit.signedIn("Luis");
        UUID id = kit.invitationId(kit.invite(owner, org, luis.email(), "MEMBER"));
        String first = kit.awaitToken(luis.email(), 1);

        assertThat(kit.resend(owner, id)).hasStatus(202);

        // From the moment the resend commits, before the new email exists, the earlier token is dead
        assertThat(kit.accept(luis, first)).hasStatus(400);
        String second = kit.awaitToken(luis.email(), 2);
        assertThat(second).isNotEqualTo(first);
        assertThat(kit.accept(luis, first)).hasStatus(400);
        assertThat(kit.getOrganization(luis, org)).hasStatus(404);
        assertThat(kit.accept(luis, second)).hasStatus(200);
    }

    @Test
    void anExpiredInvitationWorksAgainAfterAResend() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller luis = kit.signedIn("Luis");
        UUID id = kit.invitationId(kit.invite(owner, org, luis.email(), "MEMBER"));
        String first = kit.awaitToken(luis.email(), 1);
        jdbc.update("UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE id = ?", id);
        assertThat(kit.accept(luis, first)).hasStatus(400);

        assertThat(kit.resend(owner, id)).hasStatus(202);

        assertThat(kit.accept(luis, kit.awaitToken(luis.email(), 2))).hasStatus(200);
    }

    @Test
    void someoneAlreadyAMemberGetsAConflictAndKeepsTheirRole() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller luis = kit.signedIn("Luis");
        String token = kit.insertInvitationWithToken(org, owner.id(), luis.email(), Role.MEMBER);
        // Added by another way (direct SQL) after the invitation went out
        kit.insertMember(org, luis.id(), Role.VIEWER);

        assertThat(kit.accept(luis, token))
                .hasStatus(409)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("conflict");
        assertThat(kit.getOrganization(luis, org))
                .bodyJson()
                .extractingPath("$.myRole")
                .isEqualTo("VIEWER");
    }

    @Test
    void theQuotaIsCheckedAgainWhenAcceptingWithoutCountingTheInvitationItself() {
        Caller owner = kit.signedIn("Ana");
        Caller bea = kit.signedIn("Bea");
        UUID org = kit.insertOrganization(owner.id());
        String token = kit.insertInvitationWithToken(org, owner.id(), bea.email(), Role.MEMBER);
        // Filled by another way after the invitation went out: 50 members, the owner included
        List<UUID> fillers = new ArrayList<>();
        for (int i = 0; i < 49; i++) {
            UUID filler = kit.insertFiller();
            kit.insertMember(org, filler, Role.VIEWER);
            fillers.add(filler);
        }

        assertThat(kit.accept(bea, token))
                .hasStatus(422)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("quota-exceeded");
        assertThat(kit.getOrganization(bea, org)).hasStatus(404);

        // The invitation was not spent: with room for one more, it works
        jdbc.update("DELETE FROM memberships WHERE organization_id = ? AND user_id = ?", org, fillers.getFirst());
        assertThat(kit.accept(bea, token)).hasStatus(200);
        assertThat(membersOf(org)).isEqualTo(50);
    }

    @Test
    void theOtherPendingInvitationsTakeRoomWhenAccepting() {
        Caller owner = kit.signedIn("Ana");
        Caller bea = kit.signedIn("Bea");
        UUID org = kit.insertOrganization(owner.id());
        String token = kit.insertInvitationWithToken(org, owner.id(), bea.email(), Role.MEMBER);
        for (int i = 0; i < 44; i++) {
            kit.insertMember(org, kit.insertFiller(), Role.VIEWER);
        }
        // 45 members and 5 other invitations alive: the 50 places are taken, and hers is not one more
        List<UUID> others = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            others.add(kit.insertInvitation(org, owner.id(), uniqueEmail(), Role.VIEWER, Duration.ofDays(1)));
        }

        assertThat(kit.accept(bea, token))
                .hasStatus(422)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("quota-exceeded");
        assertThat(kit.getOrganization(bea, org)).hasStatus(404);

        // One expired no longer counts, and she gets in
        jdbc.update("UPDATE invitations SET expires_at = now() - interval '1 day' WHERE id = ?", others.getFirst());
        assertThat(kit.accept(bea, token)).hasStatus(200);
        assertThat(membersOf(org)).isEqualTo(46);
    }

    @Test
    void twoSimultaneousAcceptancesOfOneTokenLeaveOneMembership() throws Exception {
        Caller owner = kit.signedIn("Ana");
        Caller luis = kit.signedIn("Luis");
        for (int repetition = 0; repetition < REPETITIONS; repetition++) {
            UUID org = kit.insertOrganization(owner.id());
            String token = kit.insertInvitationWithToken(org, owner.id(), luis.email(), Role.MEMBER);

            List<Integer> statuses = atOnce(() -> kit.accept(luis, token), () -> kit.accept(luis, token));

            assertThat(statuses).containsExactlyInAnyOrder(200, 400);
            assertThat(membersOf(org)).isEqualTo(2);
            assertThat(jdbc.queryForObject(
                            "SELECT count(*) FROM invitations WHERE organization_id = ? AND accepted_at IS NOT NULL",
                            Long.class,
                            org))
                    .isEqualTo(1);
        }
    }

    @Test
    void anAcceptanceAndARevocationAtTheSameTimeLeaveOneOfTheTwo() throws Exception {
        Caller owner = kit.signedIn("Ana");
        Caller luis = kit.signedIn("Luis");
        for (int repetition = 0; repetition < REPETITIONS; repetition++) {
            UUID org = kit.insertOrganization(owner.id());
            String token = kit.insertInvitationWithToken(org, owner.id(), luis.email(), Role.MEMBER);
            UUID id = jdbc.queryForObject("SELECT id FROM invitations WHERE organization_id = ?", UUID.class, org);

            List<Integer> statuses = atOnce(() -> kit.accept(luis, token), () -> kit.revoke(owner, id));

            // Accepted first: 200 and then the revocation finds nothing (404). Revoked first: 204 and then 400
            boolean accepted = statuses.equals(List.of(200, 404));
            boolean revoked = statuses.equals(List.of(400, 204));
            assertThat(accepted || revoked).as("statuses %s", statuses).isTrue();
            assertThat(membersOf(org)).isEqualTo(accepted ? 2 : 1);
            assertThat(jdbc.queryForObject(
                            "SELECT (accepted_at IS NOT NULL) <> (revoked_at IS NOT NULL) FROM invitations WHERE id = ?",
                            Boolean.class,
                            id))
                    .isTrue();
        }
    }

    @Test
    void aTokenIsNeverInTheResponseOfTheOtherEndpointsNorInTheSecurityLog() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        String email = uniqueEmail();
        MvcTestResult created = kit.invite(owner, org, email, "MEMBER");
        String token = kit.awaitToken(email, 1);
        UUID id = kit.invitationId(created);

        assertThat(InvitationKit.body(kit.get(owner, id))).doesNotContain(token).doesNotContain("oit_");
        assertThat(InvitationKit.body(kit.list(owner, org, "")))
                .doesNotContain(token)
                .doesNotContain("oit_");
        assertThat(TestMailServer.messagesTo(email, InvitationKit.SUBJECT)).hasSize(1);
        assertNoTokenInTheSecurityLog(token);
    }

    private void assertNoTokenInTheSecurityLog(String token) {
        assertThat(logs.list).isNotEmpty();
        for (ILoggingEvent event : logs.list) {
            assertThat(event.getFormattedMessage()).doesNotContain(token);
            assertThat(String.valueOf(event.getKeyValuePairs())).doesNotContain(token);
            assertThat(String.valueOf(event.getKeyValuePairs())).doesNotContain("@example.com");
        }
    }

    private static String withoutRequestId(MvcTestResult result) {
        return InvitationKit.body(result).replaceAll("\"requestId\":\"[^\"]*\"", "");
    }

    private long membersOf(UUID org) {
        Long count = jdbc.queryForObject("SELECT count(*) FROM memberships WHERE organization_id = ?", Long.class, org);
        return count == null ? 0 : count;
    }

    /** Both requests start together, behind a latch; the statuses in the order the requests were given. */
    private List<Integer> atOnce(Supplier<MvcTestResult> first, Supplier<MvcTestResult> second) throws Exception {
        try (ExecutorService executor = Executors.newFixedThreadPool(2)) {
            CountDownLatch start = new CountDownLatch(1);
            List<Future<Integer>> futures = new ArrayList<>();
            for (Supplier<MvcTestResult> request : List.of(first, second)) {
                futures.add(executor.submit(() -> {
                    start.await();
                    return request.get().getResponse().getStatus();
                }));
            }
            start.countDown();
            List<Integer> statuses = new ArrayList<>();
            for (Future<Integer> future : futures) {
                statuses.add(future.get());
            }
            return statuses;
        }
    }
}
