package io.github.ricardoord.opswatch.audit;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.audit.AuditKit.Caller;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.shared.web.UnexpectedErrorLog;
import java.io.UnsupportedEncodingException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.IntStream;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * {@code GET /api/v1/organizations/{orgId}/audit-log} through the real security chain: its shape, its filters, its
 * cursor over entries that share an instant, who may read it and what it refuses. Each test has an organization of its
 * own, so none depends on another.
 */
@IntegrationTest
class AuditLogApiIT {

    private static final Instant BASE = Instant.parse("2020-03-10T12:00:00Z");

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    private AuditKit kit;

    @BeforeEach
    void createTheKit() {
        kit = new AuditKit(mvc, jdbc, tokens);
    }

    @Test
    void showsAnEntryWithItsActorByNameItsTargetAndItsDetails() {
        Caller owner = kit.user("Ana");
        UUID organization = kit.organizationOf(owner, "CharityLink");
        assertThat(kit.rename(owner, organization, "Charity Link")).hasStatus(200);
        String requestId = kit.lastRequestId();

        MvcTestResult page = kit.auditLog(owner, organization, "");

        assertThat(page).hasStatus(200);
        assertThat(count(page)).isOne();
        assertThat(string(page, "$.items[0].action")).isEqualTo("organization.updated");
        assertThat(string(page, "$.items[0].id"))
                .isEqualTo(kit.only(organization, "organization.updated").id().toString());
        assertThat(string(page, "$.items[0].occurredAt")).isNotBlank();
        assertThat(string(page, "$.items[0].actor.id")).isEqualTo(owner.id().toString());
        assertThat(string(page, "$.items[0].actor.displayName")).isEqualTo("Ana");
        assertThat(string(page, "$.items[0].target.type")).isEqualTo("organization");
        assertThat(string(page, "$.items[0].target.id")).isEqualTo(organization.toString());
        assertThat(string(page, "$.items[0].details.name.from")).isEqualTo("CharityLink");
        assertThat(string(page, "$.items[0].details.name.to")).isEqualTo("Charity Link");
        assertThat(string(page, "$.items[0].requestId")).isEqualTo(requestId);
        assertThat(page).bodyJson().extractingPath("$.nextCursor").isNull();
        // Nothing that identifies the person beyond the name: no email anywhere in the response
        assertThat(body(page)).doesNotContain(owner.email()).doesNotContain("@");
    }

    @Test
    void anAdminReadsItToo() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        Caller admin = kit.memberOf(organization, Role.ADMIN);
        assertThat(kit.rename(admin, organization, "Charity Link")).hasStatus(200);

        MvcTestResult page = kit.auditLog(admin, organization, "");

        assertThat(page).hasStatus(200);
        assertThat(string(page, "$.items[0].actor.id")).isEqualTo(admin.id().toString());
    }

    @Test
    void anEntryWithoutAUserHasNoActorAndOneOfAGoneAccountKeepsItsId() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID goneAccount = UUID.randomUUID();
        kit.entry(organization, BASE, UUID.randomUUID(), "recipient.confirmed", null);
        kit.entry(organization, BASE.plusSeconds(1), UUID.randomUUID(), "member.removed", goneAccount);

        MvcTestResult page = kit.auditLog(owner, organization, "");

        assertThat(page).hasStatus(200);
        assertThat(string(page, "$.items[0].action")).isEqualTo("member.removed");
        assertThat(string(page, "$.items[0].actor.id")).isEqualTo(goneAccount.toString());
        assertThat(page)
                .bodyJson()
                .extractingPath("$.items[0].actor.displayName")
                .isNull();
        assertThat(string(page, "$.items[1].action")).isEqualTo("recipient.confirmed");
        assertThat(page).bodyJson().extractingPath("$.items[1].actor").isNull();
        assertThat(string(page, "$.items[1].target.type")).isEqualTo("recipient");
    }

    @Test
    void listsOnlyTheEntriesOfTheOrganizationNewestFirst() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID other = kit.organizationOf(kit.user(), "Other");
        UUID oldest = kit.entry(organization, BASE, UUID.randomUUID(), "monitor.paused", owner.id());
        UUID middle = kit.entry(organization, BASE.plusSeconds(10), UUID.randomUUID(), "monitor.resumed", owner.id());
        UUID newest = kit.entry(organization, BASE.plusSeconds(20), UUID.randomUUID(), "monitor.deleted", owner.id());
        kit.entry(other, BASE.plusSeconds(15), UUID.randomUUID(), "monitor.deleted", owner.id());

        MvcTestResult page = kit.auditLog(owner, organization, "");

        assertThat(ids(page)).containsExactly(newest.toString(), middle.toString(), oldest.toString());
    }

    @Test
    void filtersByActionByActorAndByTime() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID someoneElse = UUID.randomUUID();
        UUID paused = kit.entry(organization, BASE, UUID.randomUUID(), "monitor.paused", owner.id());
        UUID resumed = kit.entry(organization, BASE.plusSeconds(60), UUID.randomUUID(), "monitor.resumed", someoneElse);
        UUID deleted = kit.entry(organization, BASE.plusSeconds(120), UUID.randomUUID(), "monitor.deleted", owner.id());

        assertThat(ids(kit.auditLog(owner, organization, "action=monitor.paused")))
                .containsExactly(paused.toString());
        // Repeated: any of them
        assertThat(ids(kit.auditLog(owner, organization, "action=monitor.paused&action=monitor.deleted")))
                .containsExactly(deleted.toString(), paused.toString());
        assertThat(ids(kit.auditLog(owner, organization, "actorId=" + someoneElse)))
                .containsExactly(resumed.toString());
        assertThat(ids(kit.auditLog(owner, organization, "actorId=" + owner.id() + "&action=monitor.deleted")))
                .containsExactly(deleted.toString());
        // from included, to excluded
        assertThat(ids(kit.auditLog(
                        owner, organization, "from=" + BASE.plusSeconds(60) + "&to=" + BASE.plusSeconds(120))))
                .containsExactly(resumed.toString());
        assertThat(ids(kit.auditLog(owner, organization, "from=" + BASE.plusSeconds(60))))
                .containsExactly(deleted.toString(), resumed.toString());
        assertThat(ids(kit.auditLog(owner, organization, "to=" + BASE.plusSeconds(60))))
                .containsExactly(paused.toString());
        assertThat(ids(kit.auditLog(owner, organization, "action=monitor.paused&from=" + BASE.plusSeconds(1))))
                .isEmpty();
    }

    /**
     * Five entries at one instant and one at each side, in pages of one: every entry once, in the order of
     * {@code (occurred_at, id)} descending. A cursor that only knew the instant would skip some or repeat them.
     */
    @Test
    void walksEntriesThatShareAnInstantWithoutSkippingOrRepeatingAny() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        List<UUID> expected = new ArrayList<>();
        expected.add(kit.entry(organization, BASE.plusSeconds(1), UUID.randomUUID(), "monitor.paused", owner.id()));
        // PostgreSQL compares uuids byte by byte, as the text of a lowercase uuid does; UUID.compareTo does not
        IntStream.rangeClosed(1, 5)
                .mapToObj(number -> UUID.randomUUID())
                .sorted(Comparator.comparing(UUID::toString).reversed())
                .forEach(id -> expected.add(kit.entry(organization, BASE, id, "monitor.resumed", owner.id())));
        expected.add(kit.entry(organization, BASE.minusSeconds(1), UUID.randomUUID(), "monitor.deleted", owner.id()));

        assertThat(walk(owner, organization, 1)).containsExactlyElementsOf(strings(expected));
        assertThat(walk(owner, organization, 2)).containsExactlyElementsOf(strings(expected));
        assertThat(walk(owner, organization, 7)).containsExactlyElementsOf(strings(expected));
    }

    @Test
    void theCursorKeepsTheFiltersOfTheNextRequest() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        for (int number = 0; number < 4; number++) {
            kit.entry(organization, BASE, UUID.randomUUID(), "monitor.paused", owner.id());
            kit.entry(organization, BASE, UUID.randomUUID(), "monitor.resumed", owner.id());
        }
        Set<String> paused = new HashSet<>(ids(kit.auditLog(owner, organization, "action=monitor.paused")));

        assertThat(walk(owner, organization, 1, "action=monitor.paused"))
                .hasSize(4)
                .allMatch(paused::contains);
    }

    @Test
    void refusesWhatItDoesNotAllow() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        String now = BASE.toString();
        List<String> notRefused = new ArrayList<>();

        for (String query : List.of(
                "action=monitor.exploded",
                "action=MONITOR.PAUSED",
                "action=monitor.paused&action=nothing",
                "actorId=not-a-uuid",
                "actorId=1-1-1-1-1",
                "actorId=",
                "from=yesterday",
                "to=2020-13-01T00:00:00Z",
                "from=-0001-01-01T00:00:00Z",
                "from=" + now + "&to=" + now,
                "from=" + BASE.plusSeconds(1) + "&to=" + now,
                "limit=0",
                "limit=201",
                "limit=many",
                "cursor=not-a-cursor",
                // The cursor of a time series has no id
                "cursor=eyJjIjoiMjAyMC0wMy0xMFQxMjowMDowMFoifQ")) {
            if (kit.auditLog(owner, organization, query).getResponse().getStatus() != 400) {
                notRefused.add(query);
            }
        }
        assertThat(notRefused).as("queries that were not answered with 400").isEmpty();
        assertThat(kit.auditLog(owner, organization, "actorId=not-a-uuid"))
                .hasStatus(400)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("invalid-parameter");
        assertThat(kit.auditLog(owner, organization, "limit=200")).hasStatus(200);
    }

    /** OW-050: years that neither {@code OffsetDateTime} nor {@code timestamptz} hold are the client's mistake. */
    @Test
    void rejectsAFromOrAToOutsideYearsOneToNineThousandNineHundredNinetyNineWithoutLoggingAnError() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");

        try (UnexpectedErrorLog log = new UnexpectedErrorLog()) {
            for (String parameter : List.of("from", "to")) {
                for (String value : List.of(
                        "+300000-01-01T00:00:00Z",
                        "+1000000000-01-01T00:00:00Z",
                        "+10000-01-01T00:00:00Z",
                        "-0001-12-31T23:59:59Z")) {
                    assertThat(kit.auditLog(owner, organization, Map.of(parameter, value)))
                            .as("%s=%s", parameter, value)
                            .hasStatus(400)
                            .bodyJson()
                            .extractingPath("$.code")
                            .isEqualTo("invalid-parameter");
                }
            }
            assertThat(kit.auditLog(owner, organization, Map.of("from", "+300000-01-01T00:00:00Z")))
                    .bodyJson()
                    .extractingPath("$.detail")
                    .isEqualTo("'from' must be between 0001-01-01T00:00:00Z and 9999-12-31T23:59:59.999999Z.");
            assertThat(log.errors()).isEmpty();
        }
    }

    @Test
    void acceptsAFromAndAToInYearsOneAndNineThousandNineHundredNinetyNine() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");

        assertThat(kit.auditLog(owner, organization, "from=0001-01-01T00:00:00Z&to=0001-01-01T00:00:01Z"))
                .hasStatus(200);
        assertThat(kit.auditLog(owner, organization, "from=9999-12-31T23:59:59Z&to=9999-12-31T23:59:59.999999Z"))
                .hasStatus(200);
        assertThat(kit.auditLog(owner, organization, "from=0001-01-01T00:00:00Z"))
                .hasStatus(200);
        assertThat(kit.auditLog(owner, organization, "to=9999-12-31T23:59:59.999999Z"))
                .hasStatus(200);
    }

    /** Like no filter: the same parameter Spring turns into an empty list. */
    @Test
    void anEmptyActionIsNoFilter() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        UUID paused = kit.entry(organization, BASE, UUID.randomUUID(), "monitor.paused", owner.id());
        UUID resumed = kit.entry(organization, BASE.plusSeconds(1), UUID.randomUUID(), "monitor.resumed", owner.id());

        assertThat(ids(kit.auditLog(owner, organization, "action=")))
                .containsExactly(resumed.toString(), paused.toString());
    }

    @Test
    void refusesAMemberAndAViewerAndHidesTheOrganizationFromWhoIsNotOne() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        kit.entry(organization, BASE, UUID.randomUUID(), "monitor.paused", owner.id());

        for (Role role : List.of(Role.MEMBER, Role.VIEWER)) {
            Caller caller = kit.memberOf(organization, role);
            assertThat(kit.auditLog(caller, organization, "")).as("%s", role).hasStatus(403);
        }
        Caller stranger = kit.user();
        assertThat(kit.auditLog(stranger, organization, "")).hasStatus(404);
        // The same answer as for an organization that does not exist
        assertThat(kit.auditLog(owner, UUID.randomUUID(), "")).hasStatus(404);
    }

    @Test
    void nobodyReadsTheEntriesOfADeletedOrganization() {
        Caller owner = kit.user();
        UUID organization = kit.organizationOf(owner, "CharityLink");
        assertThat(kit.deleteOrganization(owner, organization)).hasStatus(204);

        assertThat(kit.auditLog(owner, organization, "")).hasStatus(404);
        // They stay in the table until the purge
        assertThat(kit.entries(organization, "organization.deleted")).hasSize(1);
    }

    /** The ids of every page, following {@code nextCursor} until there is none. */
    private List<String> walk(Caller caller, UUID organization, int limit, String... filters) {
        List<String> seen = new ArrayList<>();
        String base = String.join("&", filters);
        String cursor = null;
        for (int pages = 0; pages < 50; pages++) {
            String query =
                    (base.isEmpty() ? "" : base + "&") + "limit=" + limit + (cursor == null ? "" : "&cursor=" + cursor);
            MvcTestResult page = kit.auditLog(caller, organization, query);
            assertThat(page).hasStatus(200);
            seen.addAll(ids(page));
            cursor = nextCursor(page);
            if (cursor == null) {
                return seen;
            }
        }
        throw new AssertionError("the cursor never ended");
    }

    private static List<String> strings(List<UUID> ids) {
        return ids.stream().map(UUID::toString).toList();
    }

    private static List<String> ids(MvcTestResult page) {
        assertThat(page).hasStatus(200);
        return JsonPath.read(body(page), "$.items[*].id");
    }

    private static int count(MvcTestResult page) {
        return ((List<?>) JsonPath.read(body(page), "$.items")).size();
    }

    private static @Nullable String nextCursor(MvcTestResult page) {
        return JsonPath.read(body(page), "$.nextCursor");
    }

    private static String string(MvcTestResult page, String path) {
        return JsonPath.read(body(page), path);
    }

    private static String body(MvcTestResult page) {
        try {
            return page.getResponse().getContentAsString();
        } catch (UnsupportedEncodingException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
