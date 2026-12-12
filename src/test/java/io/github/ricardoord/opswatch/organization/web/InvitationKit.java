package io.github.ricardoord.opswatch.organization.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestAccounts;
import io.github.ricardoord.opswatch.identity.TestEmails;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.time.Duration;
import java.util.UUID;
import org.awaitility.Awaitility;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * What the invitation integration tests share: signed-in users, organizations with members of each role (by SQL, so
 * that they do not depend on how members are added) and the requests to the invitation endpoints.
 */
final class InvitationKit {

    static final String PASSWORD = "correct horse battery";
    static final String SUBJECT = "You have been invited to an OpsWatch organization";

    private final MockMvcTester mvc;
    private final JdbcTemplate jdbc;

    InvitationKit(MockMvcTester mvc, JdbcTemplate jdbc) {
        this.mvc = mvc;
        this.jdbc = jdbc;
    }

    /** A signed-in user: the access token, the id and the email. */
    record Caller(String token, UUID id, String email) {}

    Caller signedIn(String displayName) {
        String email = uniqueEmail();
        UUID id = TestAccounts.registerVerified(mvc, jdbc, email, displayName, PASSWORD);
        return new Caller(login(email), id, email);
    }

    /** Registers and verifies the account of an email, the way the person invited does before accepting. */
    Caller registeredVerified(String email) {
        UUID id = TestAccounts.registerVerified(mvc, jdbc, email, "Luis", PASSWORD);
        return new Caller(login(email), id, email);
    }

    private String login(String email) {
        MvcTestResult login = mvc.post()
                .uri("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}
                        """.formatted(email, PASSWORD))
                .exchange();
        assertThat(login).hasStatus(200);
        return read(login, "$.accessToken");
    }

    UUID organizationOf(Caller owner) {
        MvcTestResult result = mvc.post()
                .uri("/api/v1/organizations")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + owner.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\": \"CharityLink\"}")
                .exchange();
        assertThat(result).hasStatus(201);
        return UUID.fromString(read(result, "$.id"));
    }

    Caller memberOf(UUID organization, Role role) {
        Caller caller = signedIn("Member");
        insertMember(organization, caller.id(), role);
        return caller;
    }

    /** An organization with the user as its OWNER, by SQL: the API limits how many organizations a user owns. */
    UUID insertOrganization(UUID owner) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO organizations (id, name, created_at, updated_at) VALUES (?, 'CharityLink', now(), now())",
                id);
        insertMember(id, owner, Role.OWNER);
        return id;
    }

    /** A pending invitation whose email went out as far as the database is concerned: it has this token. */
    String insertInvitationWithToken(UUID organization, UUID invitedBy, String email, Role role) {
        UUID id = insertInvitation(organization, invitedBy, email, role, Duration.ofDays(1));
        String token = OpaqueTokens.newValue("oit_");
        jdbc.update("UPDATE invitations SET token_hash = ? WHERE id = ?", OpaqueTokens.sha256(token), id);
        return token;
    }

    UUID insertFiller() {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, created_at, updated_at)
                VALUES (?, ?, 'Filler', '{bcrypt}not-a-real-hash', now(), now())""", id, uniqueEmail());
        return id;
    }

    void insertMember(UUID organization, UUID userId, Role role) {
        jdbc.update("""
                INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", organization, userId, role.name());
    }

    /** A pending invitation made by SQL, without a token and without sending anything. */
    UUID insertInvitation(UUID organization, UUID invitedBy, String email, Role role, Duration validFor) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO invitations (id, organization_id, email, role, invited_by, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?, now(), now() + (? * interval '1 second'))""", id, organization, email, role.name(), invitedBy, validFor.toSeconds());
        return id;
    }

    MvcTestResult invite(Caller caller, UUID organization, String email, String role) {
        return mvc.post()
                .uri("/api/v1/organizations/" + organization + "/invitations")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\": \"%s\", \"role\": \"%s\"}".formatted(email, role))
                .exchange();
    }

    MvcTestResult list(Caller caller, UUID organization, String query) {
        return mvc.get()
                .uri("/api/v1/organizations/" + organization + "/invitations" + query)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token())
                .exchange();
    }

    MvcTestResult get(Caller caller, Object invitation) {
        return mvc.get()
                .uri("/api/v1/invitations/" + invitation)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token())
                .exchange();
    }

    MvcTestResult resend(Caller caller, Object invitation) {
        return mvc.post()
                .uri("/api/v1/invitations/" + invitation + "/resend")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token())
                .exchange();
    }

    MvcTestResult revoke(Caller caller, Object invitation) {
        return mvc.delete()
                .uri("/api/v1/invitations/" + invitation)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token())
                .exchange();
    }

    MvcTestResult accept(Caller caller, String token) {
        return mvc.post()
                .uri("/api/v1/invitations/accept")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\": \"%s\"}".formatted(token))
                .exchange();
    }

    MvcTestResult getOrganization(Caller caller, UUID organization) {
        return mvc.get()
                .uri("/api/v1/organizations/" + organization)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token())
                .exchange();
    }

    /** The token of the n-th invitation email (from 1) that arrived at the address, waiting for it. */
    String awaitToken(String email, int nth) {
        Awaitility.await()
                .atMost(Duration.ofSeconds(15))
                .until(() -> TestMailServer.messagesTo(email, SUBJECT).size() >= nth);
        return TestEmails.invitationToken(
                TestMailServer.messagesTo(email, SUBJECT).get(nth - 1));
    }

    UUID invitationId(MvcTestResult created) {
        return UUID.fromString(read(created, "$.id"));
    }

    static String body(MvcTestResult result) {
        try {
            return result.getResponse().getContentAsString();
        } catch (java.io.UnsupportedEncodingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    static String read(MvcTestResult result, String path) {
        try {
            return JsonPath.read(result.getResponse().getContentAsString(), path);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }
}
