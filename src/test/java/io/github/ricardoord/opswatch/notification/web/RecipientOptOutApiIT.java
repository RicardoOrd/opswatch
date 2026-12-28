package io.github.ricardoord.opswatch.notification.web;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestEmails;
import io.github.ricardoord.opswatch.identity.security.AccessTokenIssuer;
import io.github.ricardoord.opswatch.notification.application.DeliverableRecipient;
import io.github.ricardoord.opswatch.notification.application.RecipientConfirmations;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeTokens;
import io.github.ricardoord.opswatch.notification.web.RecipientKit.Organization;
import io.github.ricardoord.opswatch.shared.crypto.Fingerprints;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.sql.Timestamp;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * The opt-out of the recipients of the email channels (OW-049, T-35), through the real security chain and with the
 * emails received by GreenMail: the footer of the confirmation email, what each of the three public endpoints answers,
 * what survives removing and adding back an address, and what no longer reaches an address that opted out. The limits by
 * client address are in {@link RecipientOptOutRateLimitIT}.
 */
@IntegrationTest
class RecipientOptOutApiIT {

    private static final String FINGERPRINT_PURPOSE = "notification.recipient";
    private static final String ONE_CLICK_URI = "/api/v1/notification-recipients/one-click-unsubscribe";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private AccessTokenIssuer tokens;

    @Autowired
    private Fingerprints fingerprints;

    @Autowired
    private UnsubscribeTokens unsubscribeTokens;

    @Autowired
    private RecipientConfirmations recipients;

    private RecipientKit kit;
    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();
    private final Logger serviceLog = (Logger) LoggerFactory.getLogger(RecipientConfirmations.class);

    @BeforeEach
    void setUp() {
        kit = new RecipientKit(mvc, jdbc, tokens);
        logs.start();
        serviceLog.addAppender(logs);
    }

    @AfterEach
    void tearDown() {
        serviceLog.detachAppender(logs);
    }

    @Test
    void theConfirmationEmailCarriesTheOptOutFooterWithTheTokenOfItsConfirmation() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        kit.awaitToken(external, 1);

        var message = TestMailServer.messagesTo(external, RecipientKit.SUBJECT).get(0);
        String token = TestEmails.unsubscribeToken(message);

        assertThat(token).startsWith("ous_").hasSize(68);
        assertThat(unsubscribeTokens.linkToken(idOf(org.id(), external))).isEqualTo(token);
        assertThat(TestEmails.text(message))
                .contains("To stop every email that OpsWatch sends to this address for the organization")
                .contains("notices, tests and requests to confirm")
                .contains("POST /api/v1/notification-recipients/unsubscribe")
                .contains("POST /api/v1/notification-recipients/resubscribe");
        assertThat(TestEmails.html(message)).contains(token);
    }

    /** What a mail provider does: it reads the header, and posts to the URL it finds, with the body of RFC 8058. */
    @Test
    void theConfirmationEmailCarriesTheListUnsubscribeHeadersAndTheUrlOptsOutForReal() throws Exception {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        kit.awaitToken(external, 1);
        var message = TestMailServer.messagesTo(external, RecipientKit.SUBJECT).get(0);
        UUID id = idOf(org.id(), external);

        String header = message.getHeader("List-Unsubscribe")[0];

        // application-test.yml sets opswatch.api.base-url to http://localhost
        assertThat(header)
                .isEqualTo("<http://localhost" + ONE_CLICK_URI + "?token=" + unsubscribeTokens.oneClickToken(id) + ">");
        assertThat(message.getHeader("List-Unsubscribe-Post")).containsExactly("List-Unsubscribe=One-Click");
        // The one-click token travels in the URL only: the body has the one of the footer. Only at the start of a
        // token: the
        // random part of another one can carry the same four characters
        assertThat(TestEmails.text(message)).doesNotContainPattern("(?<![A-Za-z0-9_-])ouc_");
        assertThat(TestEmails.html(message)).doesNotContainPattern("(?<![A-Za-z0-9_-])ouc_");
        java.net.URI url = java.net.URI.create(header.substring(1, header.length() - 1));

        assertThat(kit.oneClickAt(url)).hasStatus(204);

        assertThat(kit.optedOut(kit.get(org.owner(), channel))).containsExactly(true);
        assertThat(rowOf(org.id(), external)).containsEntry("status", "OPTED_OUT");
    }

    @Test
    void optingOutWithTheTokenOfTheFooterStopsTheAddressAndIsIdempotent() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String other = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external, other);
        assertThat(kit.confirm(kit.awaitToken(external, 1))).hasStatus(204);
        assertThat(kit.confirm(kit.awaitToken(other, 1))).hasStatus(204);
        String token = kit.awaitUnsubscribeToken(external, 1);

        assertThat(kit.unsubscribe(token)).hasStatus(204);

        MvcTestResult read = kit.get(org.owner(), channel);
        assertThat(kit.confirmed(read)).containsExactly(false, true);
        assertThat(kit.optedOut(read)).containsExactly(true, false);
        Map<String, Object> row = rowOf(org.id(), external);
        assertThat(row)
                .containsEntry("status", "OPTED_OUT")
                .containsEntry("token_hash", null)
                .containsEntry("expires_at", null);
        assertThat(row.get("opted_out_at")).isNotNull();
        Object optedOutAt = row.get("opted_out_at");

        // Again: the same answer, and nothing changes
        assertThat(kit.unsubscribe(token)).hasStatus(204);
        assertThat(rowOf(org.id(), external)).containsEntry("opted_out_at", optedOutAt);
        // The other address of the channel is not affected
        assertThat(rowOf(org.id(), other)).containsEntry("status", "CONFIRMED");
        assertThat(recipients.deliverable(org.id(), List.of(external, other)))
                .extracting(DeliverableRecipient::address)
                .containsExactly(other);
    }

    @Test
    void undoingItConfirmsTheAddressAgainAndOnlyAnOptedOutAddressChanges() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String neverOptedOut = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external, neverOptedOut);
        assertThat(kit.confirm(kit.awaitToken(external, 1))).hasStatus(204);
        String token = kit.awaitUnsubscribeToken(external, 1);
        String pendingToken = kit.awaitUnsubscribeToken(neverOptedOut, 1);
        assertThat(kit.unsubscribe(token)).hasStatus(204);

        assertThat(kit.resubscribe(token)).hasStatus(204);

        MvcTestResult read = kit.get(org.owner(), channel);
        assertThat(kit.confirmed(read)).containsExactly(true, false);
        assertThat(kit.optedOut(read)).containsExactly(false, false);
        assertThat(rowOf(org.id(), external)).containsEntry("status", "CONFIRMED");
        Object confirmedAt = rowOf(org.id(), external).get("confirmed_at");
        assertThat(confirmedAt).isNotNull();
        // Repeating it changes nothing
        assertThat(kit.resubscribe(token)).hasStatus(204);
        assertThat(rowOf(org.id(), external)).containsEntry("confirmed_at", confirmedAt);
        // The token of the footer does not confirm an address that never opted out: it stays pending
        assertThat(kit.resubscribe(pendingToken)).hasStatus(204);
        assertThat(rowOf(org.id(), neverOptedOut)).containsEntry("status", "PENDING");
        assertThat(kit.confirmed(kit.get(org.owner(), channel))).containsExactly(true, false);
    }

    @Test
    void everyTokenThatCannotBeUsedGetsTheSameInvalidTokenAnswer() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        String confirmToken = kit.awaitToken(external, 1);
        UUID id = idOf(org.id(), external);
        String forged = "ous_" + unsubscribeTokens.oneClickToken(id).substring(4);
        String unknown = unsubscribeTokens.linkToken(UUID.randomUUID());

        List<MvcTestResult> failed = List.of(
                kit.unsubscribe(unsubscribeTokens.oneClickToken(id)),
                kit.unsubscribe(confirmToken),
                kit.unsubscribe(forged),
                kit.unsubscribe(unknown),
                kit.unsubscribe("not-a-token"),
                kit.unsubscribe(OpaqueTokens.newValue("ous_")),
                kit.resubscribe(unsubscribeTokens.oneClickToken(id)),
                kit.resubscribe(confirmToken),
                kit.resubscribe(unknown),
                kit.oneClick(unsubscribeTokens.linkToken(id)),
                kit.oneClick(confirmToken),
                kit.oneClick(unsubscribeTokens.oneClickToken(UUID.randomUUID())),
                kit.oneClick("not-a-token"));

        for (MvcTestResult result : failed) {
            assertThat(result).hasStatus(400);
            assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("invalid-token");
            assertThat(result).bodyJson().extractingPath("$.detail").isEqualTo("The token is invalid or has expired.");
        }
        // None of them changed anything
        assertThat(rowOf(org.id(), external)).containsEntry("status", "PENDING");
        assertThat(reasonsOf("notification.recipient.unsubscribe_failed"))
                .containsExactly(
                        "malformed",
                        "malformed",
                        "forged",
                        "unknown",
                        "malformed",
                        "malformed",
                        "malformed",
                        "malformed",
                        "unknown",
                        "malformed",
                        "malformed",
                        "unknown",
                        "malformed");
    }

    @Test
    void theOneClickTokenOnlyOptsOutAndTheTokenOfTheFooterUndoesIt() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        kit.awaitToken(external, 1);
        UUID id = idOf(org.id(), external);

        assertThat(kit.oneClick(unsubscribeTokens.oneClickToken(id))).hasStatus(204);

        assertThat(kit.optedOut(kit.get(org.owner(), channel))).containsExactly(true);
        // What a log of the mail provider shows cannot subscribe the address again
        assertThat(kit.resubscribe(unsubscribeTokens.oneClickToken(id))).hasStatus(400);
        assertThat(rowOf(org.id(), external)).containsEntry("status", "OPTED_OUT");
        assertThat(kit.resubscribe(unsubscribeTokens.linkToken(id))).hasStatus(204);
        assertThat(rowOf(org.id(), external)).containsEntry("status", "CONFIRMED");
    }

    @Test
    void theOneClickRequestNeedsItsFormBodyItsTokenAndAPost() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        kit.awaitToken(external, 1);
        String token = unsubscribeTokens.oneClickToken(idOf(org.id(), external));

        // A GET (an antivirus or a preview that opens the URL) opts nobody out
        MvcTestResult get = mvc.get().uri(ONE_CLICK_URI + "?token=" + token).exchange();
        assertThat(get).hasStatus(405);
        assertThat(get).bodyJson().extractingPath("$.code").isEqualTo("method-not-allowed");
        // Not the form-urlencoded type
        MvcTestResult json = mvc.post()
                .uri(ONE_CLICK_URI + "?token=" + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"List-Unsubscribe\": \"One-Click\"}")
                .exchange();
        assertThat(json).hasStatus(415);
        assertThat(json).bodyJson().extractingPath("$.code").isEqualTo("unsupported-media-type");
        // Without the parameter of RFC 8058 or with another value
        MvcTestResult noParameter = mvc.post()
                .uri(ONE_CLICK_URI + "?token=" + token)
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .exchange();
        MvcTestResult anotherValue = mvc.post()
                .uri(ONE_CLICK_URI + "?token=" + token)
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .formField("List-Unsubscribe", "Yes")
                .exchange();
        // Without a token, or with a blank one
        MvcTestResult noToken = mvc.post()
                .uri(ONE_CLICK_URI)
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .formField("List-Unsubscribe", "One-Click")
                .exchange();
        MvcTestResult blankToken = mvc.post()
                .uri(ONE_CLICK_URI + "?token=")
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .formField("List-Unsubscribe", "One-Click")
                .exchange();
        for (MvcTestResult result : List.of(noParameter, anotherValue, noToken, blankToken)) {
            assertThat(result).hasStatus(400);
            assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("validation-error");
        }
        assertThat(rowOf(org.id(), external)).containsEntry("status", "PENDING");

        assertThat(kit.oneClick(token)).hasStatus(204);
        assertThat(rowOf(org.id(), external)).containsEntry("status", "OPTED_OUT");
    }

    @Test
    void anOptOutThatCameWhileAConfirmationWasPendingKillsThatConfirmation() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        String confirmToken = kit.awaitToken(external, 1);

        assertThat(kit.unsubscribe(kit.awaitUnsubscribeToken(external, 1))).hasStatus(204);

        // The token of the email that asked is gone with the opt-out
        MvcTestResult confirmed = kit.confirm(confirmToken);
        assertThat(confirmed).hasStatus(400);
        assertThat(confirmed).bodyJson().extractingPath("$.code").isEqualTo("invalid-token");
        assertThat(kit.optedOut(kit.get(org.owner(), channel))).containsExactly(true);
        assertThat(kit.confirmed(kit.get(org.owner(), channel))).containsExactly(false);
    }

    /** The suppression list: the organization cannot ask an address that opted out, however it adds it back. */
    @Test
    void anOptOutSurvivesRemovingAndAddingTheAddressBackAndNothingAsksItAgain() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String other = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        kit.awaitToken(external, 1);
        assertThat(kit.unsubscribe(kit.awaitUnsubscribeToken(external, 1))).hasStatus(204);
        // Old enough that a pending address would be asked for again
        jdbc.update(
                "UPDATE recipient_confirmations SET requested_at = now() - interval '3 days' WHERE organization_id = ?",
                org.id());
        Object requestedAt = rowOf(org.id(), external).get("requested_at");

        assertThat(kit.patchRecipients(org.owner(), channel, other)).hasStatus(200);
        kit.awaitToken(other, 1);
        MvcTestResult back = kit.patchRecipients(org.owner(), channel, external, other);
        assertThat(back).hasStatus(200);
        assertThat(kit.resend(org.owner(), channel)).hasStatus(202);

        assertThat(kit.optedOut(back)).containsExactly(true, false);
        assertThat(kit.confirmed(back)).containsExactly(false, false);
        assertThat(rowOf(org.id(), external))
                .containsEntry("status", "OPTED_OUT")
                .containsEntry("requested_at", requestedAt);
        // Still the one email of the first request. The other address, asked for in the same change, was asked once
        assertThat(kit.emailsTo(external)).isOne();
        assertThat(kit.emailsTo(other)).isOne();
    }

    @Test
    void theSameAddressInAnotherOrganizationIsNotAffected() {
        Organization first = kit.organization();
        Organization second = kit.organization();
        String address = RecipientKit.address();
        String firstChannel = kit.createdEmailChannel(first.owner(), first.id(), "Guardia", address);
        String firstConfirm = kit.awaitToken(address, 1);
        // The second email is the second organization's: it is only asked after the first one arrived
        String secondChannel = kit.createdEmailChannel(second.owner(), second.id(), "Guardia", address);
        String secondConfirm = kit.awaitToken(address, 2);
        assertThat(kit.confirm(secondConfirm)).hasStatus(204);
        String firstFooter = kit.awaitUnsubscribeToken(address, 1);
        String secondFooter = kit.awaitUnsubscribeToken(address, 2);
        assertThat(firstFooter).isEqualTo(unsubscribeTokens.linkToken(idOf(first.id(), address)));
        assertThat(secondFooter).isEqualTo(unsubscribeTokens.linkToken(idOf(second.id(), address)));

        assertThat(kit.unsubscribe(firstFooter)).hasStatus(204);

        assertThat(kit.optedOut(kit.get(first.owner(), firstChannel))).containsExactly(true);
        assertThat(kit.optedOut(kit.get(second.owner(), secondChannel))).containsExactly(false);
        assertThat(kit.confirmed(kit.get(second.owner(), secondChannel))).containsExactly(true);
        // The token of the first organization has nothing to do with the second one's row
        assertThat(firstFooter).isNotEqualTo(secondFooter);
        assertThat(firstConfirm).isNotEqualTo(secondConfirm);
        assertThat(rowOf(second.id(), address)).containsEntry("status", "CONFIRMED");
    }

    /** A verified member is deliverable by being one; the opt-out wins, and an address without a row is not deliverable. */
    @Test
    void aVerifiedMemberWhoOptedOutIsNoLongerDeliverable() {
        Organization org = kit.organization();
        String member = org.owner().email();
        String external = RecipientKit.address();
        String channel = kit.createdEmailChannel(org.owner(), org.id(), "Guardia", member, external);
        assertThat(kit.confirmed(kit.get(org.owner(), channel))).containsExactly(true, false);
        assertThat(recipients.deliverable(org.id(), List.of(member, external)))
                .extracting(DeliverableRecipient::address)
                .containsExactly(member);
        // A member never gets an email of confirmation: the token comes from the id of the row
        UUID id = idOf(org.id(), member);
        assertThat(recipients.deliverable(org.id(), List.of(member)))
                .containsExactly(new DeliverableRecipient(member, id));

        assertThat(kit.unsubscribe(unsubscribeTokens.linkToken(id))).hasStatus(204);

        MvcTestResult read = kit.get(org.owner(), channel);
        assertThat(kit.confirmed(read)).containsExactly(false, false);
        assertThat(kit.optedOut(read)).containsExactly(true, false);
        assertThat(recipients.deliverable(org.id(), List.of(member, external))).isEmpty();
        // And only the owner of the mailbox undoes it
        assertThat(kit.resubscribe(unsubscribeTokens.linkToken(id))).hasStatus(204);
        assertThat(recipients.deliverable(org.id(), List.of(member)))
                .extracting(DeliverableRecipient::address)
                .containsExactly(member);
    }

    @Test
    void deliverableKeepsTheOrderAskedAndLeavesOutWhatHasNoRowOrIsNotConfirmed() {
        Organization org = kit.organization();
        String confirmedFirst = RecipientKit.address();
        String pending = RecipientKit.address();
        String confirmedLast = RecipientKit.address();
        String withoutRow = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", confirmedFirst, pending, confirmedLast);
        assertThat(kit.confirm(kit.awaitToken(confirmedFirst, 1))).hasStatus(204);
        assertThat(kit.confirm(kit.awaitToken(confirmedLast, 1))).hasStatus(204);
        kit.awaitToken(pending, 1);

        List<DeliverableRecipient> deliverable =
                recipients.deliverable(org.id(), List.of(confirmedLast, withoutRow, pending, confirmedFirst));

        assertThat(deliverable)
                .extracting(DeliverableRecipient::address)
                .containsExactly(confirmedLast, confirmedFirst);
        assertThat(deliverable.get(0).confirmationId()).isEqualTo(idOf(org.id(), confirmedLast));
        assertThat(deliverable.toString()).doesNotContain(confirmedLast).doesNotContain(confirmedFirst);
    }

    @Test
    void aConfirmationThatNoLongerExistsGivesInvalidToken() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external);
        kit.awaitToken(external, 1);
        String token = kit.awaitUnsubscribeToken(external, 1);
        jdbc.update("DELETE FROM recipient_confirmations WHERE organization_id = ?", org.id());

        MvcTestResult result = kit.unsubscribe(token);

        assertThat(result).hasStatus(400);
        assertThat(result).bodyJson().extractingPath("$.code").isEqualTo("invalid-token");
        assertThat(kit.resubscribe(token)).hasStatus(400);
        assertThat(reasonsOf("notification.recipient.unsubscribe_failed")).containsExactly("unknown", "unknown");
    }

    /** The events carry the ids and the client address, never the address of the mailbox nor a token. */
    @Test
    void theSecurityEventsSayWhatHappenedWithoutTheAddressNorTheToken() {
        Organization org = kit.organization();
        String external = RecipientKit.address();
        String other = RecipientKit.address();
        kit.createdEmailChannel(org.owner(), org.id(), "Guardia", external, other);
        kit.awaitToken(external, 1);
        kit.awaitToken(other, 1);
        String link = kit.awaitUnsubscribeToken(external, 1);
        String oneClick = unsubscribeTokens.oneClickToken(idOf(org.id(), other));
        logs.list.clear();

        assertThat(kit.unsubscribe(link)).hasStatus(204);
        assertThat(kit.unsubscribe(link)).hasStatus(204);
        assertThat(kit.resubscribe(link)).hasStatus(204);
        assertThat(kit.resubscribe(link)).hasStatus(204);
        assertThat(kit.oneClick(oneClick)).hasStatus(204);

        assertThat(reasonsOf("notification.recipient.unsubscribed")).containsExactly("link", "one-click");
        assertThat(eventsOf("notification.recipient.resubscribed")).hasSize(1);
        assertThat(eventsOf("notification.recipient.unsubscribe_failed")).isEmpty();
        ILoggingEvent unsubscribed =
                eventsOf("notification.recipient.unsubscribed").get(0);
        assertThat(valuesOf(unsubscribed))
                .containsEntry("organization.id", org.id())
                .containsEntry("confirmation.id", idOf(org.id(), external))
                .containsEntry("client.address", "127.0.0.1");
        for (ILoggingEvent event : logs.list) {
            String everything = event.getFormattedMessage() + valuesOf(event);
            assertThat(everything)
                    .doesNotContain(link)
                    .doesNotContain(oneClick)
                    .doesNotContain(external)
                    .doesNotContain(other);
        }
    }

    private UUID idOf(UUID organization, String address) {
        return jdbc.queryForObject(
                "SELECT id FROM recipient_confirmations WHERE organization_id = ? AND address_fingerprint = ?",
                UUID.class,
                organization,
                fingerprints.of(FINGERPRINT_PURPOSE, address));
    }

    private Map<String, Object> rowOf(UUID organization, String address) {
        Map<String, Object> row = jdbc.queryForMap("""
                SELECT status, token_hash, expires_at, opted_out_at, confirmed_at, requested_at
                FROM recipient_confirmations WHERE organization_id = ? AND address_fingerprint = ?""", organization, fingerprints.of(FINGERPRINT_PURPOSE, address));
        // A timestamp compares by value whatever the driver gives
        row.replaceAll((column, value) -> value instanceof Timestamp timestamp ? timestamp.toInstant() : value);
        return row;
    }

    private List<ILoggingEvent> eventsOf(String action) {
        return logs.list.stream()
                .filter(event -> valuesOf(event).get("event.action") instanceof String found && found.equals(action))
                .toList();
    }

    private List<String> reasonsOf(String action) {
        return eventsOf(action).stream()
                .map(event -> String.valueOf(valuesOf(event).get("event.reason")))
                .toList();
    }

    private static Map<String, Object> valuesOf(ILoggingEvent event) {
        Map<String, Object> values = new java.util.HashMap<>();
        event.getKeyValuePairs().forEach(pair -> values.put(pair.key, pair.value));
        return values;
    }
}
