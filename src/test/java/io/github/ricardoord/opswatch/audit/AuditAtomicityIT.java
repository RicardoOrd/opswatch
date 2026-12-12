package io.github.ricardoord.opswatch.audit;

import static io.github.ricardoord.opswatch.audit.AuditKit.details;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.audit.AuditKit.Caller;
import io.github.ricardoord.opswatch.audit.domain.AuditLogEntry;
import io.github.ricardoord.opswatch.audit.domain.AuditLogRepository;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeTokens;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.organization.application.OrganizationService;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The entry and its action are one: an action that rolls back leaves no entry, and an entry that cannot be written
 * stops the action. The two cases share this class, and so a context, because the spy on the repository makes it a
 * context of its own.
 */
@IntegrationTest
class AuditAtomicityIT {

    @MockitoSpyBean
    private AuditLogRepository auditLog;

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    @Autowired
    private OrganizationService organizations;

    @Autowired
    private TransactionTemplate transactions;

    @Autowired
    private UnsubscribeTokens unsubscribeTokens;

    private AuditKit kit;

    @BeforeEach
    void createTheKit() {
        kit = new AuditKit(mvc, jdbc, tokens);
    }

    @Test
    void anActionThatRollsBackLeavesNoEntry() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");

        transactions.executeWithoutResult(status -> {
            organizations.rename(owner.id(), organization, "Renamed", null);
            // The entry was written, inside this transaction
            verify(auditLog).insert(any(AuditLogEntry.class));
            status.setRollbackOnly();
        });

        assertThat(nameOf(organization)).isEqualTo("CharityLink");
        assertThat(kit.entries(organization)).isEmpty();
    }

    @Test
    void anActionThatCommitsLeavesItsEntryInTheSameTransaction() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");

        transactions.executeWithoutResult(status -> organizations.rename(owner.id(), organization, "Renamed", null));

        assertThat(kit.only(organization, "organization.updated").details())
                .isEqualTo(details("name", details("from", "CharityLink", "to", "Renamed")));
    }

    @Test
    void anEntryThatCannotBeWrittenStopsTheRename() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        auditIsDown();

        assertThat(kit.rename(owner, organization, "Renamed")).hasStatus(500);

        assertThat(nameOf(organization)).isEqualTo("CharityLink");
        assertThat(kit.entries(organization)).isEmpty();
    }

    @Test
    void anEntryThatCannotBeWrittenStopsTheRoleChangeAndTheRemoval() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller member = kit.memberOf(organization, Role.MEMBER);
        auditIsDown();

        assertThat(kit.changeRole(owner, organization, member.id(), Role.ADMIN)).hasStatus(500);
        assertThat(kit.removeMember(owner, organization, member.id())).hasStatus(500);

        assertThat(roleOf(organization, member.id())).isEqualTo("MEMBER");
        assertThat(kit.entries(organization)).isEmpty();
    }

    @Test
    void anEntryThatCannotBeWrittenStopsTheMonitorAndTheChannelFromChanging() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID project = kit.project(owner, organization, "Production");
        UUID monitor = kit.monitor(owner, project, "Payments API");
        UUID channel = kit.emailChannel(owner, organization, "On call", null, "oncall@example.com");
        auditIsDown();

        assertThat(kit.pause(owner, monitor)).hasStatus(500);
        assertThat(kit.deleteMonitor(owner, monitor)).hasStatus(500);
        assertThat(kit.patchChannel(owner, channel, "{\"name\": \"Night shift\"}"))
                .hasStatus(500);
        assertThat(kit.deleteChannel(owner, channel)).hasStatus(500);

        assertThat(jdbc.queryForObject("SELECT status FROM monitor_state WHERE monitor_id = ?", String.class, monitor))
                .isNotEqualTo("PAUSED");
        assertThat(jdbc.queryForObject("SELECT deleted_at IS NULL FROM monitors WHERE id = ?", Boolean.class, monitor))
                .isTrue();
        assertThat(jdbc.queryForObject("SELECT name FROM notification_channels WHERE id = ?", String.class, channel))
                .isEqualTo("On call");
        assertThat(kit.entries(organization))
                .extracting(AuditKit.Row::action)
                .doesNotContain("monitor.paused", "monitor.deleted", "channel.updated", "channel.deleted");
    }

    /** The opt-out and the confirmation of an address: the token that was refused still works afterwards. */
    @Test
    void anEntryThatCannotBeWrittenLeavesTheAddressPendingAndItsTokenUsable() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        String address = "recipient-" + UUID.randomUUID() + "@example.com";
        kit.emailChannel(owner, organization, "On call", null, address);
        String token = kit.confirmationToken(address);
        UUID recipient = kit.confirmationOf(organization);
        auditIsDown();

        assertThat(kit.confirm(token)).hasStatus(500);

        assertThat(statusOf(recipient)).isEqualTo("PENDING");
        reset(auditLog);
        assertThat(kit.confirm(token)).hasStatus(204);
        assertThat(statusOf(recipient)).isEqualTo("CONFIRMED");
        auditIsDown();
        assertThat(kit.unsubscribe(unsubscribeTokens.linkToken(recipient))).hasStatus(500);
        assertThat(statusOf(recipient)).isEqualTo("CONFIRMED");
        assertThat(kit.entries(organization, "recipient.opted_out")).isEmpty();
    }

    private void auditIsDown() {
        doThrow(new IllegalStateException("The audit log is down"))
                .when(auditLog)
                .insert(any(AuditLogEntry.class));
    }

    private String nameOf(UUID organization) {
        return jdbc.queryForObject("SELECT name FROM organizations WHERE id = ?", String.class, organization);
    }

    private String roleOf(UUID organization, UUID user) {
        return jdbc.queryForObject(
                "SELECT role FROM memberships WHERE organization_id = ? AND user_id = ?",
                String.class,
                organization,
                user);
    }

    private String statusOf(UUID recipient) {
        return jdbc.queryForObject("SELECT status FROM recipient_confirmations WHERE id = ?", String.class, recipient);
    }
}
