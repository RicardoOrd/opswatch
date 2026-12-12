package io.github.ricardoord.opswatch.organization.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestEmails;
import io.github.ricardoord.opswatch.organization.InvitationEmailRequested;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.organization.web.InvitationKit.Caller;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.transaction.support.TransactionOperations;

/**
 * Creating, listing, reading, resending and revoking invitations through the real security chain, against PostgreSQL
 * and an SMTP server. Accepting them is in {@link InvitationAcceptApiIT}.
 */
@IntegrationTest
class InvitationApiIT {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ApplicationEventPublisher events;

    @Autowired
    private TransactionOperations transactions;

    private InvitationKit kit;

    @BeforeEach
    void setUp() {
        kit = new InvitationKit(mvc, jdbc);
    }

    @Test
    void invitingAnEmailWithAnAccountAndOneWithoutGivesTheSameAnswer() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller registered = kit.signedIn("Luis");
        String unknown = uniqueEmail();

        MvcTestResult withAccount =
                kit.invite(owner, org, "  " + registered.email().toUpperCase(Locale.ROOT) + " ", "VIEWER");
        MvcTestResult withoutAccount = kit.invite(owner, org, unknown, "VIEWER");

        assertThat(withAccount).hasStatus(201);
        assertThat(withoutAccount).hasStatus(201);
        UUID first = kit.invitationId(withAccount);
        UUID second = kit.invitationId(withoutAccount);
        assertThat(withAccount.getResponse().getHeader(HttpHeaders.LOCATION)).isEqualTo("/api/v1/invitations/" + first);
        assertThat(withoutAccount.getResponse().getHeader(HttpHeaders.LOCATION))
                .isEqualTo("/api/v1/invitations/" + second);
        // Same headers, apart from the one that names the invitation, and same body shape
        assertThat(withAccount.getResponse().getHeaderNames())
                .isEqualTo(withoutAccount.getResponse().getHeaderNames());
        assertThat(withAccount).bodyJson().extractingPath("$.email").isEqualTo(registered.email());
        for (MvcTestResult created : List.of(withAccount, withoutAccount)) {
            assertThat(created).bodyJson().extractingPath("$.organizationId").isEqualTo(org.toString());
            assertThat(created).bodyJson().extractingPath("$.role").isEqualTo("VIEWER");
            assertThat(created).bodyJson().extractingPath("$.status").isEqualTo("PENDING");
            assertThat(created)
                    .bodyJson()
                    .extractingPath("$.invitedBy")
                    .isEqualTo(owner.id().toString());
            assertThat(created).bodyJson().extractingPath("$.createdAt").isNotNull();
            assertThat(created).bodyJson().extractingPath("$.expiresAt").isNotNull();
        }
        assertThat(fields(withAccount)).isEqualTo(fields(withoutAccount)).doesNotContain("token");
        // Neither is a member until they accept
        assertThat(kit.getOrganization(registered, org)).hasStatus(404);
    }

    @Test
    void theInvitationEmailGoesToTheAddressWithATokenThatIsNotStoredInTheClear() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        String email = uniqueEmail();
        UUID id = kit.invitationId(kit.invite(owner, org, email, "MEMBER"));

        String token = kit.awaitToken(email, 1);

        assertThat(token).matches("oit_[A-Za-z0-9_-]{43}");
        String text = TestEmails.text(
                TestMailServer.messagesTo(email, InvitationKit.SUBJECT).getFirst());
        assertThat(text).contains("Ana invited you").contains("\"CharityLink\"").contains("the role MEMBER");
        // Only the hash, once the email went out
        byte[] stored = jdbc.queryForObject("SELECT token_hash FROM invitations WHERE id = ?", byte[].class, id);
        assertThat(stored).isEqualTo(OpaqueTokens.sha256(token));
        // And the token appears nowhere else: not in the row, not in the registry of events
        assertThat(count("SELECT count(*) FROM invitations i WHERE i::text LIKE ?", token))
                .isZero();
        assertThat(count("SELECT count(*) FROM event_publication WHERE serialized_event LIKE ?", token))
                .isZero();
        assertThat(count("SELECT count(*) FROM event_publication_archive WHERE serialized_event LIKE ?", token))
                .isZero();
        // The publication carries the id of the invitation and nothing else
        Awaitility.await()
                .atMost(Duration.ofSeconds(15))
                .untilAsserted(() -> assertThat(count(
                                "SELECT count(*) FROM event_publication_archive WHERE serialized_event LIKE ?",
                                id.toString()))
                        .isEqualTo(1));
    }

    @Test
    void invitingAMemberOrAnEmailWithAnInvitationPendingOrExpiredIsAConflict() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller viewer = kit.memberOf(org, Role.VIEWER);
        String email = uniqueEmail();

        assertThat(kit.invite(owner, org, viewer.email(), "MEMBER"))
                .hasStatus(409)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("conflict");
        UUID id = kit.invitationId(kit.invite(owner, org, email, "MEMBER"));
        assertThat(kit.invite(owner, org, email.toUpperCase(Locale.ROOT), "VIEWER"))
                .hasStatus(409)
                .bodyJson()
                .extractingPath("$.detail")
                .asString()
                .contains("Resend");
        // Expired is still pending: the way out is to resend it, not to invite again
        jdbc.update("UPDATE invitations SET expires_at = now() - interval '1 day' WHERE id = ?", id);
        assertThat(kit.invite(owner, org, email, "MEMBER")).hasStatus(409);
        // Revoked frees the email
        assertThat(kit.revoke(owner, id)).hasStatus(204);
        assertThat(kit.invite(owner, org, email, "MEMBER")).hasStatus(201);
    }

    @Test
    void pendingInvitationsCountTowardTheQuotaAndAnExpiredOneDoesNot() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        for (int i = 0; i < 40; i++) {
            kit.insertMember(org, kit.insertFiller(), Role.VIEWER);
        }
        List<UUID> pending = new ArrayList<>();
        for (int i = 0; i < 9; i++) {
            pending.add(kit.insertInvitation(org, owner.id(), uniqueEmail(), Role.VIEWER, Duration.ofDays(1)));
        }

        // 41 members and 9 pending: full
        assertThat(kit.invite(owner, org, uniqueEmail(), "VIEWER"))
                .hasStatus(422)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("quota-exceeded");
        jdbc.update("UPDATE invitations SET expires_at = now() - interval '1 day' WHERE id = ?", pending.getFirst());

        assertThat(kit.invite(owner, org, uniqueEmail(), "VIEWER")).hasStatus(201);
        assertThat(kit.invite(owner, org, uniqueEmail(), "VIEWER")).hasStatus(422);
    }

    @Test
    void anAdminCannotInviteAnAdminOrAnOwnerAndMembersAndViewersCannotInviteAnyone() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller admin = kit.memberOf(org, Role.ADMIN);
        Caller member = kit.memberOf(org, Role.MEMBER);
        Caller viewer = kit.memberOf(org, Role.VIEWER);

        assertThat(kit.invite(admin, org, uniqueEmail(), "OWNER"))
                .hasStatus(403)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("access-denied");
        assertThat(kit.invite(admin, org, uniqueEmail(), "ADMIN")).hasStatus(403);
        assertThat(kit.invite(admin, org, uniqueEmail(), "MEMBER")).hasStatus(201);
        assertThat(kit.invite(admin, org, uniqueEmail(), "VIEWER")).hasStatus(201);
        assertThat(kit.invite(owner, org, uniqueEmail(), "OWNER")).hasStatus(201);
        assertThat(kit.invite(owner, org, uniqueEmail(), "ADMIN")).hasStatus(201);
        assertThat(kit.invite(member, org, uniqueEmail(), "VIEWER")).hasStatus(403);
        assertThat(kit.invite(viewer, org, uniqueEmail(), "VIEWER")).hasStatus(403);
    }

    @Test
    void anAdminCannotReadResendOrRevokeAnInvitationToAnOwnerOrAnAdmin() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller admin = kit.memberOf(org, Role.ADMIN);
        UUID toOwner = kit.invitationId(kit.invite(owner, org, uniqueEmail(), "OWNER"));
        UUID toMember = kit.invitationId(kit.invite(owner, org, uniqueEmail(), "MEMBER"));

        assertThat(kit.get(admin, toOwner)).hasStatus(403);
        assertThat(kit.resend(admin, toOwner)).hasStatus(403);
        assertThat(kit.revoke(admin, toOwner)).hasStatus(403);
        assertThat(kit.get(admin, toMember)).hasStatus(200);
        assertThat(kit.resend(admin, toMember)).hasStatus(202);
        assertThat(kit.revoke(admin, toMember)).hasStatus(204);
        // The invitation to the owner is untouched
        assertThat(kit.get(owner, toOwner)).hasStatus(200);
    }

    @Test
    void theListShowsThePendingAndExpiredOnesOfTheOrganizationOnly() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        UUID pending = kit.insertInvitation(org, owner.id(), "b-" + uniqueEmail(), Role.MEMBER, Duration.ofDays(1));
        UUID expired = kit.insertInvitation(org, owner.id(), "a-" + uniqueEmail(), Role.VIEWER, Duration.ofDays(1));
        jdbc.update("UPDATE invitations SET expires_at = now() - interval '1 day' WHERE id = ?", expired);
        UUID revoked = kit.insertInvitation(org, owner.id(), uniqueEmail(), Role.VIEWER, Duration.ofDays(1));
        UUID accepted = kit.insertInvitation(org, owner.id(), uniqueEmail(), Role.VIEWER, Duration.ofDays(1));
        jdbc.update("UPDATE invitations SET revoked_at = now(), revoked_by = ? WHERE id = ?", owner.id(), revoked);
        jdbc.update("UPDATE invitations SET accepted_at = now(), accepted_by = ? WHERE id = ?", owner.id(), accepted);
        Caller other = kit.signedIn("Mallory");
        UUID otherOrg = kit.organizationOf(other);
        kit.insertInvitation(otherOrg, other.id(), uniqueEmail(), Role.VIEWER, Duration.ofDays(1));

        MvcTestResult result = kit.list(owner, org, "");

        assertThat(result).hasStatus(200);
        assertThat(result).bodyJson().extractingPath("$.page.totalElements").isEqualTo(2);
        assertThat(result)
                .bodyJson()
                .extractingPath("$.items[*].id")
                .isEqualTo(List.of(pending.toString(), expired.toString()));
        assertThat(result).bodyJson().extractingPath("$.items[*].status").isEqualTo(List.of("PENDING", "EXPIRED"));
        assertThat(kit.list(owner, org, "?sort=email,asc"))
                .bodyJson()
                .extractingPath("$.items[*].id")
                .isEqualTo(List.of(expired.toString(), pending.toString()));
        assertThat(kit.list(owner, org, "?size=1&page=1"))
                .bodyJson()
                .extractingPath("$.items[*].id")
                .isEqualTo(List.of(expired.toString()));
        assertThat(kit.list(owner, org, "?sort=role")).hasStatus(400);
    }

    @Test
    void whoMayListInvitationsIsWhoMayManageMembers() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        Caller admin = kit.memberOf(org, Role.ADMIN);
        Caller member = kit.memberOf(org, Role.MEMBER);
        Caller viewer = kit.memberOf(org, Role.VIEWER);
        Caller outsider = kit.signedIn("Mallory");

        assertThat(kit.list(admin, org, "")).hasStatus(200);
        assertThat(kit.list(member, org, "")).hasStatus(403);
        assertThat(kit.list(viewer, org, "")).hasStatus(403);
        assertThat(kit.list(outsider, org, "")).hasStatus(404);
    }

    @Test
    void someoneFromAnotherOrganizationGets404ForEveryInvitationOperationAndLearnsNothing() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        UUID id = kit.invitationId(kit.invite(owner, org, uniqueEmail(), "VIEWER"));
        Caller mallory = kit.signedIn("Mallory");
        kit.organizationOf(mallory);

        assertThat(kit.invite(mallory, org, uniqueEmail(), "VIEWER")).hasStatus(404);
        assertThat(kit.list(mallory, org, "")).hasStatus(404);
        for (MvcTestResult result : List.of(kit.get(mallory, id), kit.resend(mallory, id), kit.revoke(mallory, id))) {
            assertThat(result).hasStatus(404);
            String body = InvitationKit.body(result);
            // About the invitation, never about the organization it belongs to
            assertThat(body).doesNotContain(org.toString());
        }
        // Same answer as for an invitation that does not exist
        MvcTestResult missing = kit.get(mallory, UUID.randomUUID());
        assertThat(missing).hasStatus(404);
        // Nothing changed
        assertThat(kit.get(owner, id)).hasStatus(200);
    }

    @Test
    void resendingGivesANewExpiryAndAnInvitationThatWasAcceptedOrRevokedCannotBeResent() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        String email = uniqueEmail();
        UUID id = kit.invitationId(kit.invite(owner, org, email, "MEMBER"));
        kit.awaitToken(email, 1);
        jdbc.update("UPDATE invitations SET expires_at = now() - interval '1 hour' WHERE id = ?", id);
        assertThat(kit.get(owner, id)).bodyJson().extractingPath("$.status").isEqualTo("EXPIRED");

        assertThat(kit.resend(owner, id)).hasStatus(202);

        assertThat(kit.get(owner, id)).bodyJson().extractingPath("$.status").isEqualTo("PENDING");
        // A second email, with another token
        assertThat(kit.awaitToken(email, 2)).isNotEqualTo(kit.awaitToken(email, 1));
        UUID accepted = kit.insertInvitation(org, owner.id(), uniqueEmail(), Role.VIEWER, Duration.ofDays(1));
        jdbc.update("UPDATE invitations SET accepted_at = now(), accepted_by = ? WHERE id = ?", owner.id(), accepted);
        assertThat(kit.resend(owner, accepted)).hasStatus(404);
        assertThat(kit.revoke(owner, id)).hasStatus(204);
        assertThat(kit.resend(owner, id)).hasStatus(404);
    }

    @Test
    void revokingTakesTheInvitationOutOfEveryEndpoint() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        UUID id = kit.invitationId(kit.invite(owner, org, uniqueEmail(), "MEMBER"));

        assertThat(kit.revoke(owner, id)).hasStatus(204);

        assertThat(kit.get(owner, id)).hasStatus(404);
        assertThat(kit.revoke(owner, id)).hasStatus(404);
        assertThat(kit.list(owner, org, ""))
                .bodyJson()
                .extractingPath("$.page.totalElements")
                .isEqualTo(0);
        assertThat(jdbc.queryForObject("SELECT revoked_by FROM invitations WHERE id = ?", UUID.class, id))
                .isEqualTo(owner.id());
    }

    @Test
    void aDeletedOrganizationHasNoInvitationsToManage() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        UUID id = kit.invitationId(kit.invite(owner, org, uniqueEmail(), "MEMBER"));
        assertThat(mvc.delete()
                        .uri("/api/v1/organizations/" + org)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + owner.token())
                        .exchange())
                .hasStatus(204);

        assertThat(kit.invite(owner, org, uniqueEmail(), "MEMBER")).hasStatus(404);
        assertThat(kit.list(owner, org, "")).hasStatus(404);
        assertThat(kit.get(owner, id)).hasStatus(404);
        assertThat(kit.resend(owner, id)).hasStatus(404);
        assertThat(kit.revoke(owner, id)).hasStatus(404);
    }

    /**
     * What a retried publication meets: the invitation may have been revoked, may have expired or its organization may
     * have been deleted since it was created. The listener ends without sending and without leaving a token.
     */
    @Test
    void aPublicationForAnInvitationThatCanNoLongerBeAcceptedSendsNothing() {
        Caller owner = kit.signedIn("Ana");
        UUID deletedOrg = kit.organizationOf(owner);
        UUID liveOrg = kit.organizationOf(owner);
        String inDeleted = uniqueEmail();
        String revoked = uniqueEmail();
        String expired = uniqueEmail();
        UUID deletedId = kit.insertInvitation(deletedOrg, owner.id(), inDeleted, Role.MEMBER, Duration.ofDays(1));
        UUID revokedId = kit.insertInvitation(liveOrg, owner.id(), revoked, Role.MEMBER, Duration.ofDays(1));
        UUID expiredId = kit.insertInvitation(liveOrg, owner.id(), expired, Role.MEMBER, Duration.ofDays(1));
        jdbc.update("UPDATE organizations SET deleted_at = now() WHERE id = ?", deletedOrg);
        jdbc.update("UPDATE invitations SET revoked_at = now(), revoked_by = ? WHERE id = ?", owner.id(), revokedId);
        jdbc.update("UPDATE invitations SET expires_at = now() - interval '1 hour' WHERE id = ?", expiredId);

        for (UUID id : List.of(deletedId, revokedId, expiredId)) {
            transactions.executeWithoutResult(status -> events.publishEvent(new InvitationEmailRequested(id)));
        }

        // Each publication completed (it is in the archive), and nothing went out
        Awaitility.await().atMost(Duration.ofSeconds(15)).untilAsserted(() -> {
            for (UUID id : List.of(deletedId, revokedId, expiredId)) {
                assertThat(count(
                                "SELECT count(*) FROM event_publication_archive WHERE serialized_event LIKE ?",
                                id.toString()))
                        .isEqualTo(1);
            }
        });
        for (String email : List.of(inDeleted, revoked, expired)) {
            assertThat(TestMailServer.messagesTo(email, InvitationKit.SUBJECT)).isEmpty();
        }
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM invitations WHERE token_hash IS NOT NULL AND id IN (?, ?, ?)",
                        Long.class,
                        deletedId,
                        revokedId,
                        expiredId))
                .isZero();
    }

    @Test
    void invalidRequestsAreRejected() {
        Caller owner = kit.signedIn("Ana");
        UUID org = kit.organizationOf(owner);
        String url = "/api/v1/organizations/" + org + "/invitations";

        assertThat(kit.invite(owner, org, "not an email", "MEMBER")).hasStatus(400);
        assertThat(kit.invite(owner, org, "ana@example.com", "BOSS")).hasStatus(400);
        assertThat(kit.invite(owner, org, "a".repeat(250) + "@example.com", "MEMBER"))
                .hasStatus(400);
        for (String body : List.of(
                "{\"role\": \"MEMBER\"}",
                "{\"email\": \"luis@example.com\"}",
                "{\"email\": \"luis@example.com\", \"role\": \"MEMBER\", \"token\": \"x\"}",
                "{\"email\": \"luis\\r\\nBcc: x@example.com@example.com\", \"role\": \"MEMBER\"}")) {
            assertThat(mvc.post()
                            .uri(url)
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + owner.token())
                            .contentType("application/json")
                            .content(body)
                            .exchange())
                    .as(body)
                    .hasStatus(400);
        }
        assertThat(kit.list(owner, org, ""))
                .bodyJson()
                .extractingPath("$.page.totalElements")
                .isEqualTo(0);
    }

    @Test
    void theEndpointsNeedASessionAndAreDocumentedInOpenApi() {
        assertThat(mvc.post()
                        .uri("/api/v1/invitations/accept")
                        .contentType("application/json")
                        .content("{\"token\": \"oit_x\"}")
                        .exchange())
                .hasStatus(401);
        assertThat(mvc.get().uri("/api/v1/invitations/" + UUID.randomUUID()).exchange())
                .hasStatus(401);

        MvcTestResult docs = mvc.get().uri("/v3/api-docs").exchange();
        assertThat(docs)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/organizations/{orgId}/invitations'].post.responses")
                .asMap()
                .containsKeys("201", "400", "401", "403", "404", "409", "422", "429");
        assertThat(docs)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/organizations/{orgId}/invitations'].get.responses")
                .asMap()
                .containsKeys("200", "400", "401", "403", "404");
        assertThat(docs)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/invitations/{invitationId}/resend'].post.responses")
                .asMap()
                .containsKeys("202", "401", "403", "404", "429");
        assertThat(docs)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/invitations/accept'].post.responses")
                .asMap()
                .containsKeys("200", "400", "401", "409", "422");
    }

    private long count(String sql, String needle) {
        Long count = jdbc.queryForObject(sql, Long.class, "%" + needle + "%");
        return count == null ? 0 : count;
    }

    /** The names of the fields of the JSON body. */
    private static Set<String> fields(MvcTestResult result) {
        try {
            Map<String, Object> body = JsonPath.read(InvitationKit.body(result), "$");
            return body.keySet();
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }
}
