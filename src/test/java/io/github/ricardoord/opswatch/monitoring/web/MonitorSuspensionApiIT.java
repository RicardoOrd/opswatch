package io.github.ricardoord.opswatch.monitoring.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestHostResolver;
import io.github.ricardoord.opswatch.identity.TestAccounts;
import io.github.ricardoord.opswatch.organization.Role;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MockMvcTester.MockMvcRequestBuilder;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * What a suspension forbids through the API (OW-061): creating and resuming monitors when the organization has no
 * active owner, when the caller's account is disabled and, to resume, when the creator's is. The access token of the
 * disabled account is still valid, as it is for up to 15 minutes in production: it is the case these rules exist for.
 */
@IntegrationTest
class MonitorSuspensionApiIT {

    private static final String PASSWORD = "correct horse battery";
    private static final String HEALTH = "https://" + TestHostResolver.PUBLIC_HOST + "/health";

    private static final String NO_OWNER = "Monitoring is suspended in this organization: it has no active owner.";
    private static final String CALLER = "This account cannot start monitors.";
    private static final String CREATOR = "This monitor is suspended. Create it again to keep checking its URL.";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void creatingInAnOrganizationWithoutAnActiveOwnerIsRefused() {
        Caller owner = signedIn();
        String organization = organizationOf(owner);
        String project = projectOf(owner, organization);
        Caller admin = memberOf(organization, Role.ADMIN);
        assertThat(create(admin, project, "Before")).hasStatus(201);

        disable(owner);

        assertBusinessRule(create(admin, project, "After"), NO_OWNER);
        assertThat(monitorsNamed(project, "After")).isZero();
    }

    /** The owner that is disabled is told about the organization, not about itself: the first reason wins. */
    @Test
    void theOrganizationWithoutAnOwnerIsReportedBeforeTheDisabledCaller() {
        Caller owner = signedIn();
        String organization = organizationOf(owner);
        String project = projectOf(owner, organization);

        disable(owner);

        assertBusinessRule(create(owner, project, "After"), NO_OWNER);
    }

    @Test
    void aDisabledCallerCannotCreateEvenIfAnotherOwnerKeepsTheOrganizationAlive() {
        Caller owner = signedIn();
        String organization = organizationOf(owner);
        String project = projectOf(owner, organization);
        Caller secondOwner = memberOf(organization, Role.OWNER);
        Caller disabledAdmin = memberOf(organization, Role.ADMIN);

        disable(disabledAdmin);

        assertBusinessRule(create(disabledAdmin, project, "Rogue"), CALLER);
        assertThat(monitorsNamed(project, "Rogue")).isZero();
        assertThat(create(secondOwner, project, "Fine")).hasStatus(201);
    }

    @Test
    void resumingInAnOrganizationWithoutAnActiveOwnerIsRefused() {
        Caller owner = signedIn();
        String organization = organizationOf(owner);
        String project = projectOf(owner, organization);
        Caller admin = memberOf(organization, Role.ADMIN);
        String id = monitorOf(admin, project, "Payments API");
        assertThat(post(admin, id, "pause")).hasStatus(200);

        disable(owner);

        assertBusinessRule(post(admin, id, "resume"), NO_OWNER);
        assertThat(statusOf(id)).isEqualTo("PAUSED");
    }

    /** The case of the third acceptance criterion: someone disabled resuming the monitor of an active person. */
    @Test
    void aDisabledCallerCannotResumeTheMonitorOfAnActivePerson() {
        Caller owner = signedIn();
        String organization = organizationOf(owner);
        String project = projectOf(owner, organization);
        Caller admin = memberOf(organization, Role.ADMIN);
        String id = monitorOf(owner, project, "Payments API");
        assertThat(post(owner, id, "pause")).hasStatus(200);

        disable(admin);

        assertBusinessRule(post(admin, id, "resume"), CALLER);
        assertThat(statusOf(id)).isEqualTo("PAUSED");
    }

    @Test
    void theMonitorOfADisabledCreatorCannotBeResumedByAnActivePersonWhoCreatesItAgainInstead() {
        Caller owner = signedIn();
        String organization = organizationOf(owner);
        String project = projectOf(owner, organization);
        Caller admin = memberOf(organization, Role.ADMIN);
        String id = monitorOf(admin, project, "Payments API");
        assertThat(post(owner, id, "pause")).hasStatus(200);

        disable(admin);

        assertBusinessRule(post(owner, id, "resume"), CREATOR);
        assertThat(statusOf(id)).isEqualTo("PAUSED");
        // What the message says to do
        assertThat(as(owner, mvc.delete().uri("/api/v1/monitors/" + id)).exchange())
                .hasStatus(204);
        assertThat(create(owner, project, "Payments API")).hasStatus(201);
    }

    @Test
    void reactivatingTheCreatorLetsTheMonitorBeResumedAgain() {
        Caller owner = signedIn();
        String organization = organizationOf(owner);
        String project = projectOf(owner, organization);
        Caller admin = memberOf(organization, Role.ADMIN);
        String id = monitorOf(admin, project, "Payments API");
        assertThat(post(owner, id, "pause")).hasStatus(200);
        disable(admin);
        assertBusinessRule(post(owner, id, "resume"), CREATOR);

        jdbc.update(
                "UPDATE users SET status = 'ACTIVE', version = version + 1 WHERE id = ?", UUID.fromString(admin.id()));

        assertThat(post(owner, id, "resume")).hasStatus(200);
    }

    @Test
    void aMonitorThatIsNotPausedStillGetsItsOwnConflictWhenNothingIsSuspended() {
        Caller owner = signedIn();
        String project = projectOf(owner, organizationOf(owner));
        String id = monitorOf(owner, project, "Payments API");

        assertThat(post(owner, id, "resume"))
                .hasStatus(409)
                .bodyJson()
                .extractingPath("$.code")
                .isEqualTo("conflict");
    }

    @Test
    void isDocumentedInOpenApi() {
        MvcTestResult result = mvc.get().uri("/v3/api-docs").exchange();

        assertThat(result)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/monitors/{monitorId}/resume'].post.responses.409.description")
                .asString()
                .contains("business-rule-violation");
        assertThat(result)
                .bodyJson()
                .extractingPath("$.paths['/api/v1/projects/{projectId}/monitors'].post.responses.409.description")
                .asString()
                .contains("business-rule-violation");
    }

    private void assertBusinessRule(MvcTestResult result, String detail) {
        assertThat(result).hasStatus(409).bodyJson().extractingPath("$.code").isEqualTo("business-rule-violation");
        assertThat(result).bodyJson().extractingPath("$.detail").isEqualTo(detail);
    }

    /** What the operator does, with the {@code version} the runbook asks for. */
    private void disable(Caller caller) {
        int updated = jdbc.update(
                "UPDATE users SET status = 'DISABLED', version = version + 1 WHERE id = ? AND status = 'ACTIVE'",
                UUID.fromString(caller.id()));
        assertThat(updated).isOne();
    }

    private String statusOf(String monitorId) {
        return jdbc.queryForObject(
                "SELECT status FROM monitor_state WHERE monitor_id = ?", String.class, UUID.fromString(monitorId));
    }

    private long monitorsNamed(String projectId, String name) {
        Long count = jdbc.queryForObject(
                "SELECT count(*) FROM monitors WHERE project_id = ? AND name = ? AND deleted_at IS NULL",
                Long.class,
                UUID.fromString(projectId),
                name);
        return count == null ? 0 : count;
    }

    /** A signed-in user: the access token and the id. */
    private record Caller(String token, String id) {}

    private Caller signedIn() {
        String email = uniqueEmail();
        String registeredId =
                TestAccounts.registerVerified(mvc, jdbc, email, "Ana", PASSWORD).toString();
        MvcTestResult login = json(mvc.post(), "/api/v1/auth/login", """
                        {"email": "%s", "password": "%s"}""".formatted(email, PASSWORD))
                .exchange();
        assertThat(login).hasStatus(200);
        return new Caller(read(login, "$.accessToken"), registeredId);
    }

    private String organizationOf(Caller caller) {
        MvcTestResult result = as(caller, json(mvc.post(), "/api/v1/organizations", "{\"name\": \"CharityLink\"}"))
                .exchange();
        assertThat(result).hasStatus(201);
        return read(result, "$.id");
    }

    /** Straight into the table: the member endpoints are tested elsewhere. */
    private Caller memberOf(String organizationId, Role role) {
        Caller caller = signedIn();
        jdbc.update("""
                INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", UUID.fromString(organizationId), UUID.fromString(caller.id()), role.name());
        return caller;
    }

    private String projectOf(Caller caller, String organizationId) {
        MvcTestResult result = as(
                        caller,
                        json(
                                mvc.post(),
                                "/api/v1/organizations/" + organizationId + "/projects",
                                "{\"name\": \"Production\"}"))
                .exchange();
        assertThat(result).hasStatus(201);
        return read(result, "$.id");
    }

    private String monitorOf(Caller caller, String projectId, String name) {
        MvcTestResult result = create(caller, projectId, name);
        assertThat(result).hasStatus(201);
        return read(result, "$.id");
    }

    private MvcTestResult create(Caller caller, String projectId, String name) {
        return as(
                        caller,
                        json(
                                mvc.post(),
                                "/api/v1/projects/" + projectId + "/monitors",
                                "{\"name\": \"%s\", \"url\": \"%s\"}".formatted(name, HEALTH)))
                .exchange();
    }

    private MvcTestResult post(Caller caller, String id, String action) {
        return as(caller, mvc.post().uri("/api/v1/monitors/" + id + "/" + action))
                .exchange();
    }

    private static MockMvcRequestBuilder as(Caller caller, MockMvcRequestBuilder request) {
        return request.header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token());
    }

    private static MockMvcRequestBuilder json(MockMvcRequestBuilder request, String uri, String body) {
        return request.uri(uri).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private static String read(MvcTestResult result, String path) {
        try {
            return JsonPath.read(result.getResponse().getContentAsString(), path);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }
}
