package io.github.ricardoord.opswatch.notification.web;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestEmails;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.organization.Role;
import java.io.UnsupportedEncodingException;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import org.awaitility.Awaitility;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MockMvcTester.MockMvcRequestBuilder;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * What the integration tests of the recipient confirmations share: organizations and members straight into the tables (a
 * member's email is verified, as it counts only then), and the requests to the channel endpoints and to the public one
 * that confirms.
 */
final class RecipientKit {

    static final String SUBJECT = "Confirm that you want to receive OpsWatch notices";

    private final MockMvcTester mvc;
    private final JdbcTemplate jdbc;
    private final AccessTokenIssuer tokens;

    RecipientKit(MockMvcTester mvc, JdbcTemplate jdbc, AccessTokenIssuer tokens) {
        this.mvc = mvc;
        this.jdbc = jdbc;
        this.tokens = tokens;
    }

    /** A signed-in member of an organization, with a verified email. */
    record Caller(UUID id, String token, String email) {}

    record Organization(UUID id, Caller owner) {}

    Organization organization() {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO organizations (id, name, created_at, updated_at) VALUES (?, 'CharityLink', now(), now())",
                id);
        return new Organization(id, member(id, Role.OWNER));
    }

    /** The user that owns a new organization of their own. */
    Organization organizationOf(Caller owner) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO organizations (id, name, created_at, updated_at) VALUES (?, 'CharityLink', now(), now())",
                id);
        addMember(id, owner.id(), Role.OWNER);
        return new Organization(id, owner);
    }

    Caller member(UUID organization, Role role) {
        Caller caller = user(true);
        addMember(organization, caller.id(), role);
        return caller;
    }

    /** A user outside every organization. */
    Caller user(boolean verified) {
        UUID id = UUID.randomUUID();
        String email = uniqueEmail();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, email_verified_at, created_at, updated_at)
                VALUES (?, ?, 'Ana', '{bcrypt}not-a-real-hash', CASE WHEN ? THEN now() END, now(), now())""", id, email, verified);
        return new Caller(id, tokens.issue(id).value(), email);
    }

    void addMember(UUID organization, UUID user, Role role) {
        jdbc.update("""
                INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", organization, user, role.name());
    }

    static String address() {
        return "recipient-" + UUID.randomUUID() + "@example.com";
    }

    MvcTestResult createEmailChannel(Caller caller, UUID organization, String name, String... recipients) {
        return as(
                        caller,
                        json(
                                mvc.post(),
                                "/api/v1/organizations/" + organization + "/notification-channels",
                                """
                                {"name": "%s", "type": "EMAIL", "email": {"recipients": [%s]}}""".formatted(name, quoted(recipients))))
                .exchange();
    }

    /** Creates it and expects 201: the id of the channel. */
    String createdEmailChannel(Caller caller, UUID organization, String name, String... recipients) {
        MvcTestResult created = createEmailChannel(caller, organization, name, recipients);
        assertThat(created).hasStatus(201);
        return read(created, "$.id");
    }

    MvcTestResult createWebhookChannel(Caller caller, UUID organization, String url) {
        return as(
                        caller,
                        json(
                                mvc.post(),
                                "/api/v1/organizations/" + organization + "/notification-channels",
                                """
                                {"name": "Hook", "type": "WEBHOOK", "webhook": {"url": "%s"}}""".formatted(url)))
                .exchange();
    }

    MvcTestResult patchRecipients(Caller caller, String channel, String... recipients) {
        return as(caller, json(mvc.patch(), "/api/v1/notification-channels/" + channel, """
                                {"email": {"recipients": [%s]}}""".formatted(
                                quoted(recipients))))
                .exchange();
    }

    MvcTestResult get(Caller caller, String channel) {
        return as(caller, mvc.get().uri("/api/v1/notification-channels/" + channel))
                .exchange();
    }

    MvcTestResult resend(Caller caller, String channel) {
        return as(caller, mvc.post().uri("/api/v1/notification-channels/" + channel + "/recipients/resend"))
                .exchange();
    }

    /** Public: no token of a user. */
    MvcTestResult confirm(String token) {
        return mvc.post()
                .uri("/api/v1/notification-recipients/confirm")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\": \"%s\"}".formatted(token))
                .exchange();
    }

    /** Public: the opt-out with the token of the footer. */
    MvcTestResult unsubscribe(String token) {
        return postToken("unsubscribe", token);
    }

    /** Public: undoes the opt-out. */
    MvcTestResult resubscribe(String token) {
        return postToken("resubscribe", token);
    }

    /** Public: what the mail provider does with {@code List-Unsubscribe}, with the body RFC 8058 asks for. */
    MvcTestResult oneClick(String token) {
        return mvc.post()
                .uri("/api/v1/notification-recipients/one-click-unsubscribe?token=" + token)
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .formField("List-Unsubscribe", "One-Click")
                .exchange();
    }

    /** What the mail provider does with the URL of {@code List-Unsubscribe}, as it finds it in the header. */
    MvcTestResult oneClickAt(java.net.URI url) {
        return mvc.post()
                .uri(url.getRawPath() + "?" + url.getRawQuery())
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .formField("List-Unsubscribe", "One-Click")
                .exchange();
    }

    private MvcTestResult postToken(String action, String token) {
        return mvc.post()
                .uri("/api/v1/notification-recipients/" + action)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\": \"%s\"}".formatted(token))
                .exchange();
    }

    /** Whether the recipients of the channel opted out, in the order of the response. */
    List<Boolean> optedOut(MvcTestResult channel) {
        return JsonPath.read(content(channel), "$.email.recipients[*].optedOut");
    }

    /** Whether notices go to each recipient of the channel, in the order of the response. */
    List<Boolean> confirmed(MvcTestResult channel) {
        return JsonPath.read(content(channel), "$.email.recipients[*].confirmed");
    }

    /** The token of the n-th confirmation email (from 1) that arrived at the address, waiting for it. */
    String awaitToken(String address, int nth) {
        Awaitility.await()
                .atMost(Duration.ofSeconds(15))
                .until(() -> TestMailServer.messagesTo(address, SUBJECT).size() >= nth);
        return TestEmails.recipientToken(
                TestMailServer.messagesTo(address, SUBJECT).get(nth - 1));
    }

    /** The opt-out token ({@code ous_}) of the footer of the n-th confirmation email (from 1) that arrived at the address. */
    String awaitUnsubscribeToken(String address, int nth) {
        Awaitility.await()
                .atMost(Duration.ofSeconds(15))
                .until(() -> TestMailServer.messagesTo(address, SUBJECT).size() >= nth);
        return TestEmails.unsubscribeToken(
                TestMailServer.messagesTo(address, SUBJECT).get(nth - 1));
    }

    int emailsTo(String address) {
        return TestMailServer.messagesTo(address, SUBJECT).size();
    }

    static MockMvcRequestBuilder as(Caller caller, MockMvcRequestBuilder request) {
        return request.header(HttpHeaders.AUTHORIZATION, "Bearer " + caller.token());
    }

    static MockMvcRequestBuilder json(MockMvcRequestBuilder request, String uri, String body) {
        return request.uri(uri).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    static String read(MvcTestResult result, String path) {
        return JsonPath.read(content(result), path);
    }

    static String content(MvcTestResult result) {
        try {
            return result.getResponse().getContentAsString();
        } catch (UnsupportedEncodingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static String quoted(String... recipients) {
        return Arrays.stream(recipients)
                .map(recipient -> "\"" + recipient + "\"")
                .collect(Collectors.joining(", "));
    }
}
