package io.github.ricardoord.opswatch.shared.mail;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.icegreen.greenmail.junit5.GreenMailExtension;
import com.icegreen.greenmail.util.ServerSetupTest;
import io.github.ricardoord.opswatch.shared.time.MutableClock;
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
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.function.Function;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.javamail.JavaMailSenderImpl;

/** The transport against GreenMail, an SMTP server inside the process: {@code *Test}, as the sender of the notices. */
class MailTransportTest {

    @RegisterExtension
    static final GreenMailExtension SMTP = new GreenMailExtension(ServerSetupTest.SMTP.dynamicPort());

    private static final Instant NOW = Instant.parse("2026-12-11T10:00:00Z");

    /** Built once GreenMail is up, before each test: it gives the port. */
    private SmtpMailTransport transport;

    @BeforeEach
    void startSending() {
        transport = transportTo(SMTP.getSmtp().getPort());
    }

    @Test
    void sendsOneMultipartMessageFromTheConfiguredSenderWithTheHeaders() throws Exception {
        transport.send(new MailMessage(
                List.of("ada@example.com", "grace@example.com"),
                "Verify your email",
                "Your code is 123",
                "<p>Your code is <strong>123</strong></p>",
                Map.of("X-OpsWatch-Delivery-Id", "42")));

        MimeMessage[] received = SMTP.getReceivedMessages();
        // GreenMail keeps one copy per recipient
        assertThat(received).hasSize(2);
        MimeMessage message = received[0];
        assertThat(addresses(message.getFrom())).containsExactly("alerts@opswatch.test");
        assertThat(((InternetAddress) message.getFrom()[0]).getPersonal()).isEqualTo("OpsWatch");
        assertThat(addresses(message.getAllRecipients()))
                .containsExactlyInAnyOrder("ada@example.com", "grace@example.com");
        assertThat(message.getSubject()).isEqualTo("Verify your email");
        assertThat(message.getHeader("Auto-Submitted")).containsExactly("auto-generated");
        assertThat(message.getHeader("X-OpsWatch-Delivery-Id")).containsExactly("42");
        assertThat(message.getSentDate()).isEqualTo(Date.from(NOW));
        assertThat(message.isMimeType("multipart/*")).isTrue();
        Map<String, String> parts = textParts(message);
        assertThat(parts.get("text/plain")).contains("Your code is 123");
        assertThat(parts.get("text/html")).contains("<strong>123</strong>");
    }

    @Test
    void aMessageWithoutHtmlGoesAsPlainText() throws Exception {
        transport.send(new MailMessage(List.of("plain@example.com"), "Plain", "Only text", null));

        MimeMessage message = SMTP.getReceivedMessages()[0];
        assertThat(message.isMimeType("text/plain")).isTrue();
        assertThat(textParts(message).get("text/plain")).contains("Only text");
        assertThat(message.getHeader("Auto-Submitted")).containsExactly("auto-generated");
    }

    @Test
    void aServerThatIsDownFailsWithAReasonThatNamesNoRecipient() {
        SmtpMailTransport down = transportTo(SMTP.getSmtp().getPort());
        SMTP.stop();
        try {
            assertThatThrownBy(() -> down.send(new MailMessage(List.of("secret.person@example.com"), "Hi", "Hi", null)))
                    .isInstanceOfSatisfying(MailSendException.class, ex -> {
                        assertThat(ex.reason()).isEqualTo("SMTP server unreachable");
                        assertThat(ex.getMessage()).doesNotContain("secret.person");
                    });
        } finally {
            SMTP.start();
        }
    }

    @Test
    void theReasonOfAFailureSaysWhatWentWrongWithTheServer() {
        assertThat(SmtpMailTransport.reasonOf(new MailAuthenticationException("535 5.7.8 bad credentials")))
                .isEqualTo("SMTP authentication failed");
        assertThat(SmtpMailTransport.reasonOf(new org.springframework.mail.MailSendException(
                        "Mail server connection failed",
                        new MessagingException("connect", new AuthenticationFailedException("535")))))
                .isEqualTo("SMTP authentication failed");
        assertThat(SmtpMailTransport.reasonOf(new org.springframework.mail.MailSendException(
                        "Mail server connection failed",
                        new MessagingException("read", new SocketTimeoutException("Read timed out")))))
                .isEqualTo("SMTP server timed out");
        assertThat(SmtpMailTransport.reasonOf(new org.springframework.mail.MailSendException("Something else")))
                .isEqualTo("SMTP send failed");
    }

    @Test
    void aRejectedRecipientIsNeverNamedInTheReason() throws Exception {
        Address rejected = new InternetAddress("ada@example.com");
        SendFailedException failure = new SendFailedException(
                "550 5.1.1 <ada@example.com>: unknown user", null, null, null, new Address[] {rejected});
        Map<Object, Exception> failed = new HashMap<>();
        failed.put("message", failure);

        String reason = SmtpMailTransport.reasonOf(new org.springframework.mail.MailSendException(failed));

        assertThat(reason).isEqualTo("SMTP server rejected the message or a recipient");
        assertThat(reason).doesNotContain("ada");
    }

    @Test
    void sendEachSendsAMessageToEachRecipientInASingleConnection() throws Exception {
        RecordingSender sender = new RecordingSender(SMTP.getSmtp().getPort());
        SmtpMailTransport batch = transportOver(sender);

        List<MailResult> results = batch.sendEach(List.of(
                message("ada@example.com", Map.of("List-Unsubscribe", "<https://api.example.com/a>")),
                message("grace@example.com", Map.of("List-Unsubscribe", "<https://api.example.com/g>")),
                message("linus@example.com", Map.of())));

        assertThat(results).containsExactly(MailResult.sent(), MailResult.sent(), MailResult.sent());
        // One call to the sender of Spring Mail with the three: it opens the connection once
        assertThat(sender.calls).hasSize(1);
        assertThat(sender.calls.getFirst()).hasSize(3);
        MimeMessage[] received = SMTP.getReceivedMessages();
        assertThat(received).hasSize(3);
        for (MimeMessage message : received) {
            assertThat(message.getAllRecipients()).hasSize(1);
            assertThat(message.getHeader("Auto-Submitted")).containsExactly("auto-generated");
            assertThat(message.isMimeType("multipart/*")).isTrue();
        }
        MimeMessage toAda = messageTo(received, "ada@example.com");
        assertThat(toAda.getHeader("List-Unsubscribe")).containsExactly("<https://api.example.com/a>");
        assertThat(messageTo(received, "linus@example.com").getHeader("List-Unsubscribe"))
                .isNull();
    }

    @Test
    void sendEachOfNothingSendsNothing() {
        RecordingSender sender = new RecordingSender(SMTP.getSmtp().getPort());

        assertThat(transportOver(sender).sendEach(List.of())).isEmpty();
        assertThat(sender.calls).isEmpty();
    }

    @Test
    void aMessageTheServerRejectedFailsAloneWithAReasonThatNamesNoOne() throws Exception {
        RecordingSender sender = new RecordingSender(SMTP.getSmtp().getPort());
        Address rejected = new InternetAddress("grace@example.com");
        sender.failure = messages -> {
            Map<Object, Exception> failed = new HashMap<>();
            failed.put(
                    messages[1],
                    new SendFailedException(
                            "550 5.1.1 <grace@example.com>: unknown user", null, null, null, new Address[] {rejected}));
            return new org.springframework.mail.MailSendException(failed);
        };

        List<MailResult> results = transportOver(sender)
                .sendEach(List.of(
                        message("ada@example.com", Map.of()),
                        message("grace@example.com", Map.of()),
                        message("linus@example.com", Map.of())));

        assertThat(results)
                .containsExactly(
                        MailResult.sent(),
                        MailResult.failed("SMTP server rejected the message or a recipient"),
                        MailResult.sent());
        assertThat(results.toString()).doesNotContain("grace").doesNotContain("example.com");
    }

    @Test
    void aServerThatIsDownFailsEveryMessageWithoutNamingAnyone() {
        SmtpMailTransport down = transportTo(SMTP.getSmtp().getPort());
        SMTP.stop();
        try {
            List<MailResult> results = down.sendEach(List.of(
                    message("secret.person@example.com", Map.of()), message("other.person@example.com", Map.of())));

            assertThat(results)
                    .containsExactly(
                            MailResult.failed("SMTP server unreachable"), MailResult.failed("SMTP server unreachable"));
            assertThat(results.toString()).doesNotContain("person");
        } finally {
            SMTP.start();
        }
    }

    /** What {@code JavaMailSenderImpl.doSend} throws when only {@code Transport.close()} fails: the server took all. */
    private static org.springframework.mail.MailSendException closeFailed() {
        return new org.springframework.mail.MailSendException(
                SmtpMailTransport.CLOSE_FAILED_AFTER_SENDING, new MessagingException("ada@example.com reset"));
    }

    @Test
    void aFailureToCloseTheConnectionAfterSendingLeavesEveryMessageSent() {
        RecordingSender sender = new RecordingSender(SMTP.getSmtp().getPort());
        sender.failure = _ -> closeFailed();

        List<MailResult> results = transportOver(sender)
                .sendEach(List.of(message("ada@example.com", Map.of()), message("grace@example.com", Map.of())));

        assertThat(results).containsExactly(MailResult.sent(), MailResult.sent());
    }

    @Test
    void aFailureWithoutFailedMessagesThatIsNotTheCloseFailsThemAll() {
        RecordingSender sender = new RecordingSender(SMTP.getSmtp().getPort());
        sender.failure = _ -> new org.springframework.mail.MailSendException(
                "Something else broke", new MessagingException("ada@example.com closed the connection"));

        List<MailResult> results = transportOver(sender)
                .sendEach(List.of(message("ada@example.com", Map.of()), message("grace@example.com", Map.of())));

        assertThat(results)
                .containsExactly(MailResult.failed("SMTP send failed"), MailResult.failed("SMTP send failed"));
    }

    @Test
    void sendDoesNotThrowWhenOnlyTheCloseOfTheConnectionFailedAfterTheServerTookTheMessage() {
        RecordingSender sender = new RecordingSender(SMTP.getSmtp().getPort());
        sender.failure = _ -> closeFailed();

        assertThatCode(() -> transportOver(sender).send(message("ada@example.com", Map.of())))
                .doesNotThrowAnyException();
        assertThat(sender.calls).hasSize(1);
    }

    @Test
    void sendStillFailsForAnyOtherMailSendExceptionWithoutFailedMessages() {
        RecordingSender sender = new RecordingSender(SMTP.getSmtp().getPort());
        sender.failure = _ -> new org.springframework.mail.MailSendException("Something else broke");

        assertThatThrownBy(() -> transportOver(sender).send(message("ada@example.com", Map.of())))
                .isInstanceOf(MailSendException.class);
    }

    @Test
    void anAuthenticationFailureFailsEveryMessage() {
        RecordingSender sender = new RecordingSender(SMTP.getSmtp().getPort());
        sender.failure = _ -> new MailAuthenticationException("535 5.7.8 bad credentials for ada@example.com");

        List<MailResult> results = transportOver(sender)
                .sendEach(List.of(message("ada@example.com", Map.of()), message("grace@example.com", Map.of())));

        assertThat(results)
                .containsExactly(
                        MailResult.failed("SMTP authentication failed"),
                        MailResult.failed("SMTP authentication failed"));
    }

    @Test
    void aMessageThatCannotBeBuiltIsAnErrorOfOursAndNothingIsSent() {
        RecordingSender sender = new RecordingSender(SMTP.getSmtp().getPort());

        assertThatThrownBy(() -> transportOver(sender)
                        .sendEach(List.of(message("ada@example.com", Map.of()), message("not an address", Map.of()))))
                .isInstanceOf(IllegalStateException.class);
        assertThat(sender.calls).isEmpty();
        assertThat(SMTP.getReceivedMessages()).isEmpty();
    }

    @Test
    void aResultIsSentOrFailedWithItsReason() {
        assertThat(MailResult.sent().isSent()).isTrue();
        assertThat(MailResult.failed("SMTP send failed").isSent()).isFalse();
        assertThat(MailResult.failed("SMTP send failed").failure()).isEqualTo("SMTP send failed");
    }

    @Test
    void aMessageNeedsRecipientsAndCannotCarryALineBreakInAHeader() {
        assertThatThrownBy(() -> new MailMessage(List.of(), "Hi", "Hi", null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("recipient");
        assertThatThrownBy(() -> new MailMessage(List.of("a@example.com"), "Hi\r\nBcc: victim@example.com", "Hi", null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new MailMessage(
                        List.of("a@example.com"), "Hi", "Hi", null, Map.of("X-Id", "1\r\nBcc: v@e.com")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void theSenderIsRequiredAndMustBeAnAddress() {
        assertThatThrownBy(() -> new MailProperties(null)).isInstanceOf(NullPointerException.class);
        assertThatThrownBy(() -> new MailProperties("not an address"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("opswatch.mail.from");
    }

    private static SmtpMailTransport transportTo(int port) {
        return transportOver(mailSender(port));
    }

    private static SmtpMailTransport transportOver(JavaMailSenderImpl mail) {
        return new SmtpMailTransport(
                mail, new MailProperties("OpsWatch <alerts@opswatch.test>"), new MutableClock(NOW));
    }

    /**
     * The sender of Spring Mail, which records each call of {@code send(MimeMessage...)} and can fail it in the way the
     * test needs.
     */
    private static final class RecordingSender extends JavaMailSenderImpl {

        final List<MimeMessage[]> calls = new ArrayList<>();

        @Nullable
        Function<MimeMessage[], RuntimeException> failure;

        RecordingSender(int port) {
            JavaMailSenderImpl real = mailSender(port);
            setHost(real.getHost());
            setPort(real.getPort());
            setJavaMailProperties(real.getJavaMailProperties());
        }

        @Override
        public void send(MimeMessage... messages) {
            calls.add(messages);
            if (failure != null) {
                throw failure.apply(messages);
            }
            super.send(messages);
        }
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

    private static MailMessage message(String to, Map<String, String> headers) {
        return new MailMessage(List.of(to), "Notice", "Text", "<p>Html</p>", headers);
    }

    private static MimeMessage messageTo(MimeMessage[] received, String address) throws MessagingException {
        for (MimeMessage message : received) {
            if (addresses(message.getAllRecipients()).contains(address)) {
                return message;
            }
        }
        throw new AssertionError("No message to the address");
    }
}
