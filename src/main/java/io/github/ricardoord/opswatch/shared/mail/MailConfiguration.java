package io.github.ricardoord.opswatch.shared.mail;

import java.time.Clock;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.mail.javamail.JavaMailSender;

/**
 * The {@link MailTransport} of every instance, with no condition: the registration sends emails whether or not the
 * worker of notifications runs. The server is {@code spring.mail.*} and the sender {@code opswatch.mail.from}, both
 * required in every environment.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(MailProperties.class)
class MailConfiguration {

    @Bean
    MailTransport mailTransport(ObjectProvider<JavaMailSender> mail, MailProperties properties, Clock clock) {
        // Spring Boot creates the sender only with spring.mail.host: without it, say what is missing
        JavaMailSender sender = mail.getIfAvailable(() -> {
            throw new IllegalStateException("spring.mail.host is required: every instance sends emails");
        });
        return new SmtpMailTransport(sender, properties, clock);
    }
}
