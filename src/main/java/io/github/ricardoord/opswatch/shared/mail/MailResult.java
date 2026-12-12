package io.github.ricardoord.opswatch.shared.mail;

import java.util.Objects;
import org.jspecify.annotations.Nullable;

/**
 * What became of one message of {@link MailTransport#sendEach}: taken by the SMTP server, or not, with the reason.
 *
 * @param failure null when the server took the message; otherwise what went wrong with the server, which never names a
 *     recipient, an address or anything of the configuration
 */
public record MailResult(@Nullable String failure) {

    private static final MailResult SENT = new MailResult(null);

    public static MailResult sent() {
        return SENT;
    }

    public static MailResult failed(String reason) {
        return new MailResult(Objects.requireNonNull(reason, "reason"));
    }

    public boolean isSent() {
        return failure == null;
    }
}
