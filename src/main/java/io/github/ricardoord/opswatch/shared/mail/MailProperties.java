package io.github.ricardoord.opswatch.shared.mail;

import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import java.util.Objects;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The emails the application sends (docs/devops/environments.md#correo). The SMTP server is {@code spring.mail.*}.
 *
 * @param from the sender of every email, with or without a name ({@code OpsWatch <alerts@example.com>}). Required: no
 *     default address would be accepted by a real SMTP server
 */
@ConfigurationProperties("opswatch.mail")
public record MailProperties(String from) {

    public MailProperties {
        Objects.requireNonNull(from, "opswatch.mail.from is required");
        try {
            new InternetAddress(from, true);
        } catch (AddressException ex) {
            throw new IllegalArgumentException("opswatch.mail.from is not a valid address", ex);
        }
    }

    InternetAddress fromAddress() {
        try {
            return new InternetAddress(from, true);
        } catch (AddressException ex) {
            throw new IllegalStateException("Checked on construction", ex);
        }
    }
}
