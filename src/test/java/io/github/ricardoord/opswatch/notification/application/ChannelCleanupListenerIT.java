package io.github.ricardoord.opswatch.notification.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.audit.AuditKit;
import io.github.ricardoord.opswatch.audit.AuditKit.Caller;
import io.github.ricardoord.opswatch.audit.AuditKit.Row;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.organization.OrganizationDeleted;
import io.github.ricardoord.opswatch.organization.ProjectDeleted;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.modulith.events.core.EventSerializer;
import org.springframework.test.util.AopTestUtils;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The cleanup of the channels of a deleted project or organization, run by hand as the registry would run it again: the
 * second delivery deletes nothing and leaves no second entry, and a publication written before OW-040, which names
 * neither the actor nor the cause, still cleans up.
 */
@IntegrationTest
class ChannelCleanupListenerIT {

    /** The listener itself, not its proxy: {@code @ApplicationModuleListener} makes the call asynchronous. */
    private ChannelCleanupListener listener;

    @Autowired
    void setListener(ChannelCleanupListener proxy) {
        this.listener = AopTestUtils.getUltimateTargetObject(proxy);
    }

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    @Autowired
    private TransactionTemplate transactions;

    @Autowired
    private EventSerializer serializer;

    @Test
    void aSecondDeliveryOfTheSameEventDeletesNothingAndLeavesNoSecondEntry() {
        AuditKit kit = new AuditKit(mvc, jdbc, tokens);
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID project = kit.project(owner, organization, "Production");
        UUID limited = kit.emailChannel(owner, organization, "On call", project, "oncall@example.com");
        UUID everywhere = kit.emailChannel(owner, organization, "Everyone", null, "all@example.com");
        ProjectDeleted event = new ProjectDeleted(
                project, organization, Instant.now(), owner.id(), "Production", ProjectDeleted.Cause.REQUEST);

        transactions.executeWithoutResult(status -> listener.on(event));
        transactions.executeWithoutResult(status -> listener.on(event));

        assertThat(channelExists(limited)).isFalse();
        assertThat(channelExists(everywhere)).isTrue();
        List<Row> deleted = kit.entries(organization, "channel.deleted");
        assertThat(deleted).singleElement().satisfies(row -> {
            assertThat(row.targetId()).isEqualTo(limited);
            assertThat(row.actor()).isEqualTo(owner.id());
            assertThat(row.details())
                    .isEqualTo(AuditKit.details("name", "On call", "type", "EMAIL", "cause", "project-deleted"));
        });
    }

    @Test
    void aProjectThatWentWithItsOrganizationTellsItsChannelsSo() {
        AuditKit kit = new AuditKit(mvc, jdbc, tokens);
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID project = kit.project(owner, organization, "Production");
        UUID limited = kit.emailChannel(owner, organization, "On call", project, "oncall@example.com");

        transactions.executeWithoutResult(status -> listener.on(new ProjectDeleted(
                project,
                organization,
                Instant.now(),
                owner.id(),
                "Production",
                ProjectDeleted.Cause.ORGANIZATION_DELETED)));

        assertThat(kit.only(organization, "channel.deleted").details().get("cause"))
                .isEqualTo("organization-deleted");
        assertThat(channelExists(limited)).isFalse();
    }

    @Test
    void aPublicationOfBeforeOw040StillCleansUpWithTheActorItHasAndTheCauseOfItsEvent() {
        AuditKit kit = new AuditKit(mvc, jdbc, tokens);
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID project = kit.project(owner, organization, "Production");
        UUID limited = kit.emailChannel(owner, organization, "On call", project, "oncall@example.com");
        UUID everywhere = kit.emailChannel(owner, organization, "Everyone", null, "all@example.com");
        Instant at = Instant.now();
        ProjectDeleted oldProject =
                serializer.deserialize("""
                {"projectId": "%s", "organizationId": "%s", "occurredAt": "%s", "deletedBy": "%s"}""".formatted(project, organization, at, owner.id()), ProjectDeleted.class);
        OrganizationDeleted oldOrganization =
                serializer.deserialize("""
                {"organizationId": "%s", "occurredAt": "%s"}""".formatted(organization, at), OrganizationDeleted.class);

        assertThat(oldProject.name()).isNull();
        assertThat(oldProject.cause()).isNull();
        assertThat(oldOrganization.deletedBy()).isNull();
        transactions.executeWithoutResult(status -> listener.on(oldProject));
        transactions.executeWithoutResult(status -> listener.on(oldOrganization));

        assertThat(channelExists(limited)).isFalse();
        assertThat(channelExists(everywhere)).isFalse();
        List<Row> deleted = kit.entries(organization, "channel.deleted");
        assertThat(deleted).hasSize(2);
        // The project of before already named who deleted it; the organization did not
        assertThat(deleted.stream()
                        .filter(row -> row.targetId().equals(limited))
                        .findFirst())
                .get()
                .satisfies(row -> {
                    assertThat(row.actor()).isEqualTo(owner.id());
                    assertThat(row.details().get("cause")).isEqualTo("project-deleted");
                });
        assertThat(deleted.stream()
                        .filter(row -> row.targetId().equals(everywhere))
                        .findFirst())
                .get()
                .satisfies(row -> {
                    assertThat(row.actor()).isNull();
                    assertThat(row.details().get("cause")).isEqualTo("organization-deleted");
                });
    }

    private boolean channelExists(UUID channel) {
        Integer count =
                jdbc.queryForObject("SELECT count(*) FROM notification_channels WHERE id = ?", Integer.class, channel);
        return count != null && count > 0;
    }
}
