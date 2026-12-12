package io.github.ricardoord.opswatch.notification.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestEmails;
import io.github.ricardoord.opswatch.organization.Role;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.AopTestUtils;

/**
 * The listener that sends the confirmation email, run by hand for the publications that a retry would run again: of the
 * current request, of one that was replaced, of an address already confirmed, of a channel that is gone and of an
 * organization that was deleted.
 */
@IntegrationTest
class RecipientConfirmationListenerIT {

    private static final String SUBJECT = RecipientConfirmationEmails.SUBJECT;

    /** The listener itself, not its proxy: {@code @ApplicationModuleListener} makes the call asynchronous. */
    private RecipientConfirmationListener listener;

    @Autowired
    void setListener(RecipientConfirmationListener proxy) {
        this.listener = AopTestUtils.getUltimateTargetObject(proxy);
    }

    @Autowired
    private RecipientConfirmations confirmations;

    @Autowired
    private ChannelService channels;

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void aRetryOfTheCurrentRequestSendsAgainWithANewTokenAndTheEarlierOneStopsWorking() {
        Created created = channelWith(Role.OWNER);
        String first = firstToken(created.address());

        listener.on(created.event());

        assertThat(emailsTo(created.address())).isEqualTo(2);
        String second = tokenOf(created.address(), 2);
        assertThat(second).isNotEqualTo(first);
        assertThatThrownBy(() -> confirmations.confirm(first, "203.0.113.7"))
                .isInstanceOf(InvalidRecipientTokenException.class);
        confirmations.confirm(second, "203.0.113.7");
        assertThat(statusOf(created.confirmation())).isEqualTo("CONFIRMED");
    }

    @Test
    void aRequestThatALaterOneReplacedSendsNothing() {
        Created created = channelWith(Role.OWNER);
        firstToken(created.address());
        byte[] before = tokenHashOf(created.confirmation());
        RecipientConfirmationRequested replaced = new RecipientConfirmationRequested(
                created.confirmation(),
                created.channel(),
                created.event().requestedAt().minusSeconds(30));

        listener.on(replaced);

        assertThat(emailsTo(created.address())).isEqualTo(1);
        assertThat(tokenHashOf(created.confirmation())).isEqualTo(before);
    }

    @Test
    void anAddressThatWasConfirmedSendsNothing() {
        Created created = channelWith(Role.OWNER);
        confirmations.confirm(firstToken(created.address()), "203.0.113.7");

        listener.on(created.event());

        assertThat(emailsTo(created.address())).isEqualTo(1);
    }

    @Test
    void aChannelThatIsGoneSendsNothing() {
        Created created = channelWith(Role.OWNER);
        firstToken(created.address());
        byte[] before = tokenHashOf(created.confirmation());
        jdbc.update("DELETE FROM notification_channels WHERE id = ?", created.channel());

        listener.on(created.event());

        assertThat(emailsTo(created.address())).isEqualTo(1);
        assertThat(tokenHashOf(created.confirmation())).isEqualTo(before);
    }

    /** The reference to the confirmation is what makes a channel its reason to send: without it, nothing goes out. */
    @Test
    void aChannelThatNoLongerListsTheAddressSendsNothing() {
        Created created = channelWith(Role.OWNER);
        firstToken(created.address());
        jdbc.update("DELETE FROM channel_recipients WHERE channel_id = ?", created.channel());

        listener.on(created.event());

        assertThat(emailsTo(created.address())).isEqualTo(1);
    }

    @Test
    void anOrganizationThatWasDeletedSendsNothing() {
        Created created = channelWith(Role.OWNER);
        firstToken(created.address());
        jdbc.update("UPDATE organizations SET deleted_at = now() WHERE id = ?", created.organization());

        listener.on(created.event());

        assertThat(emailsTo(created.address())).isEqualTo(1);
    }

    private Created channelWith(Role role) {
        UUID organization = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO organizations (id, name, created_at, updated_at) VALUES (?, 'CharityLink', now(), now())",
                organization);
        UUID user = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, email_verified_at, created_at, updated_at)
                VALUES (?, ?, 'Ana', '{bcrypt}not-a-real-hash', now(), now(), now())""", user, uniqueEmail());
        jdbc.update("""
                INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", organization, user, role.name());
        String address = "recipient-" + UUID.randomUUID() + "@example.com";
        UUID channel = channels.create(
                        user, organization, "On call", null, new ChannelDestination.Email(List.of(address)))
                .channel()
                .id();
        UUID confirmation = jdbc.queryForObject("""
                SELECT confirmation_id FROM channel_recipients WHERE channel_id = ?""", UUID.class, channel);
        Instant requestedAt = jdbc.queryForObject(
                        "SELECT requested_at FROM recipient_confirmations WHERE id = ?",
                        OffsetDateTime.class,
                        confirmation)
                .toInstant();
        return new Created(
                organization,
                address,
                channel,
                confirmation,
                new RecipientConfirmationRequested(confirmation, channel, requestedAt));
    }

    private record Created(
            UUID organization, String address, UUID channel, UUID confirmation, RecipientConfirmationRequested event) {}

    /** Waits for the email that the creation of the channel sent after its commit. */
    private String firstToken(String address) {
        return tokenOf(address, 1);
    }

    private String tokenOf(String address, int nth) {
        Awaitility.await().atMost(Duration.ofSeconds(15)).until(() -> emailsTo(address) >= nth);
        return TestEmails.recipientToken(
                TestMailServer.messagesTo(address, SUBJECT).get(nth - 1));
    }

    private static int emailsTo(String address) {
        return TestMailServer.messagesTo(address, SUBJECT).size();
    }

    private byte[] tokenHashOf(UUID confirmation) {
        return jdbc.queryForObject(
                "SELECT token_hash FROM recipient_confirmations WHERE id = ?", byte[].class, confirmation);
    }

    private String statusOf(UUID confirmation) {
        return jdbc.queryForObject(
                "SELECT status FROM recipient_confirmations WHERE id = ?", String.class, confirmation);
    }
}
