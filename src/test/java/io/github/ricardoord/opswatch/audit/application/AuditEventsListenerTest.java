package io.github.ricardoord.opswatch.audit.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import io.github.ricardoord.opswatch.audit.domain.AuditAction;
import io.github.ricardoord.opswatch.audit.domain.AuditLogEntry;
import io.github.ricardoord.opswatch.audit.domain.AuditLogRepository;
import io.github.ricardoord.opswatch.monitoring.MonitorDeleted;
import io.github.ricardoord.opswatch.monitoring.MonitorPaused;
import io.github.ricardoord.opswatch.monitoring.MonitorResumed;
import io.github.ricardoord.opswatch.notification.ChannelCreated;
import io.github.ricardoord.opswatch.notification.ChannelDeleted;
import io.github.ricardoord.opswatch.notification.ChannelSecretRotated;
import io.github.ricardoord.opswatch.notification.ChannelUpdated;
import io.github.ricardoord.opswatch.notification.RecipientConfirmed;
import io.github.ricardoord.opswatch.notification.RecipientOptedIn;
import io.github.ricardoord.opswatch.notification.RecipientOptedOut;
import io.github.ricardoord.opswatch.organization.InvitationCreated;
import io.github.ricardoord.opswatch.organization.InvitationRevoked;
import io.github.ricardoord.opswatch.organization.MemberJoined;
import io.github.ricardoord.opswatch.organization.MemberRemoved;
import io.github.ricardoord.opswatch.organization.MemberRoleChanged;
import io.github.ricardoord.opswatch.organization.OrganizationDeleted;
import io.github.ricardoord.opswatch.organization.OrganizationRenamed;
import io.github.ricardoord.opswatch.organization.ProjectDeleted;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.shared.id.IdGenerator;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.EnumSet;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.MDC;

/** What each event of the sensitive actions becomes in the audit log: the action, the target, the actor and the details. */
class AuditEventsListenerTest {

    private static final UUID ORGANIZATION = UUID.fromString("01926b3a-0000-7000-8000-000000000001");
    private static final UUID ACTOR = UUID.fromString("01926b3a-0000-7000-8000-000000000002");
    private static final UUID TARGET = UUID.fromString("01926b3a-0000-7000-8000-000000000003");
    private static final UUID OTHER = UUID.fromString("01926b3a-0000-7000-8000-000000000004");
    private static final Instant AT = Instant.parse("2026-12-12T10:15:30.123456789Z");

    private final AuditLogRepository repository = mock(AuditLogRepository.class);
    private final AuditEventsListener listener =
            new AuditEventsListener(repository, new IdGenerator(Clock.fixed(AT, ZoneOffset.UTC)));

    @AfterEach
    void clearMdc() {
        MDC.clear();
    }

    @Test
    void renamingKeepsTheTwoNames() {
        listener.on(new OrganizationRenamed(ORGANIZATION, "Old", "New", AT, ACTOR));

        assertThat(written())
                .satisfies(entry -> assertEntry(entry, AuditAction.ORGANIZATION_UPDATED, ACTOR, ORGANIZATION))
                .extracting(AuditLogEntry::details)
                .isEqualTo("{\"name\":{\"from\":\"Old\",\"to\":\"New\"}}");
    }

    @Test
    void deletingAnOrganizationHasNoDetails() {
        listener.on(new OrganizationDeleted(ORGANIZATION, AT, ACTOR));

        assertThat(written())
                .satisfies(entry -> assertEntry(entry, AuditAction.ORGANIZATION_DELETED, ACTOR, ORGANIZATION));
        assertThat(written().details()).isEqualTo("{}");
    }

    @Test
    void anOrganizationDeletedByAnOldPublicationHasNoActor() {
        listener.on(new OrganizationDeleted(ORGANIZATION, AT, null));

        assertThat(written().actorUserId()).isNull();
    }

    @Test
    void invitationsKeepTheRoleAndTheReason() {
        listener.on(new InvitationCreated(TARGET, ORGANIZATION, Role.ADMIN, AT, ACTOR));
        AuditLogEntry created = written();
        assertEntry(created, AuditAction.INVITATION_CREATED, ACTOR, TARGET);
        assertThat(created.details()).isEqualTo("{\"role\":\"ADMIN\"}");

        listener.on(new InvitationRevoked(TARGET, ORGANIZATION, InvitationRevoked.Reason.MANUAL, AT, ACTOR));
        assertThat(lastOf(2).details()).isEqualTo("{\"reason\":\"manual\"}");

        listener.on(new InvitationRevoked(
                TARGET, ORGANIZATION, InvitationRevoked.Reason.INVITER_LOST_PERMISSION, AT, OTHER));
        AuditLogEntry automatic = lastOf(3);
        assertEntry(automatic, AuditAction.INVITATION_REVOKED, OTHER, TARGET);
        assertThat(automatic.details()).isEqualTo("{\"reason\":\"inviter-lost-permission\"}");
    }

    @Test
    void joiningHasTheNewMemberAsActorAndAsTarget() {
        UUID invitation = UUID.randomUUID();

        listener.on(new MemberJoined(ORGANIZATION, TARGET, Role.MEMBER, invitation, AT));

        AuditLogEntry entry = written();
        assertEntry(entry, AuditAction.MEMBER_JOINED, TARGET, TARGET);
        assertThat(entry.details()).isEqualTo("{\"role\":\"MEMBER\",\"invitationId\":\"" + invitation + "\"}");
    }

    @Test
    void aRoleChangeKeepsBothRolesAndWhoMadeIt() {
        listener.on(new MemberRoleChanged(ORGANIZATION, TARGET, Role.ADMIN, Role.VIEWER, AT, ACTOR));

        AuditLogEntry entry = written();
        assertEntry(entry, AuditAction.MEMBER_ROLE_CHANGED, ACTOR, TARGET);
        assertThat(entry.details()).isEqualTo("{\"from\":\"ADMIN\",\"to\":\"VIEWER\"}");
    }

    @Test
    void leavingIsToldApartFromBeingRemovedByWhoDidIt() {
        listener.on(new MemberRemoved(ORGANIZATION, TARGET, Role.MEMBER, AT, ACTOR));
        AuditLogEntry removed = written();
        assertEntry(removed, AuditAction.MEMBER_REMOVED, ACTOR, TARGET);
        assertThat(removed.details()).isEqualTo("{\"role\":\"MEMBER\"}");

        listener.on(new MemberRemoved(ORGANIZATION, TARGET, Role.ADMIN, AT, TARGET));
        AuditLogEntry left = lastOf(2);
        assertEntry(left, AuditAction.MEMBER_LEFT, TARGET, TARGET);
        assertThat(left.details()).isEqualTo("{\"role\":\"ADMIN\"}");
    }

    @Test
    void aDeletedProjectKeepsItsNameAndWhy() {
        listener.on(new ProjectDeleted(TARGET, ORGANIZATION, AT, ACTOR, "Production", ProjectDeleted.Cause.REQUEST));
        AuditLogEntry request = written();
        assertEntry(request, AuditAction.PROJECT_DELETED, ACTOR, TARGET);
        assertThat(request.details()).isEqualTo("{\"name\":\"Production\",\"cause\":\"request\"}");

        listener.on(new ProjectDeleted(
                TARGET, ORGANIZATION, AT, ACTOR, "Production", ProjectDeleted.Cause.ORGANIZATION_DELETED));
        assertThat(lastOf(2).details()).isEqualTo("{\"name\":\"Production\",\"cause\":\"organization-deleted\"}");
    }

    @Test
    void aProjectDeletedWithoutItsNameOrItsCauseIsNotGuessed() {
        org.assertj.core.api.Assertions.assertThatThrownBy(
                        () -> listener.on(new ProjectDeleted(TARGET, ORGANIZATION, AT, ACTOR, null, null)))
                .isInstanceOf(NullPointerException.class);
    }

    @Test
    void aDeletedMonitorKeepsItsNameItsProjectAndWhy() {
        listener.on(new MonitorDeleted(
                TARGET, ORGANIZATION, OTHER, AT, ACTOR, "Payments API", MonitorDeleted.Cause.PROJECT_DELETED));

        AuditLogEntry entry = written();
        assertEntry(entry, AuditAction.MONITOR_DELETED, ACTOR, TARGET);
        assertThat(entry.details())
                .isEqualTo("{\"name\":\"Payments API\",\"projectId\":\"" + OTHER + "\",\"cause\":\"project-deleted\"}");
    }

    @Test
    void pausingAMonitorKeepsTheProjectAndTheCauseAndResumingKeepsTheProject() {
        listener.on(new MonitorPaused(TARGET, ORGANIZATION, OTHER, AT, ACTOR, MonitorPaused.Cause.REQUEST));
        AuditLogEntry paused = written();
        assertEntry(paused, AuditAction.MONITOR_PAUSED, ACTOR, TARGET);
        assertThat(paused.details()).isEqualTo("{\"projectId\":\"" + OTHER + "\",\"cause\":\"request\"}");

        listener.on(new MonitorResumed(TARGET, ORGANIZATION, OTHER, AT, ACTOR));
        AuditLogEntry resumed = lastOf(2);
        assertEntry(resumed, AuditAction.MONITOR_RESUMED, ACTOR, TARGET);
        assertThat(resumed.details()).isEqualTo("{\"projectId\":\"" + OTHER + "\"}");
    }

    @Test
    void aPauseBySystemBecauseTheAccountIsDisabledHasNoActorAndSaysWhy() {
        listener.on(new MonitorPaused(TARGET, ORGANIZATION, OTHER, AT, null, MonitorPaused.Cause.ACCOUNT_DISABLED));

        AuditLogEntry entry = written();
        assertThat(entry.action()).isEqualTo(AuditAction.MONITOR_PAUSED);
        assertThat(entry.actorUserId()).isNull();
        assertThat(entry.targetId()).isEqualTo(TARGET);
        assertThat(entry.details()).isEqualTo("{\"projectId\":\"" + OTHER + "\",\"cause\":\"account-disabled\"}");
    }

    @Test
    void aCreatedChannelKeepsItsNameItsTypeAndItsProjectOrNullForAll() {
        listener.on(new ChannelCreated(TARGET, ORGANIZATION, OTHER, "On call", "EMAIL", AT, ACTOR));
        AuditLogEntry limited = written();
        assertEntry(limited, AuditAction.CHANNEL_CREATED, ACTOR, TARGET);
        assertThat(limited.details())
                .isEqualTo("{\"name\":\"On call\",\"type\":\"EMAIL\",\"projectId\":\"" + OTHER + "\"}");

        listener.on(new ChannelCreated(TARGET, ORGANIZATION, null, "Hook", "WEBHOOK", AT, ACTOR));
        assertThat(lastOf(2).details()).isEqualTo("{\"name\":\"Hook\",\"type\":\"WEBHOOK\",\"projectId\":null}");
    }

    @Test
    void anUpdatedChannelNamesTheFieldsAndNeverTheirValues() {
        listener.on(new ChannelUpdated(
                TARGET,
                ORGANIZATION,
                EnumSet.of(
                        ChannelUpdated.Field.WEBHOOK,
                        ChannelUpdated.Field.NAME,
                        ChannelUpdated.Field.PROJECT_ID,
                        ChannelUpdated.Field.ENABLED,
                        ChannelUpdated.Field.EMAIL),
                AT,
                ACTOR));

        AuditLogEntry entry = written();
        assertEntry(entry, AuditAction.CHANNEL_UPDATED, ACTOR, TARGET);
        assertThat(entry.details())
                .isEqualTo("{\"changed\":[\"name\",\"enabled\",\"projectId\",\"email\",\"webhook\"]}");
    }

    @Test
    void aDeletedChannelKeepsItsNameItsTypeAndWhy() {
        listener.on(
                new ChannelDeleted(TARGET, ORGANIZATION, "On call", "EMAIL", ChannelDeleted.Cause.REQUEST, AT, ACTOR));
        assertThat(written().details()).isEqualTo("{\"name\":\"On call\",\"type\":\"EMAIL\",\"cause\":\"request\"}");

        listener.on(new ChannelDeleted(
                TARGET, ORGANIZATION, "Hook", "WEBHOOK", ChannelDeleted.Cause.PROJECT_DELETED, AT, ACTOR));
        assertThat(lastOf(2).details())
                .isEqualTo("{\"name\":\"Hook\",\"type\":\"WEBHOOK\",\"cause\":\"project-deleted\"}");

        listener.on(new ChannelDeleted(
                TARGET, ORGANIZATION, "Hook", "WEBHOOK", ChannelDeleted.Cause.ORGANIZATION_DELETED, AT, null));
        AuditLogEntry cascade = lastOf(3);
        assertThat(cascade.actorUserId()).isNull();
        assertThat(cascade.details())
                .isEqualTo("{\"name\":\"Hook\",\"type\":\"WEBHOOK\",\"cause\":\"organization-deleted\"}");
    }

    @Test
    void aRotatedSecretHasNoDetails() {
        listener.on(new ChannelSecretRotated(TARGET, ORGANIZATION, AT, ACTOR));

        AuditLogEntry entry = written();
        assertEntry(entry, AuditAction.CHANNEL_SECRET_ROTATED, ACTOR, TARGET);
        assertThat(entry.details()).isEqualTo("{}");
    }

    @Test
    void theOwnerOfAMailboxIsNobody() {
        listener.on(new RecipientConfirmed(TARGET, ORGANIZATION, AT));
        AuditLogEntry confirmed = written();
        assertEntry(confirmed, AuditAction.RECIPIENT_CONFIRMED, null, TARGET);
        assertThat(confirmed.details()).isEqualTo("{}");

        listener.on(new RecipientOptedOut(TARGET, ORGANIZATION, RecipientOptedOut.Via.LINK, AT));
        AuditLogEntry link = lastOf(2);
        assertEntry(link, AuditAction.RECIPIENT_OPTED_OUT, null, TARGET);
        assertThat(link.details()).isEqualTo("{\"via\":\"link\"}");

        listener.on(new RecipientOptedOut(TARGET, ORGANIZATION, RecipientOptedOut.Via.ONE_CLICK, AT));
        assertThat(lastOf(3).details()).isEqualTo("{\"via\":\"one-click\"}");

        listener.on(new RecipientOptedIn(TARGET, ORGANIZATION, AT));
        AuditLogEntry optedIn = lastOf(4);
        assertEntry(optedIn, AuditAction.RECIPIENT_OPTED_IN, null, TARGET);
        assertThat(optedIn.details()).isEqualTo("{}");
    }

    @Test
    void theInstantOfTheEventIsKeptToTheMicrosecondAndTheRequestIdComesFromTheRequest() {
        MDC.put("requestId", "req-123");

        listener.on(new OrganizationDeleted(ORGANIZATION, AT, ACTOR));

        AuditLogEntry entry = written();
        assertThat(entry.occurredAt()).isEqualTo(Instant.parse("2026-12-12T10:15:30.123456Z"));
        assertThat(entry.requestId()).isEqualTo("req-123");
        assertThat(entry.organizationId()).isEqualTo(ORGANIZATION);
    }

    @Test
    void outsideARequestThereIsNoRequestId() {
        listener.on(new OrganizationDeleted(ORGANIZATION, AT, ACTOR));

        assertThat(written().requestId()).isNull();
    }

    @Test
    void everyActionOfTheCatalogHasAShapeTheDatabaseAccepts() {
        for (AuditAction action : AuditAction.values()) {
            assertThat(action.value()).matches("^[a-z]+\\.[a-z_]+$");
            assertThat(action.targetType()).matches("^[a-z]+$");
            assertThat(action.value()).startsWith(action.targetType() + ".");
        }
    }

    private static void assertEntry(AuditLogEntry entry, AuditAction action, UUID actor, UUID target) {
        assertThat(entry.action()).isEqualTo(action);
        assertThat(entry.actorUserId()).isEqualTo(actor);
        assertThat(entry.targetId()).isEqualTo(target);
        assertThat(entry.organizationId()).isEqualTo(ORGANIZATION);
        assertThat(entry.id()).isNotNull();
    }

    private AuditLogEntry written() {
        return lastOf(1);
    }

    /** The n-th entry written to the repository, from 1. */
    private AuditLogEntry lastOf(int count) {
        ArgumentCaptor<AuditLogEntry> captor = ArgumentCaptor.forClass(AuditLogEntry.class);
        verify(repository, org.mockito.Mockito.times(count)).insert(captor.capture());
        return captor.getAllValues().get(count - 1);
    }
}
