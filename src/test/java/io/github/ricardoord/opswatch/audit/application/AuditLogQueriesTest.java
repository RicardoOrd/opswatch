package io.github.ricardoord.opswatch.audit.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import io.github.ricardoord.opswatch.audit.domain.AuditAction;
import io.github.ricardoord.opswatch.audit.domain.AuditLogEntry;
import io.github.ricardoord.opswatch.audit.domain.AuditLogRepository;
import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.identity.UserSummary;
import io.github.ricardoord.opswatch.organization.AccessControl;
import io.github.ricardoord.opswatch.organization.Permission;
import io.github.ricardoord.opswatch.shared.error.InvalidParameterException;
import io.github.ricardoord.opswatch.shared.error.PermissionDeniedException;
import io.github.ricardoord.opswatch.shared.web.CursorPage;
import io.github.ricardoord.opswatch.shared.web.KeysetQuery;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** What the reading of the audit log decides before and after the query; the query itself is in {@code AuditLogApiIT}. */
class AuditLogQueriesTest {

    private static final Instant AT = Instant.parse("2026-12-12T10:00:00Z");

    private final AccessControl access = mock(AccessControl.class);
    private final AuditLogRepository entries = mock(AuditLogRepository.class);
    private final UserDirectory users = mock(UserDirectory.class);
    private final AuditLogQueries queries = new AuditLogQueries(access, entries, users);

    private final UUID user = UUID.randomUUID();
    private final UUID organization = UUID.randomUUID();

    @Test
    void asksForTheAuditPermissionBeforeTouchingTheTable() {
        when(access.require(user, organization, Permission.AUDIT_READ)).thenThrow(new PermissionDeniedException("no"));

        assertThatThrownBy(() -> read(List.of(), null, null, null)).isInstanceOf(PermissionDeniedException.class);

        verifyNoInteractions(entries, users);
    }

    @ParameterizedTest
    @ValueSource(strings = {"member.exploded", "MEMBER.REMOVED", "", "member", "member.removed,member.left"})
    void refusesAnActionOutsideTheCatalog(String action) {
        assertThatThrownBy(() -> read(List.of("member.removed", action), null, null, null))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessageContaining("'action' must be one of: organization.updated,");

        verifyNoInteractions(entries);
    }

    @ParameterizedTest
    @ValueSource(strings = {"nobody", "", "1-1-1-1-1", "0192f3a4-5b6c-7d8e-9fa0-b1c2d3e4f5a6 and more"})
    void refusesAnActorThatIsNotAUuid(String actorId) {
        assertThatThrownBy(() -> read(List.of(), actorId, null, null))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessage("'actorId' must be a UUID.");

        verifyNoInteractions(entries);
    }

    @Test
    void refusesAnEmptyOrBackwardsRange() {
        assertThatThrownBy(() -> read(List.of(), null, AT, AT))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessage("'from' must be before 'to'.");
        assertThatThrownBy(() -> read(List.of(), null, AT, AT.minusSeconds(1)))
                .isInstanceOf(InvalidParameterException.class);

        verifyNoInteractions(entries);
    }

    @Test
    void passesTheFiltersToTheQueryAndAsksForOneRowMoreThanTheLimit() {
        UUID actor = UUID.randomUUID();
        when(entries.findPage(any(), any(), any(), any(), any(), any(), anyInt()))
                .thenReturn(List.of());

        queries.entriesOf(
                user,
                organization,
                List.of(" member.removed ", "member.left", "member.left"),
                actor.toString(),
                AT,
                AT.plusSeconds(1),
                new KeysetQuery(20, null));

        verify(entries)
                .findPage(
                        organization,
                        Set.of(AuditAction.MEMBER_REMOVED, AuditAction.MEMBER_LEFT),
                        actor,
                        AT,
                        AT.plusSeconds(1),
                        null,
                        21);
    }

    /** Several entries by the same person and one by a gone account: one lookup for the page, never the email. */
    @Test
    void namesTheActorsOfThePageInOneLookupAndKeepsTheIdOfAGoneAccount() {
        UUID ana = UUID.randomUUID();
        UUID gone = UUID.randomUUID();
        when(entries.findPage(any(), any(), any(), any(), any(), any(), anyInt()))
                .thenReturn(List.of(
                        entry(ana, AT.plusSeconds(3)),
                        entry(null, AT.plusSeconds(2)),
                        entry(gone, AT.plusSeconds(1)),
                        entry(ana, AT)));
        when(users.findAllById(any())).thenReturn(Map.of(ana, new UserSummary(ana, "ana@example.com", "Ana")));

        CursorPage<AuditLogItem> page = read(List.of(), null, null, null);

        assertThat(page.items())
                .extracting(AuditLogItem::actor)
                .containsExactly(
                        new AuditLogItem.Actor(ana, "Ana"),
                        null,
                        new AuditLogItem.Actor(gone, null),
                        new AuditLogItem.Actor(ana, "Ana"));
        verify(users).findAllById(Set.of(ana, gone));
        assertThat(page.nextCursor()).isNull();
    }

    @Test
    void doesNotLookUpUsersWhenNoEntryHasOne() {
        when(entries.findPage(any(), any(), any(), any(), any(), any(), anyInt()))
                .thenReturn(List.of(entry(null, AT)));

        read(List.of(), null, null, null);

        verify(users, never()).findAllById(any());
    }

    @Test
    void theExtraRowGivesTheCursorOfTheLastEntryShown() {
        UUID shown = new UUID(2, 0);
        when(entries.findPage(any(), any(), any(), any(), any(), any(), eq(2)))
                .thenReturn(List.of(entry(shown, null, AT), entry(new UUID(1, 0), null, AT)));

        CursorPage<AuditLogItem> page =
                queries.entriesOf(user, organization, List.of(), null, null, null, new KeysetQuery(1, null));

        assertThat(page.items()).extracting(AuditLogItem::id).containsExactly(shown);
        assertThat(page.nextCursor()).isNotBlank();
    }

    private CursorPage<AuditLogItem> read(List<String> actions, String actorId, Instant from, Instant to) {
        return queries.entriesOf(user, organization, actions, actorId, from, to, new KeysetQuery(50, null));
    }

    private AuditLogEntry entry(UUID actor, Instant at) {
        return entry(UUID.randomUUID(), actor, at);
    }

    private AuditLogEntry entry(UUID id, UUID actor, Instant at) {
        return new AuditLogEntry(
                id, organization, at, actor, AuditAction.MEMBER_REMOVED, UUID.randomUUID(), "{}", null);
    }
}
