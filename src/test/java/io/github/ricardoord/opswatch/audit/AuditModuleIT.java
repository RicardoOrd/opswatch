package io.github.ricardoord.opswatch.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.PostgresTestcontainer;
import io.github.ricardoord.opswatch.TestEncryptionKeys;
import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.notification.RecipientConfirmed;
import io.github.ricardoord.opswatch.organization.AccessControl;
import io.github.ricardoord.opswatch.organization.MemberRoleChanged;
import io.github.ricardoord.opswatch.organization.OrganizationRenamed;
import io.github.ricardoord.opswatch.organization.Role;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.modulith.test.ApplicationModuleTest;
import org.springframework.modulith.test.Scenario;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.IllegalTransactionStateException;

/**
 * The audit module alone, as Spring Modulith bootstraps it, with the open module {@code shared}: an event of another
 * module published in a transaction leaves its entry in it, and one published outside a transaction is refused. The
 * modules whose events it hears are absent: each event is published as they would, and the rows of the organization
 * need no table of {@code organization}, because the entries have no foreign key.
 */
@ApplicationModuleTest(extraIncludes = "shared")
@Import({PostgresTestcontainer.class, TestEncryptionKeys.class})
@ActiveProfiles("test")
class AuditModuleIT {

    /** What {@code AuditLogQueries} needs; nothing here reads the log. */
    @MockitoBean
    private AccessControl access;

    @MockitoBean
    private UserDirectory users;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ApplicationEventPublisher publisher;

    /** Synchronous: the entry is there by the time the publication returns. */
    @Test
    void anEventPublishedInATransactionLeavesItsEntryInIt(Scenario scenario) {
        UUID organization = UUID.randomUUID();
        UUID actor = UUID.randomUUID();
        Instant at = Instant.now().truncatedTo(ChronoUnit.MICROS);

        scenario.publish(new OrganizationRenamed(organization, "Old", "New", at, actor))
                .andWaitForStateChange(() -> entriesOf(organization), found -> !found.isEmpty())
                .andVerify(found -> assertThat(found).singleElement().satisfies(entry -> {
                    assertThat(entry.get("action")).isEqualTo("organization.updated");
                    assertThat(entry.get("target_type")).isEqualTo("organization");
                    assertThat(entry.get("target_id")).isEqualTo(organization);
                    assertThat(entry.get("actor_user_id")).isEqualTo(actor);
                    assertThat(((Timestamp) entry.get("occurred_at")).toInstant())
                            .isEqualTo(at);
                    assertThat(entry.get("details").toString())
                            .contains("\"from\": \"Old\"")
                            .contains("\"to\": \"New\"");
                    assertThat(entry.get("request_id")).isNull();
                }));
    }

    /**
     * An entry that is not atomic with its action is a record of something that may not have happened, or a missing
     * one: the listener refuses to write on its own.
     */
    @Test
    void anEventPublishedOutsideATransactionIsRefused() {
        UUID organization = UUID.randomUUID();

        assertThatThrownBy(() -> publisher.publishEvent(new MemberRoleChanged(
                        organization, UUID.randomUUID(), Role.MEMBER, Role.ADMIN, Instant.now(), UUID.randomUUID())))
                .isInstanceOf(IllegalTransactionStateException.class);

        assertThat(entriesOf(organization)).isEmpty();
    }

    /** The owner of a mailbox has no account: the entry says so with no actor, not with a made-up one. */
    @Test
    void anEventWithoutAnActorLeavesAnEntryWithoutOne(Scenario scenario) {
        UUID organization = UUID.randomUUID();
        UUID confirmation = UUID.randomUUID();

        scenario.publish(new RecipientConfirmed(confirmation, organization, Instant.now()))
                .andWaitForStateChange(() -> entriesOf(organization), found -> !found.isEmpty())
                .andVerify(found -> assertThat(found).singleElement().satisfies(entry -> {
                    assertThat(entry.get("action")).isEqualTo("recipient.confirmed");
                    assertThat(entry.get("target_id")).isEqualTo(confirmation);
                    assertThat(entry.get("actor_user_id")).isNull();
                    assertThat(entry.get("details").toString()).isEqualTo("{}");
                }));
    }

    private List<Map<String, Object>> entriesOf(UUID organization) {
        return jdbc.queryForList(
                "SELECT action, target_type, target_id, actor_user_id, occurred_at, details, request_id"
                        + " FROM audit_log_entries WHERE organization_id = ?",
                organization);
    }
}
