package io.github.ricardoord.opswatch.audit;

import static io.github.ricardoord.opswatch.audit.AuditKit.details;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.audit.AuditKit.Caller;
import io.github.ricardoord.opswatch.audit.AuditKit.Row;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeTokens;
import io.github.ricardoord.opswatch.organization.Role;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * Every action of the catalog, done through the API of its module, leaves its entry: who did it, to what, the details
 * and the request. What changes nothing leaves nothing (T-07).
 */
@IntegrationTest
class AuditActionsIT {

    private static final Duration CASCADE = Duration.ofSeconds(20);
    private static final String WEBHOOK = "https://" + AuditKit.WEBHOOK_HOST + "/hooks/one";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    @Autowired
    private UnsubscribeTokens unsubscribeTokens;

    private AuditKit kit;

    @BeforeEach
    void createTheKit() {
        kit = new AuditKit(mvc, jdbc, tokens);
    }

    @Test
    void renamingAnOrganizationKeepsBothNamesAndOnlyWhenTheNameChanges() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");

        assertThat(kit.rename(owner, organization, "Charity Link")).hasStatus(200);

        Row entry = kit.only(organization, "organization.updated");
        assertThat(entry.actor()).isEqualTo(owner.id());
        assertThat(entry.targetType()).isEqualTo("organization");
        assertThat(entry.targetId()).isEqualTo(organization);
        assertThat(entry.details()).isEqualTo(details("name", details("from", "CharityLink", "to", "Charity Link")));
        assertThat(entry.requestId()).isEqualTo(kit.lastRequestId());

        // The same name, with the spaces a typing slip leaves, changes nothing
        assertThat(kit.rename(owner, organization, " Charity Link ")).hasStatus(200);
        assertThat(kit.entries(organization, "organization.updated")).hasSize(1);
    }

    @Test
    void aFailedRenameLeavesNothing() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller member = kit.memberOf(organization, Role.MEMBER);

        assertThat(kit.rename(member, organization, "Hijacked")).hasStatus(403);

        assertThat(kit.entries(organization)).isEmpty();
    }

    @Test
    void anInvitationLeavesEntriesForItsCreationItsAcceptanceAndItsRevocation() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller invitee = kit.user("Luis");

        UUID invitation = kit.invited(owner, organization, invitee.email(), Role.ADMIN);

        Row created = kit.only(organization, "invitation.created");
        assertThat(created.actor()).isEqualTo(owner.id());
        assertThat(created.targetType()).isEqualTo("invitation");
        assertThat(created.targetId()).isEqualTo(invitation);
        assertThat(created.details()).isEqualTo(details("role", "ADMIN"));
        assertThat(created.requestId()).isEqualTo(kit.lastRequestId());

        assertThat(kit.accept(invitee, kit.invitationToken(invitee.email()))).hasStatus(200);

        Row joined = kit.only(organization, "member.joined");
        assertThat(joined.actor()).isEqualTo(invitee.id());
        assertThat(joined.targetType()).isEqualTo("member");
        assertThat(joined.targetId()).isEqualTo(invitee.id());
        assertThat(joined.details()).isEqualTo(details("role", "ADMIN", "invitationId", invitation.toString()));
        assertThat(joined.requestId()).isEqualTo(kit.lastRequestId());

        Caller other = kit.user("Eva");
        UUID pending = kit.invited(owner, organization, other.email(), Role.MEMBER);
        assertThat(kit.revokeInvitation(owner, pending)).hasStatus(204);

        List<Row> revoked = kit.entries(organization, "invitation.revoked");
        assertThat(revoked).singleElement().satisfies(row -> {
            assertThat(row.actor()).isEqualTo(owner.id());
            assertThat(row.targetId()).isEqualTo(pending);
            assertThat(row.details()).isEqualTo(details("reason", "manual"));
            assertThat(row.requestId()).isEqualTo(kit.lastRequestId());
        });
        // Revoking it again finds nothing to revoke: no second entry
        assertThat(kit.revokeInvitation(owner, pending)).hasStatus(404);
        assertThat(kit.entries(organization, "invitation.revoked")).hasSize(1);
    }

    @Test
    void aTokenThatDoesNotWorkLeavesNoAcceptance() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller stranger = kit.user("Mallory");
        Caller invitee = kit.user("Luis");
        kit.invited(owner, organization, invitee.email(), Role.MEMBER);
        String token = kit.invitationToken(invitee.email());

        // The account is not the one invited
        assertThat(kit.accept(stranger, token)).hasStatus(400);

        assertThat(kit.entries(organization, "member.joined")).isEmpty();
    }

    @Test
    void aRoleChangeKeepsBothRolesAndWhoMadeIt() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller member = kit.memberOf(organization, Role.MEMBER);

        assertThat(kit.changeRole(owner, organization, member.id(), Role.ADMIN)).hasStatus(200);

        Row promoted = kit.only(organization, "member.role_changed");
        assertThat(promoted.actor()).isEqualTo(owner.id());
        assertThat(promoted.targetType()).isEqualTo("member");
        assertThat(promoted.targetId()).isEqualTo(member.id());
        assertThat(promoted.details()).isEqualTo(details("from", "MEMBER", "to", "ADMIN"));
        assertThat(promoted.requestId()).isEqualTo(kit.lastRequestId());

        // Going down, by oneself: the member is the actor
        assertThat(kit.changeRole(member, organization, member.id(), Role.VIEWER))
                .hasStatus(200);

        List<Row> changes = kit.entries(organization, "member.role_changed");
        assertThat(changes).hasSize(2);
        assertThat(changes.get(1).actor()).isEqualTo(member.id());
        assertThat(changes.get(1).details()).isEqualTo(details("from", "ADMIN", "to", "VIEWER"));
    }

    @Test
    void theSameRoleOrARefusedChangeLeavesNothing() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller member = kit.memberOf(organization, Role.MEMBER);

        assertThat(kit.changeRole(owner, organization, member.id(), Role.MEMBER))
                .hasStatus(200);
        // Nobody raises their own role, and the last OWNER stays one
        assertThat(kit.changeRole(member, organization, member.id(), Role.ADMIN))
                .hasStatus(403);
        assertThat(kit.changeRole(owner, organization, owner.id(), Role.VIEWER)).hasStatus(409);

        assertThat(kit.entries(organization, "member.role_changed")).isEmpty();
    }

    @Test
    void removingAMemberIsToldApartFromLeaving() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller removed = kit.memberOf(organization, Role.MEMBER);
        Caller leaving = kit.memberOf(organization, Role.ADMIN);

        assertThat(kit.removeMember(owner, organization, removed.id())).hasStatus(204);

        Row removal = kit.only(organization, "member.removed");
        assertThat(removal.actor()).isEqualTo(owner.id());
        assertThat(removal.targetId()).isEqualTo(removed.id());
        assertThat(removal.details()).isEqualTo(details("role", "MEMBER"));
        assertThat(removal.requestId()).isEqualTo(kit.lastRequestId());

        assertThat(kit.removeMember(leaving, organization, leaving.id())).hasStatus(204);

        Row departure = kit.only(organization, "member.left");
        assertThat(departure.actor()).isEqualTo(leaving.id());
        assertThat(departure.targetId()).isEqualTo(leaving.id());
        assertThat(departure.details()).isEqualTo(details("role", "ADMIN"));
        assertThat(kit.entries(organization, "member.removed")).hasSize(1);

        // Whoever is not a member any more cannot be removed again
        assertThat(kit.removeMember(owner, organization, removed.id())).hasStatus(404);
        assertThat(kit.entries(organization, "member.removed")).hasSize(1);
    }

    /** T-11: what a demoted or removed inviter made stops working, and the log says who made it stop. */
    @Test
    void theInvitationsOfSomeoneWhoLostThePermissionAreRevokedByWhoTookItAway() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller admin = kit.memberOf(organization, Role.ADMIN);
        Caller guest = kit.user("Luis");
        UUID invitation = kit.invited(admin, organization, guest.email(), Role.MEMBER);

        assertThat(kit.changeRole(owner, organization, admin.id(), Role.VIEWER)).hasStatus(200);

        assertThat(kit.entries(organization, "invitation.revoked"))
                .singleElement()
                .satisfies(row -> {
                    assertThat(row.actor()).isEqualTo(owner.id());
                    assertThat(row.targetId()).isEqualTo(invitation);
                    assertThat(row.details()).isEqualTo(details("reason", "inviter-lost-permission"));
                    assertThat(row.requestId()).isEqualTo(kit.lastRequestId());
                });
        assertThat(kit.only(organization, "member.role_changed").targetId()).isEqualTo(admin.id());
    }

    @Test
    void leavingRevokesTheInvitationsOfWhoLeftWithThemselvesAsActor() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller admin = kit.memberOf(organization, Role.ADMIN);
        Caller guest = kit.user("Luis");
        UUID invitation = kit.invited(admin, organization, guest.email(), Role.MEMBER);

        assertThat(kit.removeMember(admin, organization, admin.id())).hasStatus(204);

        assertThat(kit.entries(organization, "invitation.revoked"))
                .singleElement()
                .satisfies(row -> {
                    assertThat(row.actor()).isEqualTo(admin.id());
                    assertThat(row.targetId()).isEqualTo(invitation);
                    assertThat(row.details()).isEqualTo(details("reason", "inviter-lost-permission"));
                });
    }

    @Test
    void deletingAProjectWithItsMonitorAndItsChannelLeavesAnEntryForEachWithTheirNames() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID project = kit.project(owner, organization, "Production");
        UUID monitor = kit.monitor(owner, project, "Payments API");
        UUID limited = kit.emailChannel(owner, organization, "On call", project, "oncall@example.com");
        UUID everywhere = kit.emailChannel(owner, organization, "Everyone", null, "all@example.com");

        assertThat(kit.deleteProject(owner, project)).hasStatus(204);
        String requestId = kit.lastRequestId();

        Row deleted = kit.only(organization, "project.deleted");
        assertThat(deleted.actor()).isEqualTo(owner.id());
        assertThat(deleted.targetType()).isEqualTo("project");
        assertThat(deleted.targetId()).isEqualTo(project);
        assertThat(deleted.details()).isEqualTo(details("name", "Production", "cause", "request"));
        assertThat(deleted.requestId()).isEqualTo(requestId);
        // The monitors and the channels go in listeners of their own, after the commit: with the same actor, and no
        // request to name
        await().atMost(CASCADE).untilAsserted(() -> {
            assertThat(kit.entries(organization, "monitor.deleted"))
                    .singleElement()
                    .satisfies(row -> {
                        assertThat(row.actor()).isEqualTo(owner.id());
                        assertThat(row.targetId()).isEqualTo(monitor);
                        assertThat(row.details())
                                .isEqualTo(details(
                                        "name",
                                        "Payments API",
                                        "projectId",
                                        project.toString(),
                                        "cause",
                                        "project-deleted"));
                        assertThat(row.requestId()).isNull();
                    });
            assertThat(kit.entries(organization, "channel.deleted"))
                    .singleElement()
                    .satisfies(row -> {
                        assertThat(row.actor()).isEqualTo(owner.id());
                        assertThat(row.targetId()).isEqualTo(limited);
                        assertThat(row.details())
                                .isEqualTo(details("name", "On call", "type", "EMAIL", "cause", "project-deleted"));
                        assertThat(row.requestId()).isNull();
                    });
        });
        // The channel of every project is not the project's
        assertThat(kit.entries(organization, "channel.deleted"))
                .noneMatch(row -> row.targetId().equals(everywhere));
    }

    @Test
    void deletingAnOrganizationLeavesAnEntryForEveryProjectMonitorAndChannelItTookAlong() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID project = kit.project(owner, organization, "Production");
        UUID monitor = kit.monitor(owner, project, "Payments API");
        UUID limited = kit.emailChannel(owner, organization, "On call", project, "oncall@example.com");
        UUID everywhere = kit.webhookChannel(owner, organization, "Hook", null, WEBHOOK);

        assertThat(kit.deleteOrganization(owner, organization)).hasStatus(204);
        String requestId = kit.lastRequestId();

        Row organizationEntry = kit.only(organization, "organization.deleted");
        assertThat(organizationEntry.actor()).isEqualTo(owner.id());
        assertThat(organizationEntry.targetType()).isEqualTo("organization");
        assertThat(organizationEntry.targetId()).isEqualTo(organization);
        assertThat(organizationEntry.details()).isEmpty();
        assertThat(organizationEntry.requestId()).isEqualTo(requestId);
        Row projectEntry = kit.only(organization, "project.deleted");
        assertThat(projectEntry.actor()).isEqualTo(owner.id());
        assertThat(projectEntry.targetId()).isEqualTo(project);
        assertThat(projectEntry.details()).isEqualTo(details("name", "Production", "cause", "organization-deleted"));
        assertThat(projectEntry.requestId()).isEqualTo(requestId);

        await().atMost(CASCADE).untilAsserted(() -> {
            assertThat(kit.entries(organization, "monitor.deleted"))
                    .singleElement()
                    .satisfies(row -> {
                        assertThat(row.actor()).isEqualTo(owner.id());
                        assertThat(row.targetId()).isEqualTo(monitor);
                        assertThat(row.details().get("cause")).isEqualTo("project-deleted");
                    });
            List<Row> channels = kit.entries(organization, "channel.deleted");
            assertThat(channels).extracting(Row::targetId).containsExactlyInAnyOrder(limited, everywhere);
            assertThat(channels).allSatisfy(row -> {
                assertThat(row.actor()).isEqualTo(owner.id());
                assertThat(row.details().get("cause")).isEqualTo("organization-deleted");
            });
            Map<UUID, Object> names = new HashMap<>();
            channels.forEach(row -> names.put(row.targetId(), row.details().get("name")));
            assertThat(names).containsEntry(limited, "On call").containsEntry(everywhere, "Hook");
        });
    }

    /** One entry per object: the monitors of a project and the channels of an organization are listed one by one. */
    @Test
    void theCascadeLeavesOneEntryPerObject() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID project = kit.project(owner, organization, "Production");
        kit.emailChannel(owner, organization, "On call", project, "oncall@example.com");
        kit.monitor(owner, project, "Payments API");
        kit.monitor(owner, project, "Donations API");

        assertThat(kit.deleteOrganization(owner, organization)).hasStatus(204);

        await().atMost(CASCADE).untilAsserted(() -> {
            assertThat(kit.entries(organization, "monitor.deleted")).hasSize(2);
            assertThat(kit.entries(organization, "channel.deleted")).hasSize(1);
        });
        assertThat(kit.entries(organization, "project.deleted")).hasSize(1);
    }

    @Test
    void aMonitorLeavesEntriesWhenItIsPausedResumedAndDeleted() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID project = kit.project(owner, organization, "Production");
        UUID monitor = kit.monitor(owner, project, "Payments API");
        Caller member = kit.memberOf(organization, Role.MEMBER);

        assertThat(kit.pause(member, monitor)).hasStatus(200);

        Row paused = kit.only(organization, "monitor.paused");
        assertThat(paused.actor()).isEqualTo(member.id());
        assertThat(paused.targetType()).isEqualTo("monitor");
        assertThat(paused.targetId()).isEqualTo(monitor);
        assertThat(paused.details()).isEqualTo(details("projectId", project.toString(), "cause", "request"));
        assertThat(paused.requestId()).isEqualTo(kit.lastRequestId());
        // Pausing what is paused is a conflict and leaves nothing
        assertThat(kit.pause(member, monitor)).hasStatus(409);
        assertThat(kit.entries(organization, "monitor.paused")).hasSize(1);

        assertThat(kit.resume(owner, monitor)).hasStatus(200);

        Row resumed = kit.only(organization, "monitor.resumed");
        assertThat(resumed.actor()).isEqualTo(owner.id());
        assertThat(resumed.targetId()).isEqualTo(monitor);
        assertThat(resumed.details()).isEqualTo(details("projectId", project.toString()));
        assertThat(resumed.requestId()).isEqualTo(kit.lastRequestId());
        assertThat(kit.resume(owner, monitor)).hasStatus(409);
        assertThat(kit.entries(organization, "monitor.resumed")).hasSize(1);

        assertThat(kit.deleteMonitor(owner, monitor)).hasStatus(204);

        Row deleted = kit.only(organization, "monitor.deleted");
        assertThat(deleted.actor()).isEqualTo(owner.id());
        assertThat(deleted.targetId()).isEqualTo(monitor);
        assertThat(deleted.details())
                .isEqualTo(details("name", "Payments API", "projectId", project.toString(), "cause", "request"));
        assertThat(deleted.requestId()).isEqualTo(kit.lastRequestId());
        assertThat(kit.deleteMonitor(owner, monitor)).hasStatus(404);
        assertThat(kit.entries(organization, "monitor.deleted")).hasSize(1);
    }

    @Test
    void anEmailChannelLeavesEntriesForItsCreationItsChangesAndItsDeletionWithoutItsRecipients() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID project = kit.project(owner, organization, "Production");

        UUID channel = kit.emailChannel(owner, organization, "On call", project, "oncall@example.com");

        Row created = kit.only(organization, "channel.created");
        assertThat(created.actor()).isEqualTo(owner.id());
        assertThat(created.targetType()).isEqualTo("channel");
        assertThat(created.targetId()).isEqualTo(channel);
        assertThat(created.details())
                .isEqualTo(details("name", "On call", "type", "EMAIL", "projectId", project.toString()));
        assertThat(created.requestId()).isEqualTo(kit.lastRequestId());

        assertThat(kit.patchChannel(owner, channel, "{\"name\": \"Night shift\"}"))
                .hasStatus(200);
        assertThat(kit.patchChannel(owner, channel, "{\"enabled\": false, \"projectId\": null}"))
                .hasStatus(200);
        assertThat(kit.patchChannel(owner, channel, "{\"email\": {\"recipients\": [\"other@example.com\"]}}"))
                .hasStatus(200);

        List<Row> updates = kit.entries(organization, "channel.updated");
        assertThat(updates)
                .extracting(Row::details)
                .containsExactly(
                        details("changed", List.of("name")),
                        details("changed", List.of("enabled", "projectId")),
                        details("changed", List.of("email")));
        assertThat(updates).allSatisfy(row -> {
            assertThat(row.actor()).isEqualTo(owner.id());
            assertThat(row.targetId()).isEqualTo(channel);
        });
        assertThat(updates.getLast().requestId()).isEqualTo(kit.lastRequestId());

        // What is already so changes nothing
        assertThat(kit.patchChannel(owner, channel, "{\"name\": \"Night shift\", \"enabled\": false}"))
                .hasStatus(200);
        assertThat(kit.patchChannel(owner, channel, "{\"email\": {\"recipients\": [\"other@example.com\"]}}"))
                .hasStatus(200);
        assertThat(kit.patchChannel(owner, channel, "{}")).hasStatus(200);
        assertThat(kit.entries(organization, "channel.updated")).hasSize(3);

        assertThat(kit.deleteChannel(owner, channel)).hasStatus(204);

        Row deleted = kit.only(organization, "channel.deleted");
        assertThat(deleted.actor()).isEqualTo(owner.id());
        assertThat(deleted.targetId()).isEqualTo(channel);
        assertThat(deleted.details()).isEqualTo(details("name", "Night shift", "type", "EMAIL", "cause", "request"));
        assertThat(deleted.requestId()).isEqualTo(kit.lastRequestId());
    }

    @Test
    void aWebhookChannelLeavesEntriesForItsSecretAndItsUrlWithoutThem() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");

        UUID channel = kit.webhookChannel(owner, organization, "Slack bridge", null, WEBHOOK);

        Row created = kit.only(organization, "channel.created");
        Map<String, Object> expected = new HashMap<>(details("name", "Slack bridge", "type", "WEBHOOK"));
        expected.put("projectId", null);
        assertThat(created.details()).isEqualTo(expected);
        assertThat(created.targetId()).isEqualTo(channel);

        assertThat(kit.rotateSecret(owner, channel)).hasStatus(200);

        Row rotated = kit.only(organization, "channel.secret_rotated");
        assertThat(rotated.actor()).isEqualTo(owner.id());
        assertThat(rotated.targetType()).isEqualTo("channel");
        assertThat(rotated.targetId()).isEqualTo(channel);
        assertThat(rotated.details()).isEmpty();
        assertThat(rotated.requestId()).isEqualTo(kit.lastRequestId());

        // The same URL is no change; a new one is, and only its field is named
        assertThat(kit.patchChannel(owner, channel, "{\"webhook\": {\"url\": \"" + WEBHOOK + "\"}}"))
                .hasStatus(200);
        assertThat(kit.entries(organization, "channel.updated")).isEmpty();
        assertThat(kit.patchChannel(owner, channel, "{\"webhook\": {\"url\": \"" + WEBHOOK + "-two\"}}"))
                .hasStatus(200);
        assertThat(kit.only(organization, "channel.updated").details())
                .isEqualTo(details("changed", List.of("webhook")));
    }

    @Test
    void aRefusedChannelOperationLeavesNothing() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID channel = kit.emailChannel(owner, organization, "On call", null, "oncall@example.com");
        Caller viewer = kit.memberOf(organization, Role.VIEWER);

        assertThat(kit.patchChannel(viewer, channel, "{\"name\": \"Hijacked\"}"))
                .hasStatus(403);
        assertThat(kit.deleteChannel(viewer, channel)).hasStatus(403);
        // An email channel has no signing secret
        assertThat(kit.rotateSecret(owner, channel)).hasStatus(409);

        assertThat(kit.entries(organization, "channel.updated")).isEmpty();
        assertThat(kit.entries(organization, "channel.deleted")).isEmpty();
        assertThat(kit.entries(organization, "channel.secret_rotated")).isEmpty();
    }

    @Test
    void theOwnerOfAMailboxLeavesEntriesWithoutAnActorWhenTheyConfirmAndOptOutAndBackIn() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        String address = "recipient-" + UUID.randomUUID() + "@example.com";
        kit.emailChannel(owner, organization, "On call", null, address);
        String confirmation = kit.confirmationToken(address);
        String unsubscribe = kit.unsubscribeToken(address);
        UUID recipient = kit.confirmationOf(organization);

        assertThat(kit.confirm(confirmation)).hasStatus(204);

        Row confirmed = kit.only(organization, "recipient.confirmed");
        assertThat(confirmed.actor()).isNull();
        assertThat(confirmed.targetType()).isEqualTo("recipient");
        assertThat(confirmed.targetId()).isEqualTo(recipient);
        assertThat(confirmed.details()).isEmpty();
        assertThat(confirmed.requestId()).isEqualTo(kit.lastRequestId());
        // The token works once
        assertThat(kit.confirm(confirmation)).hasStatus(400);
        assertThat(kit.entries(organization, "recipient.confirmed")).hasSize(1);

        assertThat(kit.unsubscribe(unsubscribe)).hasStatus(204);

        Row optedOut = kit.only(organization, "recipient.opted_out");
        assertThat(optedOut.actor()).isNull();
        assertThat(optedOut.targetId()).isEqualTo(recipient);
        assertThat(optedOut.details()).isEqualTo(details("via", "link"));
        assertThat(optedOut.requestId()).isEqualTo(kit.lastRequestId());
        // A repeated opt-out changes nothing
        assertThat(kit.unsubscribe(unsubscribe)).hasStatus(204);
        assertThat(kit.entries(organization, "recipient.opted_out")).hasSize(1);

        assertThat(kit.resubscribe(unsubscribe)).hasStatus(204);

        Row optedIn = kit.only(organization, "recipient.opted_in");
        assertThat(optedIn.actor()).isNull();
        assertThat(optedIn.targetId()).isEqualTo(recipient);
        assertThat(optedIn.details()).isEmpty();
        assertThat(kit.resubscribe(unsubscribe)).hasStatus(204);
        assertThat(kit.entries(organization, "recipient.opted_in")).hasSize(1);

        // The mail client's request, with the other token, says how it came
        assertThat(kit.oneClick(unsubscribeTokens.oneClickToken(recipient))).hasStatus(204);
        List<Row> optOuts = kit.entries(organization, "recipient.opted_out");
        assertThat(optOuts).hasSize(2);
        assertThat(optOuts.getLast().details()).isEqualTo(details("via", "one-click"));
        assertThat(optOuts.getLast().requestId()).isEqualTo(kit.lastRequestId());
    }

    @Test
    void aTokenThatDoesNotExistLeavesNoEntry() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        String address = "recipient-" + UUID.randomUUID() + "@example.com";
        kit.emailChannel(owner, organization, "On call", null, address);
        kit.confirmationToken(address);

        MvcTestResult forged = kit.confirm("oct_" + "A".repeat(43));
        MvcTestResult malformed = kit.unsubscribe("not-a-token");
        MvcTestResult wrongKind = kit.resubscribe(unsubscribeTokens.oneClickToken(kit.confirmationOf(organization)));

        assertThat(forged).hasStatus(400);
        assertThat(malformed).hasStatus(400);
        assertThat(wrongKind).hasStatus(400);
        assertThat(kit.entries(organization))
                .extracting(Row::action)
                .doesNotContain("recipient.confirmed", "recipient.opted_out", "recipient.opted_in");
    }

    @Test
    void theEntriesOfOneOrganizationAreNeverThoseOfAnother() {
        Caller owner = kit.user();
        UUID first = kit.organizationOf(owner, "CharityLink");
        UUID second = kit.organizationOf(owner, "Other");

        kit.rename(owner, first, "Renamed");

        assertThat(kit.entries(first)).hasSize(1);
        assertThat(kit.entries(second)).isEmpty();
    }
}
