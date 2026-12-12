package io.github.ricardoord.opswatch.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.audit.AuditKit.Caller;
import io.github.ricardoord.opswatch.audit.domain.AuditAction;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeTokens;
import io.github.ricardoord.opswatch.organization.Role;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * The audit log keeps no secret, URL, email address or token (T-07 must not become a leak): every action of the catalog
 * is done with each of them in play, and then every column of every row is searched for them.
 */
@IntegrationTest
class AuditLogSecretsIT {

    private static final Duration CASCADE = Duration.ofSeconds(20);

    /** Low entropy on purpose: a value that looks real would trip the secret scan of the CI. */
    private static final String WEBHOOK = "https://" + AuditKit.WEBHOOK_HOST + "/hooks/" + "0".repeat(24);

    private static final String OTHER_WEBHOOK = "https://" + AuditKit.WEBHOOK_HOST + "/hooks/" + "1".repeat(24);

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    @Autowired
    private UnsubscribeTokens unsubscribeTokens;

    @Test
    void noRowHoldsAnythingThatMustStayOutAfterEveryActionOfTheCatalog() {
        AuditKit kit = new AuditKit(mvc, jdbc, tokens);
        List<String> secrets = new ArrayList<>();

        Caller owner = kit.user("Ana");
        Caller invitee = kit.user("Luis");
        Caller second = kit.user("Eva");
        Caller guest = kit.user("Rosa");
        secrets.addAll(List.of(owner.email(), invitee.email(), second.email(), guest.email()));
        UUID organization = kit.organizationOf(owner, "CharityLink");

        // organization.updated
        assertThat(kit.rename(owner, organization, "Charity Link")).hasStatus(200);

        // invitation.created, member.joined and invitation.revoked (by hand, and for losing the permission)
        UUID invitation = kit.invited(owner, organization, invitee.email(), Role.ADMIN);
        String invitationToken = kit.invitationToken(invitee.email());
        secrets.add(invitationToken);
        assertThat(kit.accept(invitee, invitationToken)).hasStatus(200);
        UUID pending = kit.invited(owner, organization, second.email(), Role.MEMBER);
        secrets.add(kit.invitationToken(second.email()));
        assertThat(kit.revokeInvitation(owner, pending)).hasStatus(204);
        kit.invited(invitee, organization, guest.email(), Role.VIEWER);
        secrets.add(kit.invitationToken(guest.email()));
        // member.role_changed, and the invitation of the admin who becomes a viewer
        assertThat(kit.changeRole(owner, organization, invitee.id(), Role.VIEWER))
                .hasStatus(200);
        assertThat(kit.changeRole(owner, organization, invitee.id(), Role.MEMBER))
                .hasStatus(200);
        // member.removed and member.left
        Caller removed = kit.memberOf(organization, Role.MEMBER);
        Caller leaving = kit.memberOf(organization, Role.ADMIN);
        secrets.addAll(List.of(removed.email(), leaving.email()));
        assertThat(kit.removeMember(owner, organization, removed.id())).hasStatus(204);
        assertThat(kit.removeMember(leaving, organization, leaving.id())).hasStatus(204);

        // monitor.paused, monitor.resumed and monitor.deleted
        UUID production = kit.project(owner, organization, "Production");
        UUID monitor = kit.monitor(owner, production, "Payments API");
        assertThat(kit.pause(owner, monitor)).hasStatus(200);
        assertThat(kit.resume(owner, monitor)).hasStatus(200);
        assertThat(kit.deleteMonitor(owner, monitor)).hasStatus(204);

        // channel.created, channel.updated, channel.secret_rotated and channel.deleted of a webhook
        MvcTestResult hook = kit.createWebhookChannel(owner, organization, "Slack bridge", null, WEBHOOK);
        assertThat(hook).hasStatus(201);
        UUID webhook = UUID.fromString(AuditKit.read(hook, "$.id"));
        secrets.addAll(List.of(WEBHOOK, AuditKit.read(hook, "$.webhook.signingSecret")));
        assertThat(kit.patchChannel(owner, webhook, "{\"webhook\": {\"url\": \"" + OTHER_WEBHOOK + "\"}}"))
                .hasStatus(200);
        MvcTestResult rotated = kit.rotateSecret(owner, webhook);
        assertThat(rotated).hasStatus(200);
        secrets.addAll(List.of(OTHER_WEBHOOK, AuditKit.read(rotated, "$.webhook.signingSecret")));
        assertThat(kit.deleteChannel(owner, webhook)).hasStatus(204);

        // channel.created and channel.updated of an email channel, and the recipients: confirmed, opted out, back in
        String address = "recipient-" + UUID.randomUUID() + "@example.com";
        String newAddress = "recipient-" + UUID.randomUUID() + "@example.com";
        secrets.addAll(List.of(address, newAddress));
        UUID email = kit.emailChannel(owner, organization, "On call", null, address);
        String confirmation = kit.confirmationToken(address);
        String unsubscribe = kit.unsubscribeToken(address);
        UUID recipient = kit.confirmationOf(organization);
        String oneClick = unsubscribeTokens.oneClickToken(recipient);
        secrets.addAll(List.of(confirmation, unsubscribe, oneClick));
        assertThat(kit.confirm(confirmation)).hasStatus(204);
        assertThat(kit.unsubscribe(unsubscribe)).hasStatus(204);
        assertThat(kit.resubscribe(unsubscribe)).hasStatus(204);
        assertThat(kit.oneClick(oneClick)).hasStatus(204);
        assertThat(kit.patchChannel(owner, email, "{\"email\": {\"recipients\": [\"" + newAddress + "\"]}}"))
                .hasStatus(200);

        // project.deleted, organization.deleted, and the channels and monitors they take along
        UUID doomed = kit.project(owner, organization, "Staging");
        kit.monitor(owner, doomed, "Staging API");
        kit.webhookChannel(owner, organization, "Staging hook", doomed, WEBHOOK);
        assertThat(kit.deleteProject(owner, doomed)).hasStatus(204);
        assertThat(kit.deleteOrganization(owner, organization)).hasStatus(204);
        await().atMost(CASCADE)
                .untilAsserted(() -> assertThat(actionsOf(kit, organization)).containsAll(allActions()));

        assertThat(actionsOf(kit, organization)).containsAll(allActions());
        assertThat(invitation).isNotNull();
        List<String> rows = jdbc.queryForList(
                "SELECT row_to_json(entry)::text FROM audit_log_entries entry WHERE organization_id = ?",
                String.class,
                organization);
        assertThat(rows).isNotEmpty();
        for (String secret : secrets) {
            assertThat(secret).as("a secret to look for").isNotBlank();
            assertThat(rows).as("rows that hold %s...", secret.substring(0, 6)).noneMatch(row -> row.contains(secret));
        }
        // Whatever the test forgot to list: nothing shaped like an address, a URL or a token
        assertThat(rows)
                .noneMatch(row -> row.contains("@"))
                .noneMatch(row -> row.contains("http"))
                .noneMatch(row -> row.matches("(?s).*\\b(oct|ous|ouc|oit|whsec)_.*"));
    }

    private static Set<String> allActions() {
        return java.util.Arrays.stream(AuditAction.values())
                .map(AuditAction::value)
                .collect(Collectors.toSet());
    }

    private static Set<String> actionsOf(AuditKit kit, UUID organization) {
        return kit.entries(organization).stream().map(AuditKit.Row::action).collect(Collectors.toSet());
    }
}
