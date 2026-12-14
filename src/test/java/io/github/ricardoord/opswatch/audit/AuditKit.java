package io.github.ricardoord.opswatch.audit;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.github.ricardoord.opswatch.TestHostResolver;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestEmails;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.shared.web.RequestIdFilter;
import java.io.UnsupportedEncodingException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.awaitility.Awaitility;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MockMvcTester.MockMvcRequestBuilder;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * What the integration tests of the audit log share: signed-in users (rows of {@code users}, verified, with a token
 * issued directly), the requests of every module that leaves an entry, and the entries read from the table. The only
 * way to cause an action is through the API of its module, like a client would.
 *
 * <p>Every request carries an {@code X-Request-Id} of its own, which {@link #lastRequestId} gives back.
 */
public final class AuditKit {

    /** Where a webhook can point to: the fake DNS of the tests resolves it to a public address. */
    public static final String WEBHOOK_HOST = TestHostResolver.PUBLIC_HOST;

    public static final String HEALTH = "https://" + TestHostResolver.PUBLIC_HOST + "/health";

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String INVITATION_SUBJECT = "You have been invited to an OpsWatch organization";
    private static final String CONFIRMATION_SUBJECT = "Confirm that you want to receive OpsWatch notices";

    private final MockMvcTester mvc;
    private final JdbcTemplate jdbc;
    private final AccessTokenIssuer tokens;
    private String lastRequestId = "";

    public AuditKit(MockMvcTester mvc, JdbcTemplate jdbc, AccessTokenIssuer tokens) {
        this.mvc = mvc;
        this.jdbc = jdbc;
        this.tokens = tokens;
    }

    /** A signed-in user with a verified email. */
    public record Caller(UUID id, String token, String email) {}

    /** One row of {@code audit_log_entries}. {@code details} is what the table keeps, parsed. */
    public record Row(
            UUID id,
            UUID organizationId,
            Instant occurredAt,
            @Nullable UUID actor,
            String action,
            String targetType,
            UUID targetId,
            Map<String, Object> details,
            @Nullable String requestId) {}

    // Users and organizations

    public Caller user() {
        return user("Ana");
    }

    public Caller user(String displayName) {
        UUID id = UUID.randomUUID();
        String email = uniqueEmail();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, email_verified_at, created_at, updated_at)
                VALUES (?, ?, ?, '{bcrypt}not-a-real-hash', now(), now(), now())""", id, email, displayName);
        return new Caller(id, tokens.issue(id).value(), email);
    }

    /** Through the API, so that the owner is the creator. */
    public UUID organizationOf(Caller owner, String name) {
        MvcTestResult created =
                exchange(owner, json(mvc.post(), "/api/v1/organizations", "{\"name\": \"%s\"}".formatted(name)));
        assertThat(created).hasStatus(201);
        return UUID.fromString(read(created, "$.id"));
    }

    /** A member by SQL: how members are added is tested elsewhere. */
    public Caller memberOf(UUID organization, Role role) {
        Caller caller = user("Member");
        jdbc.update("""
                INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", organization, caller.id(), role.name());
        return caller;
    }

    public MvcTestResult rename(Caller caller, UUID organization, String name) {
        return exchange(
                caller,
                json(mvc.patch(), "/api/v1/organizations/" + organization, "{\"name\": \"%s\"}".formatted(name)));
    }

    public MvcTestResult deleteOrganization(Caller caller, UUID organization) {
        return exchange(caller, mvc.delete().uri("/api/v1/organizations/" + organization));
    }

    // Members and invitations

    public MvcTestResult changeRole(Caller caller, UUID organization, UUID member, Role role) {
        return exchange(
                caller,
                json(
                        mvc.patch(),
                        "/api/v1/organizations/" + organization + "/members/" + member,
                        "{\"role\": \"%s\"}".formatted(role)));
    }

    public MvcTestResult removeMember(Caller caller, UUID organization, UUID member) {
        return exchange(caller, mvc.delete().uri("/api/v1/organizations/" + organization + "/members/" + member));
    }

    public MvcTestResult invite(Caller caller, UUID organization, String email, Role role) {
        return exchange(
                caller,
                json(
                        mvc.post(),
                        "/api/v1/organizations/" + organization + "/invitations",
                        "{\"email\": \"%s\", \"role\": \"%s\"}".formatted(email, role)));
    }

    /** Invites and expects 201: the id of the invitation. */
    public UUID invited(Caller caller, UUID organization, String email, Role role) {
        MvcTestResult created = invite(caller, organization, email, role);
        assertThat(created).hasStatus(201);
        return UUID.fromString(read(created, "$.id"));
    }

    public MvcTestResult revokeInvitation(Caller caller, UUID invitation) {
        return exchange(caller, mvc.delete().uri("/api/v1/invitations/" + invitation));
    }

    public MvcTestResult accept(Caller caller, String token) {
        return exchange(caller, json(mvc.post(), "/api/v1/invitations/accept", "{\"token\": \"%s\"}".formatted(token)));
    }

    /** The token of the first invitation email that arrived at the address, waiting for it. */
    public String invitationToken(String email) {
        Awaitility.await()
                .atMost(Duration.ofSeconds(15))
                .until(() ->
                        !TestMailServer.messagesTo(email, INVITATION_SUBJECT).isEmpty());
        return TestEmails.invitationToken(
                TestMailServer.messagesTo(email, INVITATION_SUBJECT).getFirst());
    }

    // Projects and monitors

    public UUID project(Caller caller, UUID organization, String name) {
        MvcTestResult created = exchange(
                caller,
                json(
                        mvc.post(),
                        "/api/v1/organizations/" + organization + "/projects",
                        "{\"name\": \"%s\"}".formatted(name)));
        assertThat(created).hasStatus(201);
        return UUID.fromString(read(created, "$.id"));
    }

    public MvcTestResult deleteProject(Caller caller, UUID project) {
        return exchange(caller, mvc.delete().uri("/api/v1/projects/" + project));
    }

    public UUID monitor(Caller caller, UUID project, String name) {
        MvcTestResult created = exchange(
                caller,
                json(
                        mvc.post(),
                        "/api/v1/projects/" + project + "/monitors",
                        "{\"name\": \"%s\", \"url\": \"%s\"}".formatted(name, HEALTH)));
        assertThat(created).hasStatus(201);
        return UUID.fromString(read(created, "$.id"));
    }

    public MvcTestResult pause(Caller caller, UUID monitor) {
        return exchange(caller, mvc.post().uri("/api/v1/monitors/" + monitor + "/pause"));
    }

    public MvcTestResult resume(Caller caller, UUID monitor) {
        return exchange(caller, mvc.post().uri("/api/v1/monitors/" + monitor + "/resume"));
    }

    public MvcTestResult deleteMonitor(Caller caller, UUID monitor) {
        return exchange(caller, mvc.delete().uri("/api/v1/monitors/" + monitor));
    }

    // Channels and recipients

    public MvcTestResult createEmailChannel(
            Caller caller, UUID organization, String name, @Nullable UUID project, String... recipients) {
        return exchange(
                caller,
                json(mvc.post(), "/api/v1/organizations/" + organization + "/notification-channels", """
                        {"name": "%s", "type": "EMAIL", "projectId": %s, "email": {"recipients": [%s]}}""".formatted(
                                name, quoted(project), quoted(recipients))));
    }

    public UUID emailChannel(
            Caller caller, UUID organization, String name, @Nullable UUID project, String... recipients) {
        MvcTestResult created = createEmailChannel(caller, organization, name, project, recipients);
        assertThat(created).hasStatus(201);
        return UUID.fromString(read(created, "$.id"));
    }

    public MvcTestResult createWebhookChannel(
            Caller caller, UUID organization, String name, @Nullable UUID project, String url) {
        return exchange(
                caller,
                json(mvc.post(), "/api/v1/organizations/" + organization + "/notification-channels", """
                        {"name": "%s", "type": "WEBHOOK", "projectId": %s, "webhook": {"url": "%s"}}""".formatted(
                                name, quoted(project), url)));
    }

    public UUID webhookChannel(Caller caller, UUID organization, String name, @Nullable UUID project, String url) {
        MvcTestResult created = createWebhookChannel(caller, organization, name, project, url);
        assertThat(created).hasStatus(201);
        return UUID.fromString(read(created, "$.id"));
    }

    public MvcTestResult patchChannel(Caller caller, UUID channel, String body) {
        return exchange(caller, json(mvc.patch(), "/api/v1/notification-channels/" + channel, body));
    }

    public MvcTestResult rotateSecret(Caller caller, UUID channel) {
        return exchange(caller, mvc.post().uri("/api/v1/notification-channels/" + channel + "/rotate-secret"));
    }

    public MvcTestResult deleteChannel(Caller caller, UUID channel) {
        return exchange(caller, mvc.delete().uri("/api/v1/notification-channels/" + channel));
    }

    /** The token of the first confirmation email that arrived at the address, waiting for it. */
    public String confirmationToken(String address) {
        Awaitility.await()
                .atMost(Duration.ofSeconds(15))
                .until(() -> !TestMailServer.messagesTo(address, CONFIRMATION_SUBJECT)
                        .isEmpty());
        return TestEmails.recipientToken(
                TestMailServer.messagesTo(address, CONFIRMATION_SUBJECT).getFirst());
    }

    /** The opt-out token of the footer of the first confirmation email that arrived at the address. */
    public String unsubscribeToken(String address) {
        confirmationToken(address);
        return TestEmails.unsubscribeToken(
                TestMailServer.messagesTo(address, CONFIRMATION_SUBJECT).getFirst());
    }

    /** The confirmation of the address, by SQL: the table seals the address, but the id of the organization is known. */
    public UUID confirmationOf(UUID organization) {
        return jdbc.queryForObject(
                "SELECT id FROM recipient_confirmations WHERE organization_id = ?", UUID.class, organization);
    }

    public MvcTestResult confirm(String token) {
        return publicPost("confirm", token);
    }

    public MvcTestResult unsubscribe(String token) {
        return publicPost("unsubscribe", token);
    }

    public MvcTestResult resubscribe(String token) {
        return publicPost("resubscribe", token);
    }

    public MvcTestResult oneClick(String token) {
        return mvc.post()
                .uri("/api/v1/notification-recipients/one-click-unsubscribe?token=" + token)
                .header(RequestIdFilter.HEADER, nextRequestId())
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .formField("List-Unsubscribe", "One-Click")
                .exchange();
    }

    private MvcTestResult publicPost(String action, String token) {
        return mvc.post()
                .uri("/api/v1/notification-recipients/" + action)
                .header(RequestIdFilter.HEADER, nextRequestId())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\": \"%s\"}".formatted(token))
                .exchange();
    }

    // The entries

    /** {@code GET} of the audit log of the organization; {@code query} is the raw query string, without the {@code ?}. */
    public MvcTestResult auditLog(Caller caller, UUID organization, String query) {
        return exchange(
                caller,
                mvc.get()
                        .uri("/api/v1/organizations/" + organization + "/audit-log"
                                + (query.isEmpty() ? "" : "?" + query)));
    }

    /**
     * {@code GET} of the audit log with the parameters as the server receives them, already decoded. In the query
     * string of {@link #auditLog(Caller, UUID, String)} a {@code +} reaches the server as a space and a {@code %2B} is
     * encoded again, so it cannot send the {@code +} of an expanded year such as {@code +300000-01-01T00:00:00Z}.
     */
    public MvcTestResult auditLog(Caller caller, UUID organization, Map<String, String> parameters) {
        MockMvcRequestBuilder request = mvc.get().uri("/api/v1/organizations/" + organization + "/audit-log");
        parameters.forEach(request::param);
        return exchange(caller, request);
    }

    /**
     * Writes a row of the table directly, for what a test needs at a given instant or in a given amount. The target is
     * a random id of the kind the action has.
     */
    public UUID entry(UUID organization, Instant occurredAt, UUID id, String action, @Nullable UUID actor) {
        UUID target = UUID.randomUUID();
        jdbc.update(
                """
                INSERT INTO audit_log_entries (id, organization_id, occurred_at, actor_user_id, action, target_type, target_id,
                                               details, request_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, '{}', NULL)""",
                id,
                organization,
                OffsetDateTime.ofInstant(occurredAt, ZoneOffset.UTC),
                actor,
                action,
                action.substring(0, action.indexOf('.')),
                target);
        return id;
    }

    /** The entries of the organization, oldest first, those of one instant in the order they were written. */
    public List<Row> entries(UUID organization) {
        return jdbc.query(
                """
                SELECT id, organization_id, occurred_at, actor_user_id, action, target_type, target_id,
                       details::text AS details, request_id
                FROM audit_log_entries WHERE organization_id = ? ORDER BY occurred_at, id""",
                (rs, number) -> new Row(
                        rs.getObject("id", UUID.class),
                        rs.getObject("organization_id", UUID.class),
                        rs.getObject("occurred_at", OffsetDateTime.class).toInstant(),
                        rs.getObject("actor_user_id", UUID.class),
                        rs.getString("action"),
                        rs.getString("target_type"),
                        rs.getObject("target_id", UUID.class),
                        parse(rs.getString("details")),
                        rs.getString("request_id")),
                organization);
    }

    public List<Row> entries(UUID organization, String action) {
        return entries(organization).stream()
                .filter(row -> row.action().equals(action))
                .toList();
    }

    /** The only entry of the action in the organization. */
    public Row only(UUID organization, String action) {
        List<Row> found = entries(organization, action);
        assertThat(found).as("the entries of %s", action).hasSize(1);
        return found.getFirst();
    }

    public String lastRequestId() {
        return lastRequestId;
    }

    /** {@code details} as the table keeps it, for comparing: {@code details("role", "ADMIN")}. */
    public static Map<String, Object> details(Object... keysAndValues) {
        Map<String, Object> details = new LinkedHashMap<>();
        for (int index = 0; index < keysAndValues.length; index += 2) {
            details.put((String) keysAndValues[index], keysAndValues[index + 1]);
        }
        return details;
    }

    // Requests

    private MvcTestResult exchange(Caller caller, MockMvcRequestBuilder request) {
        return request.header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token())
                .header(RequestIdFilter.HEADER, nextRequestId())
                .exchange();
    }

    private String nextRequestId() {
        lastRequestId = "req-" + UUID.randomUUID();
        return lastRequestId;
    }

    private static MockMvcRequestBuilder json(MockMvcRequestBuilder request, String uri, String body) {
        return request.uri(uri).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    public static String read(MvcTestResult result, String path) {
        try {
            return JsonPath.read(result.getResponse().getContentAsString(), path);
        } catch (UnsupportedEncodingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static Map<String, Object> parse(String json) {
        return JSON.readValue(json, new TypeReference<Map<String, Object>>() {});
    }

    private static String quoted(@Nullable UUID id) {
        return id == null ? "null" : "\"" + id + "\"";
    }

    private static String quoted(String... values) {
        return Arrays.stream(values).map(value -> "\"" + value + "\"").collect(Collectors.joining(", "));
    }
}
