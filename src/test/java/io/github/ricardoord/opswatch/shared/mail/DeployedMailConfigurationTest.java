package io.github.ricardoord.opswatch.shared.mail;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.icegreen.greenmail.junit5.GreenMailExtension;
import com.icegreen.greenmail.util.ServerSetupTest;
import jakarta.mail.internet.MimeMessage;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSenderImpl;

/**
 * The SMTP properties that staging and production get from application.yml and application-deployed.yml, merged as
 * Spring Boot does, against a plain SMTP server and GreenMail: no Spring context.
 */
class DeployedMailConfigurationTest {

    @RegisterExtension
    static final GreenMailExtension SMTP = new GreenMailExtension(ServerSetupTest.SMTP.dynamicPort());

    @Test
    void deployedKeepsTheTimeoutsOfTheBaseConfigurationAndAddsAuthAndStartTls() throws IOException {
        Map<String, String> properties = deployedMailProperties(Map.of());

        assertThat(properties)
                .containsEntry("mail.smtp.connectiontimeout", "5000")
                .containsEntry("mail.smtp.timeout", "10000")
                .containsEntry("mail.smtp.writetimeout", "10000")
                .containsEntry("mail.smtp.auth", "true")
                .containsEntry("mail.smtp.starttls.enable", "true")
                .containsEntry("mail.smtp.starttls.required", "true");
    }

    @Test
    void anSmtpServerWithoutStartTlsReceivesNeitherTheCredentialsNorTheMessage() throws Exception {
        try (PlainSmtpServer server = new PlainSmtpServer()) {
            JavaMailSenderImpl mail = sender(deployedMailProperties(Map.of()), server.port(), true);

            assertThatThrownBy(() -> mail.send(message()))
                    .isInstanceOf(MailSendException.class)
                    .hasStackTraceContaining("STARTTLS is required");

            // It saw the greeting and the EHLO, and nothing else: no AUTH (the credentials), no MAIL FROM, no DATA
            assertThat(server.commands()).containsExactly("EHLO");
        }
    }

    /** The overrides of compose.zap.yml, with the environment variable names written there. */
    @Test
    void theOverridesOfTheZapStackLetMailpitReceiveTheMessage() throws IOException {
        Map<String, String> properties = deployedMailProperties(Map.of(
                "spring.mail.properties.mail.smtp.auth", "false",
                "spring.mail.properties.mail.smtp.starttls.enable", "false",
                "spring.mail.properties.mail.smtp.starttls.required", "false"));

        assertThat(properties).containsEntry("mail.smtp.timeout", "10000");

        sender(properties, SMTP.getSmtp().getPort(), false).send(message());

        MimeMessage[] received = SMTP.getReceivedMessages();
        assertThat(received).hasSize(1);
    }

    /** What {@code MailSenderPropertiesConfiguration} does with {@code spring.mail.properties}. */
    private static JavaMailSenderImpl sender(Map<String, String> mailProperties, int port, boolean withCredentials) {
        JavaMailSenderImpl mail = new JavaMailSenderImpl();
        mail.setHost("127.0.0.1");
        mail.setPort(port);
        if (withCredentials) {
            mail.setUsername("resend");
            mail.setPassword("test-only");
        }
        Properties properties = new Properties();
        properties.putAll(mailProperties);
        // As in application-local.yml: without them Jakarta Mail resolves the host name, which takes seconds here
        properties.setProperty("mail.smtp.localhost", "localhost");
        properties.setProperty("mail.from", "alerts@opswatch.test");
        mail.setJavaMailProperties(properties);
        return mail;
    }

    private static SimpleMailMessage message() {
        SimpleMailMessage message = new SimpleMailMessage();
        message.setFrom("alerts@opswatch.test");
        message.setTo("ada@example.com");
        message.setSubject("Hi");
        message.setText("Hi");
        return message;
    }

    /**
     * {@code spring.mail.properties} with the files in the order of Boot: the {@code deployed} profile over
     * application.yml, and {@code overrides} (the environment) over both.
     */
    private static Map<String, String> deployedMailProperties(Map<String, Object> overrides) throws IOException {
        YamlPropertySourceLoader loader = new YamlPropertySourceLoader();
        List<PropertySource<?>> sources = new ArrayList<>();
        sources.add(new MapPropertySource("overrides", overrides));
        sources.addAll(loader.load("deployed", new ClassPathResource("application-deployed.yml")));
        sources.addAll(loader.load("base", new ClassPathResource("application.yml")));
        return new Binder(ConfigurationPropertySources.from(sources))
                .bind("spring.mail.properties", Bindable.mapOf(String.class, String.class))
                .orElseThrow(() -> new AssertionError("No spring.mail.properties"));
    }

    /**
     * An SMTP server that offers neither STARTTLS nor AUTH, as a plain relay would. GreenMail cannot play it: it
     * advertises STARTTLS. It records the verb of each command it receives.
     */
    private static final class PlainSmtpServer implements AutoCloseable {

        private final ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
        private final List<String> commands = new CopyOnWriteArrayList<>();
        private final Thread thread = Thread.ofVirtual().start(this::serve);

        PlainSmtpServer() throws IOException {}

        int port() {
            return socket.getLocalPort();
        }

        List<String> commands() {
            return commands;
        }

        private void serve() {
            try (Socket client = socket.accept();
                    BufferedReader in = new BufferedReader(
                            new InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII));
                    Writer out = new OutputStreamWriter(client.getOutputStream(), StandardCharsets.US_ASCII)) {
                reply(out, "220 plain.test ESMTP");
                String line;
                while ((line = in.readLine()) != null) {
                    String verb = line.split(" ", 2)[0].toUpperCase(Locale.ROOT);
                    if (verb.equals("QUIT")) {
                        reply(out, "221 bye");
                        return;
                    }
                    commands.add(verb);
                    reply(out, verb.equals("EHLO") ? "250-plain.test\r\n250 8BITMIME" : "250 OK");
                }
            } catch (IOException _) {
                // The test closed the server
            }
        }

        private static void reply(Writer out, String text) throws IOException {
            out.write(text + "\r\n");
            out.flush();
        }

        @Override
        public void close() throws IOException {
            socket.close();
            try {
                thread.join(Duration.ofSeconds(5));
            } catch (InterruptedException _) {
                Thread.currentThread().interrupt();
            }
        }
    }
}
