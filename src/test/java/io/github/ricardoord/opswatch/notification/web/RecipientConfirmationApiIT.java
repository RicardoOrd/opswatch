package io.github.ricardoord.opswatch.notification.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestHostResolver;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.notification.web.RecipientKit.Caller;
import io.github.ricardoord.opswatch.notification.web.RecipientKit.Organization;
import io.github.ricardoord.opswatch.organization.Role;
import io.github.ricardoord.opswatch.organization.application.OrganizationService;
import io.github.ricardoord.opswatch.shared.crypto.DecryptionFailedException;
import io.github.ricardoord.opswatch.shared.crypto.Fingerprints;
import io.github.ricardoord.opswatch.shared.crypto.SecretCipher;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * Confirming the recipients of the email channels (T-35, OW-046), through the real security chain and with the emails
 * received by GreenMail: who is asked, what the responses say, how the token works and what is stored. The limits of the
 * requests are in {@link RecipientConfirmationRateLimitIT}, which has a context of its own.
 */
@IntegrationTest
class RecipientConfirmationApiIT {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    @Autowired
    private SecretCipher cipher;

    @Autowired
    private Fingerprints fingerprints;

    @Autowired
    private OrganizationService organizations;

    private RecipientKit kit;

    @BeforeEach
    void setUp() {
        kit = new RecipientKit(mvc, jdbc, tokens);
    }

    /** The external address is asked, and only that one: the member's address needs nothing. */
    @Test
    void asksOnlyTheExternalAddressAndShowsWhichOnesReceiveNotices() {
        Organization org = kit.organization();
        String external = RecipientKit.address();

        MvcTestResult created = kit.createEmailChannel(
                org.owner(), org.id(), "Guardia", external, org.owner().email());

        assertThat(created).hasStatus(201);
        assertThat(created)
                .bodyJson()
                .extractingPath("$.email.recipients[*].confirmed")
                .isEqualTo(List.of(false, true));
        String token = kit.awaitToken(external, 1);
        assertThat(token).startsWith("oct_");
        // The member has a row and a reference, and no request
        assertThat(jdbc.queryForObject("""
                        SELECT count(*) FROM recipient_confirmations
                        WHERE organization_id = ? AND requested_at IS NULL""", Integer.class, org.id())).isOne();
        assertThat(kit.emailsTo(org.owner().email())).isZero();
        // Being a member is never stored as a confirmation: it is worked out every time
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM recipient_confirmations WHERE organization_id = ? AND status = 'PENDING'",
                        Integer.class,
                        org.id()))
                .isEqualTo(2);
        assertThat(jdbc.queryForObject("""
                        SELECT count(*) FROM channel_recipients cr
                        JOIN recipient_confirmations rc ON rc.id = cr.confirmation_id
                        WHERE rc.organization_id = ?""", Integer.class, org.id())).isEqualTo(2);
    }

    @Test
    void confirmingWithTheTokenOfTheEmailMakesTheAddressDeliverable() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        String token = kit.awaitToken(external, 1);

        MvcTestResult confirmed = kit.confirm(token);

        assertThat(confirmed).hasStatus(204);
        assertThat(kit.confirmed(kit.get(org.owner(), channel))).containsExactly(true);
        // Used once: its hash is gone
        assertThat(jdbc.queryForObject("""
                        SELECT count(*) FROM recipient_confirmations
                        WHERE organization_id = ? AND status = 'CONFIRMED' AND token_hash IS NULL
                          AND confirmed_at IS NOT NULL""", Integer.class, org.id())).isOne();
    }

    @Test
    void aTokenThatWasUsedExpiredOrIsUnknownGetsTheSameInvalidTokenAnswer() {
        Organization org = kit.organization();
        String used = RecipientKit.address();
        String expired = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", used, expired);
        String usedToken = kit.awaitToken(used, 1);
        String expiredToken = kit.awaitToken(expired, 1);
        assertThat(kit.confirm(usedToken)).hasStatus(204);
        jdbc.update(
                "UPDATE recipient_confirmations SET expires_at = now() - interval '1 hour' WHERE token_hash = ?",
                OpaqueTokens.sha256(expiredToken));

        MvcTestResult second = kit.confirm(usedToken);
        MvcTestResult late = kit.confirm(expiredToken);
        MvcTestResult unknown = kit.confirm(OpaqueTokens.newValue("oct_"));
        MvcTestResult malformed = kit.confirm("not-a-token");
        MvcTestResult otherPurpose = kit.confirm(OpaqueTokens.newValue("oit_"));

        for (MvcTestResult failed : List.of(second, late, unknown, malformed, otherPurpose)) {
            assertThat(failed).hasStatus(400);
            assertThat(failed).bodyJson().extractingPath("$.code").isEqualTo("invalid-token");
            assertThat(failed).bodyJson().extractingPath("$.detail").isEqualTo("The token is invalid or has expired.");
        }
    }

    @Test
    void aMissingTokenIsAValidationError() {
        MvcTestResult result = mvc.post()
                .uri("/api/v1/notification-recipients/confirm")
                .contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                .content("{}")
                .exchange();

        assertThat(result).hasStatus(400);
        assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
    }

    /** A resend kills the token of the earlier email before the new one exists: only the last works. */
    @Test
    void aResendReplacesTheTokenAndTheEarlierOneStopsWorking() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        String first = kit.awaitToken(external, 1);
        // The address was asked for more than 24 hours ago, from the clock of the database that stores it
        jdbc.update(
                "UPDATE recipient_confirmations SET requested_at = now() - interval '25 hours' WHERE organization_id = ?",
                org.id());

        assertThat(kit.resend(org.owner(), channel)).hasStatus(202);

        String second = kit.awaitToken(external, 2);
        assertThat(second).isNotEqualTo(first);
        assertThat(kit.confirm(first)).hasStatus(400);
        assertThat(kit.confirm(second)).hasStatus(204);
    }

    @Test
    void aResendAsksNothingOfAnAddressAskedForInTheLastDay() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        kit.awaitToken(external, 1);

        assertThat(kit.resend(org.owner(), channel)).hasStatus(202);

        assertThat(jdbc.queryForObject("""
                        SELECT count(*) FROM recipient_confirmations
                        WHERE organization_id = ? AND requested_at > now() - interval '1 hour'""", Integer.class, org.id())).isOne();
        assertThat(kit.emailsTo(external)).isOne();
    }

    /** A channel from before the confirmations has no rows: the resend creates them and asks. */
    @Test
    void aResendGivesAChannelWithoutRowsItsConfirmations() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        kit.awaitToken(external, 1);
        jdbc.update("DELETE FROM channel_recipients WHERE channel_id = ?", UUID.fromString(channel));
        jdbc.update("DELETE FROM recipient_confirmations WHERE organization_id = ?", org.id());
        assertThat(kit.confirmed(kit.get(org.owner(), channel))).containsExactly(false);

        assertThat(kit.resend(org.owner(), channel)).hasStatus(202);

        String token = kit.awaitToken(external, 2);
        assertThat(kit.confirm(token)).hasStatus(204);
        assertThat(kit.confirmed(kit.get(org.owner(), channel))).containsExactly(true);
    }

    @Test
    void aWebhookChannelHasNoRecipientsToResend() {
        Organization org = kit.organization();
        MvcTestResult created =
                kit.createWebhookChannel(org.owner(), org.id(), "https://" + TestHostResolver.PUBLIC_HOST + "/hooks");
        assertThat(created).hasStatus(201);

        MvcTestResult resent = kit.resend(org.owner(), RecipientKit.read(created, "$.id"));

        assertThat(resent).hasStatus(409);
        assertThat(resent).bodyJson().extractingPath("$.code").isEqualTo("conflict");
        assertThat(created).bodyJson().extractingPath("$.email").isNull();
    }

    @Test
    void twoChannelsOfTheOrganizationShareTheConfirmationOfAnAddress() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String first = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        String second = kit.createdEmailChannel(org.owner(), org.id(), "Backup", external);
        String token = kit.awaitToken(external, 1);

        assertThat(kit.confirm(token)).hasStatus(204);

        assertThat(kit.confirmed(kit.get(org.owner(), first))).containsExactly(true);
        assertThat(kit.confirmed(kit.get(org.owner(), second))).containsExactly(true);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM recipient_confirmations WHERE organization_id = ?",
                        Integer.class,
                        org.id()))
                .isOne();
        assertThat(kit.emailsTo(external)).isOne();
    }

    @Test
    void theSameAddressInAnotherOrganizationNeedsItsOwnConfirmation() {
        Organization org = kit.organization();
        Organization other = kit.organization();
        String external = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        String token = kit.awaitToken(external, 1);
        assertThat(kit.confirm(token)).hasStatus(204);

        String channel = kit.createdEmailChannel(other.owner(), other.id(), "Guardia", external);

        assertThat(kit.confirmed(kit.get(other.owner(), channel))).containsExactly(false);
        String otherToken = kit.awaitToken(external, 2);
        assertThat(otherToken).isNotEqualTo(token);
        assertThat(kit.confirm(otherToken)).hasStatus(204);
        assertThat(kit.confirmed(kit.get(other.owner(), channel))).containsExactly(true);
    }

    @Test
    void changingTheRecipientsAsksOnlyTheNewAddresses() {
        Organization org = kit.organization();
        String kept = RecipientKit.address();
        String added = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", kept);
        kit.awaitToken(kept, 1);

        MvcTestResult changed = kit.patchRecipients(org.owner(), channel, kept, added);

        assertThat(changed).hasStatus(200);
        assertThat(changed)
                .bodyJson()
                .extractingPath("$.email.recipients[*].confirmed")
                .isEqualTo(List.of(false, false));
        kit.awaitToken(added, 1);
        assertThat(kit.emailsTo(kept)).isOne();
    }

    /** The members are worked out when asked: whoever leaves the organization stops being deliverable. */
    @Test
    void aMemberWhoLeavesStopsBeingDeliverableAndOneWithAnUnverifiedEmailNeverWas() {
        Organization org = kit.organization();
        Caller viewer = kit.member(org.id(), Role.VIEWER);
        Caller unverified = kit.user(false);
        kit.addMember(org.id(), unverified.id(), Role.MEMBER);
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", viewer.email(), unverified.email());
        assertThat(kit.confirmed(kit.get(org.owner(), channel))).containsExactly(true, false);
        // The unverified member's address is asked for, like any external one
        kit.awaitToken(unverified.email(), 1);

        jdbc.update("DELETE FROM memberships WHERE user_id = ?", viewer.id());

        assertThat(kit.confirmed(kit.get(org.owner(), channel))).containsExactly(false, false);
        // Nothing was stored as confirmed for the member
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM recipient_confirmations WHERE organization_id = ? AND status = 'CONFIRMED'",
                        Integer.class,
                        org.id()))
                .isZero();
    }

    @Test
    void theListSaysWhichRecipientsOfEachChannelReceiveNotices() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String other = RecipientKit.address();
        kit.createdEmailChannel(
                org.owner(), org.id(), "A", external, org.owner().email());
        kit.createdEmailChannel(org.owner(), org.id(), "B", other, external);
        assertThat(kit.confirm(kit.awaitToken(external, 1))).hasStatus(204);

        MvcTestResult list = RecipientKit.as(
                        org.owner(),
                        mvc.get().uri("/api/v1/organizations/" + org.id() + "/notification-channels?sort=name"))
                .exchange();

        assertThat(list).hasStatus(200);
        assertThat(list)
                .bodyJson()
                .extractingPath("$.items[*].email.recipients[*].confirmed")
                .isEqualTo(List.of(true, true, false, true));
        // Nobody opted out: every recipient says so
        assertThat(list)
                .bodyJson()
                .extractingPath("$.items[*].email.recipients[*].optedOut")
                .isEqualTo(List.of(false, false, false, false));
    }

    /** What reaches the database and the event registry: no token, no address. */
    @Test
    void neitherTheTokenNorTheAddressIsStoredInClear() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        String token = kit.awaitToken(external, 1);

        String rows = String.join(
                "\n",
                jdbc.queryForList(
                        "SELECT rc::text FROM recipient_confirmations rc WHERE organization_id = ?",
                        String.class,
                        org.id()));
        String events = String.join("\n", jdbc.queryForList("""
                        SELECT serialized_event FROM event_publication
                        UNION ALL SELECT serialized_event FROM event_publication_archive""", String.class));

        assertThat(rows).isNotEmpty().doesNotContain(token).doesNotContain(external);
        assertThat(events).doesNotContain(token).doesNotContain(external);
        assertThat(rows).contains(java.util.HexFormat.of().formatHex(OpaqueTokens.sha256(token)));
    }

    /** The associated data ties the sealed address to its row: moved to another one, it does not decrypt. */
    @Test
    void anAddressMovedToAnotherRowDoesNotDecrypt() {
        Organization org = kit.organization();
        String first = RecipientKit.address();
        String second = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", first, second);
        UUID firstId = rowOf(org.id(), first);
        UUID secondId = rowOf(org.id(), second);
        byte[] sealed = ciphertextOf(firstId);

        assertThat(new String(
                        cipher.decrypt(sealed, "recipient_confirmations.address:" + firstId), StandardCharsets.UTF_8))
                .isEqualTo(first);
        assertThatThrownBy(() -> cipher.decrypt(sealed, "recipient_confirmations.address:" + secondId))
                .isInstanceOf(DecryptionFailedException.class);
        assertThat(new String(sealed, StandardCharsets.ISO_8859_1)).doesNotContain(first);
    }

    /** Found by an HMAC with its own key: the unkeyed hash of the email, which a dictionary of emails would match, is not it. */
    @Test
    void theFingerprintIsTheKeyedOneAndNotTheHashOfTheEmail() throws Exception {
        Organization org = kit.organization();
        String address = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", address);

        byte[] stored = jdbc.queryForObject(
                "SELECT address_fingerprint FROM recipient_confirmations WHERE organization_id = ?",
                byte[].class,
                org.id());

        assertThat(stored).isEqualTo(fingerprints.of("notification.recipient", address));
        assertThat(stored)
                .isNotEqualTo(MessageDigest.getInstance("SHA-256").digest(address.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void deletingTheOrganizationDeletesItsConfirmations() {
        Organization org = kit.organization();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", RecipientKit.address());

        organizations.delete(org.owner().id(), org.id());

        Awaitility.await()
                .atMost(Duration.ofSeconds(10))
                .untilAsserted(() -> assertThat(jdbc.queryForObject(
                                "SELECT count(*) FROM recipient_confirmations WHERE organization_id = ?",
                                Integer.class,
                                org.id()))
                        .isZero());
    }

    @Test
    void whoMayNotChangeTheChannelCannotResendItAndAnOutsiderSeesItAsMissing() {
        Organization org = kit.organization();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", RecipientKit.address());
        Caller viewer = kit.member(org.id(), Role.VIEWER);
        Caller outsider = kit.user(true);

        assertThat(kit.resend(viewer, channel)).hasStatus(403);
        assertThat(kit.resend(outsider, channel)).hasStatus(404);
        assertThat(kit.resend(outsider, UUID.randomUUID().toString())).hasStatus(404);
    }

    private UUID rowOf(UUID organization, String address) {
        // The only way to find a row is by its fingerprint, which the test cannot compute: go through the references
        // and open each one
        for (UUID id : jdbc.queryForList(
                "SELECT id FROM recipient_confirmations WHERE organization_id = ?", UUID.class, organization)) {
            String opened = new String(
                    cipher.decrypt(ciphertextOf(id), "recipient_confirmations.address:" + id), StandardCharsets.UTF_8);
            if (opened.equals(address)) {
                return id;
            }
        }
        throw new AssertionError("No confirmation for " + address);
    }

    private byte[] ciphertextOf(UUID id) {
        return jdbc.queryForObject(
                "SELECT address_ciphertext FROM recipient_confirmations WHERE id = ?", byte[].class, id);
    }
}
