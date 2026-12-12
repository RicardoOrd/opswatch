package io.github.ricardoord.opswatch.notification.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.icegreen.greenmail.junit5.GreenMailExtension;
import com.icegreen.greenmail.util.ServerSetupTest;
import io.github.ricardoord.opswatch.TestEncryptionKeys;
import io.github.ricardoord.opswatch.incident.IncidentSummary;
import io.github.ricardoord.opswatch.notification.application.ChannelConfig;
import io.github.ricardoord.opswatch.notification.application.DeliverableRecipient;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeLinks;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeTokens;
import io.github.ricardoord.opswatch.notification.domain.DeliveryEventType;
import io.github.ricardoord.opswatch.shared.crypto.FingerprintProperties;
import io.github.ricardoord.opswatch.shared.crypto.Fingerprints;
import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.mail.MailProperties;
import io.github.ricardoord.opswatch.shared.mail.MailResult;
import io.github.ricardoord.opswatch.shared.mail.MailTransport;
import io.github.ricardoord.opswatch.shared.mail.SmtpMailTransport;
import io.github.ricardoord.opswatch.shared.time.MutableClock;
import io.github.ricardoord.opswatch.shared.web.ApiProperties;
import io.github.ricardoord.opswatch.shared.web.WebProperties;
import jakarta.mail.Address;
import jakarta.mail.AuthenticationFailedException;
import jakarta.mail.BodyPart;
import jakarta.mail.MessagingException;
import jakarta.mail.Multipart;
import jakarta.mail.Part;
import jakarta.mail.SendFailedException;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import java.io.IOException;
import java.net.SocketTimeoutException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.slf4j.LoggerFactory;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSenderImpl;

/**
 * The sender against GreenMail, an SMTP server inside the process: {@code *Test}, as the HTTP client against WireMock.
 */
class EmailSenderTest {

    @RegisterExtension
    static final GreenMailExtension SMTP = new GreenMailExtension(ServerSetupTest.SMTP.dynamicPort());

    private static final Instant NOW = Instant.parse("2026-10-08T10:00:00Z");
    private static final DeliverableRecipient ONCALL =
            new DeliverableRecipient("oncall@example.com", UUID.fromString("01926b3a-0000-7000-8000-0000000000a1"));
    private static final DeliverableRecipient SRE =
            new DeliverableRecipient("sre@example.com", UUID.fromString("01926b3a-0000-7000-8000-0000000000a2"));
    private static final SendTarget RECIPIENTS = new SendTarget.Email(List.of(ONCALL, SRE));

    private static final UnsubscribeTokens TOKENS =
            new UnsubscribeTokens(new Fingerprints(new FingerprintProperties(TestEncryptionKeys.randomKey())));

    /** Built once GreenMail is up, before each test: it gives the port. */
    private EmailSender sender;

    @BeforeEach
    void startSending() {
        sender = emailSender(mailSender(SMTP.getSmtp().getPort()), "OpsWatch <alerts@opswatch.test>");
    }

    @Test
    void sendsOneMessageInTextAndHtmlToEachRecipientInTheSameConnection() throws Exception {
        Notice notice = opened("Payments API");

        sender.send(notice, RECIPIENTS);

        MimeMessage[] received = SMTP.getReceivedMessages();
        assertThat(received).hasSize(2);
        for (MimeMessage message : received) {
            // Nobody sees the other recipients: one address in To, and no Cc nor Bcc
            assertThat(message.getAllRecipients()).hasSize(1);
            assertThat(message.getRecipients(MimeMessage.RecipientType.CC)).isNull();
            assertThat(message.getHeader("Bcc")).isNull();
            assertThat(addresses(message.getFrom())).containsExactly("alerts@opswatch.test");
            assertThat(message.getSubject()).isEqualTo("[OpsWatch] DOWN: Payments API");
            assertThat(message.getHeader(EmailSender.DELIVERY_HEADER))
                    .containsExactly(notice.deliveryId().toString());
            assertThat(message.getHeader("Auto-Submitted")).containsExactly("auto-generated");
            assertThat(message.getSentDate()).isEqualTo(java.util.Date.from(NOW));
            Map<String, String> parts = textParts(message);
            assertThat(parts.get("text/plain")).contains("DOWN: Payments API");
            assertThat(parts.get("text/html")).contains("<strong>Payments API</strong>");
            assertThat(parts.get("text/plain"))
                    .doesNotContain("oncall@example.com")
                    .doesNotContain("sre@example.com");
        }
        assertThat(addresses(messageTo(received, "oncall@example.com").getAllRecipients()))
                .containsExactly("oncall@example.com");
        assertThat(addresses(messageTo(received, "sre@example.com").getAllRecipients()))
                .containsExactly("sre@example.com");
    }

    @Test
    void eachMessageHasTheFooterAndTheOneClickHeadersOfItsOwnConfirmation() throws Exception {
        sender.send(opened("Payments API"), RECIPIENTS);

        MimeMessage[] received = SMTP.getReceivedMessages();
        for (DeliverableRecipient recipient : List.of(ONCALL, SRE)) {
            DeliverableRecipient other = recipient == ONCALL ? SRE : ONCALL;
            MimeMessage message = messageTo(received, recipient.address());
            Map<String, String> parts = textParts(message);
            String own = TOKENS.linkToken(recipient.confirmationId());
            assertThat(parts.get("text/plain")).contains(own).doesNotContain(TOKENS.linkToken(other.confirmationId()));
            assertThat(parts.get("text/html")).contains(own).doesNotContain(TOKENS.linkToken(other.confirmationId()));
            assertThat(message.getHeader("List-Unsubscribe"))
                    .containsExactly("<https://api.example.com/api/v1/notification-recipients/one-click-unsubscribe"
                            + "?token=" + TOKENS.oneClickToken(recipient.confirmationId()) + ">");
            assertThat(message.getHeader("List-Unsubscribe-Post")).containsExactly("List-Unsubscribe=One-Click");
            // The ouc_ token only travels in the header, which is the one that logs of providers keep
            assertThat(parts.get("text/plain")).doesNotContain("ouc_");
            assertThat(parts.get("text/html")).doesNotContain("ouc_");
        }
    }

    @Test
    void withoutAnApiBaseUrlThereIsNoListUnsubscribeButTheFooterStays() throws Exception {
        EmailSender plain = emailSender(
                mailSender(SMTP.getSmtp().getPort()), "alerts@opswatch.test", "https://opswatch.example.com", "");

        plain.send(opened("Payments API"), RECIPIENTS);

        for (MimeMessage message : SMTP.getReceivedMessages()) {
            assertThat(message.getHeader("List-Unsubscribe")).isNull();
            assertThat(message.getHeader("List-Unsubscribe-Post")).isNull();
            assertThat(message.getHeader(EmailSender.DELIVERY_HEADER)).hasSize(1);
        }
        MimeMessage message = messageTo(SMTP.getReceivedMessages(), "sre@example.com");
        String link = "https://opswatch.example.com/notification-recipients/unsubscribe#token="
                + TOKENS.linkToken(SRE.confirmationId());
        assertThat(textParts(message).get("text/plain")).contains(link);
        assertThat(textParts(message).get("text/html")).contains("href=\"" + link + "\"");
    }

    /** T-34: what a user typed never adds a header nor a recipient, and never reaches the HTML unescaped. */
    @Test
    void aMonitorNameCannotInjectHeadersOrHtml() throws Exception {
        sender.send(opened("<b>Payments</b>\r\nBcc: victim@example.com"), RECIPIENTS);

        MimeMessage message = SMTP.getReceivedMessages()[0];
        assertThat(message.getHeader("Subject")).hasSize(1);
        assertThat(message.getSubject()).isEqualTo("[OpsWatch] DOWN: <b>Payments</b> Bcc: victim@example.com");
        assertThat(message.getHeader("Bcc")).isNull();
        assertThat(addresses(message.getAllRecipients())).doesNotContain("victim@example.com");
        assertThat(SMTP.getReceivedMessages()).hasSize(2);
        assertThat(textParts(message).get("text/html"))
                .doesNotContain("<b>Payments</b>")
                .contains("&lt;b&gt;Payments&lt;/b&gt;");
    }

    @Test
    void ifTheServerTakesSomeMessagesTheAttemptSucceedsAndLogsHowManyFailedWithoutAnyAddressOrToken() {
        RecordingTransport transport = new RecordingTransport(
                List.of(MailResult.sent(), MailResult.failed("SMTP server rejected the message or a recipient")));
        Notice notice = opened("Payments API");
        Logger logger = (Logger) LoggerFactory.getLogger(EmailSender.class);
        ListAppender<ILoggingEvent> events = new ListAppender<>();
        events.start();
        logger.addAppender(events);
        try {
            assertThatCode(() -> emailSender(transport).send(notice, RECIPIENTS))
                    .doesNotThrowAnyException();
        } finally {
            logger.detachAppender(events);
        }

        // One message each, in one call: the failure of one does not repeat the others
        assertThat(transport.batches).hasSize(1);
        assertThat(events.list).singleElement().satisfies(event -> {
            assertThat(event.getLevel()).isEqualTo(ch.qos.logback.classic.Level.WARN);
            assertThat(event.getKeyValuePairs()).anySatisfy(pair -> {
                assertThat(pair.key).isEqualTo("delivery.id");
                assertThat(pair.value).isEqualTo(notice.deliveryId());
            });
            String line = event.getFormattedMessage();
            assertThat(line)
                    .contains("1 of 2")
                    .contains("SMTP server rejected the message or a recipient")
                    .doesNotContain("example.com")
                    .doesNotContain("ous_")
                    .doesNotContain("ouc_");
        });
    }

    @Test
    void ifTheServerTakesNoneTheAttemptFailsWithTheReasonOfTheFirstSoThatItIsRetriedForEveryone() {
        RecordingTransport transport = new RecordingTransport(
                List.of(MailResult.failed("SMTP server timed out"), MailResult.failed("SMTP send failed")));

        assertThatThrownBy(() -> emailSender(transport).send(opened("Payments API"), RECIPIENTS))
                .isInstanceOfSatisfying(
                        DeliveryFailedException.class,
                        ex -> assertThat(ex.reason()).isEqualTo("SMTP server timed out"));
    }

    @Test
    void aWebhookTargetIsNotForTheEmailSender() {
        assertThatThrownBy(() -> sender.send(
                        opened("Payments API"),
                        new SendTarget.Webhook(
                                new ChannelConfig.Webhook("https://example.com/hook", "whsec_" + "0".repeat(43)))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void anEmailTargetNeedsRecipientsAndNeverPrintsThem() {
        assertThatThrownBy(() -> new SendTarget.Email(List.of())).isInstanceOf(IllegalArgumentException.class);
        assertThat(RECIPIENTS.toString()).doesNotContain("example.com");
    }

    @Test
    void anSmtpServerThatIsDownFailsTheAttemptWithoutNamingTheRecipients() {
        JavaMailSenderImpl closed = mailSender(SMTP.getSmtp().getPort());
        SMTP.stop();
        try {
            EmailSender down = emailSender(closed, "alerts@opswatch.test");

            assertThatThrownBy(() -> down.send(opened("Payments API"), RECIPIENTS))
                    .isInstanceOfSatisfying(
                            DeliveryFailedException.class,
                            ex -> assertThat(ex.reason()).isEqualTo("SMTP server unreachable"));
        } finally {
            SMTP.start();
        }
    }

    @Test
    void theReasonOfAFailureSaysWhatWentWrongWithTheServer() {
        assertThat(EmailSender.reasonOf(new MailAuthenticationException("535 5.7.8 bad credentials")))
                .isEqualTo("SMTP authentication failed");
        assertThat(EmailSender.reasonOf(new MailSendException(
                        "Mail server connection failed",
                        new MessagingException("connect", new AuthenticationFailedException("535")))))
                .isEqualTo("SMTP authentication failed");
        assertThat(EmailSender.reasonOf(new MailSendException(
                        "Mail server connection failed",
                        new MessagingException("read", new SocketTimeoutException("Read timed out")))))
                .isEqualTo("SMTP server timed out");
        assertThat(EmailSender.reasonOf(new MailSendException("Something else")))
                .isEqualTo("SMTP send failed");
    }

    /** The API shows the reason, and shows the recipients only masked. */
    @Test
    void aRejectedRecipientIsNeverNamedInTheReason() throws Exception {
        Address rejected = new InternetAddress("oncall@example.com");
        SendFailedException failure = new SendFailedException(
                "550 5.1.1 <oncall@example.com>: unknown user", null, null, null, new Address[] {rejected});
        Map<Object, Exception> failed = new HashMap<>();
        failed.put("message", failure);

        String reason = EmailSender.reasonOf(new MailSendException(failed));

        assertThat(reason)
                .isEqualTo("SMTP server rejected the message or a recipient")
                .doesNotContain("oncall");
    }

    private static EmailSender emailSender(JavaMailSenderImpl mail, String from) {
        return emailSender(mail, from, "", "https://api.example.com");
    }

    private static EmailSender emailSender(JavaMailSenderImpl mail, String from, String webBaseUrl, String apiBaseUrl) {
        return emailSender(
                new SmtpMailTransport(mail, new MailProperties(from), new MutableClock(NOW)), webBaseUrl, apiBaseUrl);
    }

    private static EmailSender emailSender(MailTransport transport) {
        return emailSender(transport, "", "https://api.example.com");
    }

    private static EmailSender emailSender(MailTransport transport, String webBaseUrl, String apiBaseUrl) {
        return new EmailSender(
                transport,
                new EmailTemplates(),
                new UnsubscribeLinks(TOKENS, new WebProperties(webBaseUrl), new ApiProperties(apiBaseUrl)));
    }

    /** Answers what it is told and keeps what it was given: the sender is tested apart from SMTP. */
    private static final class RecordingTransport implements MailTransport {

        final List<List<MailMessage>> batches = new ArrayList<>();
        private final List<MailResult> results;

        RecordingTransport(List<MailResult> results) {
            this.results = results;
        }

        @Override
        public void send(MailMessage message) {
            throw new AssertionError("The notices go in one batch");
        }

        @Override
        public List<MailResult> sendEach(List<MailMessage> messages) {
            batches.add(messages);
            return results;
        }
    }

    private static MimeMessage messageTo(MimeMessage[] received, String address) throws MessagingException {
        for (MimeMessage message : received) {
            if (addresses(message.getAllRecipients()).contains(address)) {
                return message;
            }
        }
        throw new AssertionError("No message to the address");
    }

    private static Notice opened(String monitorName) {
        return new Notice(
                UUID.randomUUID(),
                DeliveryEventType.INCIDENT_OPENED,
                NOW,
                "On call",
                new IncidentSummary(
                        UUID.randomUUID(),
                        UUID.randomUUID(),
                        UUID.randomUUID(),
                        UUID.randomUUID(),
                        monitorName,
                        "OPEN",
                        "TIMEOUT",
                        null,
                        NOW.minusSeconds(60),
                        null,
                        null));
    }

    /** As spring.mail.* builds it, with the timeouts of application.yml. */
    private static JavaMailSenderImpl mailSender(int port) {
        JavaMailSenderImpl mail = new JavaMailSenderImpl();
        mail.setHost("127.0.0.1");
        mail.setPort(port);
        Properties properties = new Properties();
        properties.setProperty("mail.smtp.connectiontimeout", "5000");
        properties.setProperty("mail.smtp.timeout", "10000");
        properties.setProperty("mail.smtp.writetimeout", "10000");
        // Without these two Jakarta Mail resolves the host name, which takes seconds per email on this machine
        properties.setProperty("mail.smtp.localhost", "localhost");
        properties.setProperty("mail.from", "alerts@opswatch.test");
        mail.setJavaMailProperties(properties);
        return mail;
    }

    private static List<String> addresses(Address[] addresses) {
        return Arrays.stream(addresses)
                .map(address -> ((InternetAddress) address).getAddress())
                .toList();
    }

    /** The text and HTML parts by their type, wherever they are in the multipart tree. */
    private static Map<String, String> textParts(Part part) throws MessagingException, IOException {
        Map<String, String> found = new HashMap<>();
        if (part.isMimeType("multipart/*")) {
            Multipart multipart = (Multipart) part.getContent();
            for (int i = 0; i < multipart.getCount(); i++) {
                BodyPart child = multipart.getBodyPart(i);
                found.putAll(textParts(child));
            }
        } else if (part.isMimeType("text/plain")) {
            found.put("text/plain", (String) part.getContent());
        } else if (part.isMimeType("text/html")) {
            found.put("text/html", (String) part.getContent());
        }
        return found;
    }
}
