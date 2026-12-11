package io.github.ricardoord.opswatch;

import com.icegreen.greenmail.util.GreenMail;
import com.icegreen.greenmail.util.ServerSetupTest;
import jakarta.mail.Address;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import org.awaitility.Awaitility;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.test.context.DynamicPropertyRegistrar;

/**
 * An SMTP server inside the process for the integration tests, via {@code @Import(TestMailServer.class)}: the
 * {@code MailTransport} of every context that imports it sends to it, and a test reads what arrived with
 * {@link #messagesTo} or {@link #awaitMessageTo}.
 *
 * <p>One server per JVM, shared by every Spring context, like {@link PostgresTestcontainer}: it is never stopped
 * between tests, so the messages of other tests stay in it. Each test writes to an address of its own (unique emails,
 * as it does with its data) and reads only that one.
 */
@TestConfiguration(proxyBeanMethods = false)
public class TestMailServer {

    private static final GreenMail SMTP = start();

    @Bean
    DynamicPropertyRegistrar mailServer() {
        return registry -> {
            registry.add("spring.mail.host", () -> SMTP.getSmtp().getBindTo());
            registry.add("spring.mail.port", () -> SMTP.getSmtp().getPort());
        };
    }

    /** The messages received for an address, oldest first: one per recipient address, as GreenMail keeps them. */
    public static List<MimeMessage> messagesTo(String address) {
        return Arrays.stream(SMTP.getReceivedMessages())
                .filter(message -> isAddressedTo(message, address))
                .toList();
    }

    /**
     * The messages received for an address with exactly that subject, oldest first. A test that only wants one of the
     * emails an account gets (the registration sends a verification email even to an account the test then marks as
     * verified) filters by subject instead of taking the first that arrived.
     */
    public static List<MimeMessage> messagesTo(String address, String subject) {
        return messagesTo(address).stream()
                .filter(message -> subjectOf(message).equals(subject))
                .toList();
    }

    /**
     * Waits for the first message to an address. The mail is sent after the commit, by a listener on another thread.
     *
     * @throws org.awaitility.core.ConditionTimeoutException if none arrives in {@code timeout}
     */
    public static MimeMessage awaitMessageTo(String address, Duration timeout) {
        Awaitility.await().atMost(timeout).until(() -> !messagesTo(address).isEmpty());
        return messagesTo(address).getFirst();
    }

    private static String subjectOf(MimeMessage message) {
        try {
            String subject = message.getSubject();
            return subject == null ? "" : subject;
        } catch (MessagingException ex) {
            throw new IllegalStateException("Cannot read the subject of a message", ex);
        }
    }

    private static boolean isAddressedTo(MimeMessage message, String address) {
        try {
            Address[] recipients = message.getAllRecipients();
            return recipients != null
                    && Arrays.stream(recipients)
                            .anyMatch(recipient -> recipient instanceof InternetAddress internet
                                    && internet.getAddress().equalsIgnoreCase(address));
        } catch (MessagingException ex) {
            throw new IllegalStateException("Cannot read the recipients of a message", ex);
        }
    }

    private static GreenMail start() {
        GreenMail greenMail = new GreenMail(ServerSetupTest.SMTP.dynamicPort());
        greenMail.start();
        // Shuts down with the JVM, like the PostgreSQL container with Ryuk
        Runtime.getRuntime().addShutdownHook(new Thread(greenMail::stop));
        return greenMail;
    }
}
