package io.github.ricardoord.opswatch.shared.mail;

import org.jspecify.annotations.Nullable;

/**
 * The SMTP server, or the way to it, did not take a message.
 *
 * <p>The cause is the exception of Spring Mail and can name recipients: it is for the logs of the operator, never for
 * an API response. The {@link #reason()} is safe to show and to store.
 */
public final class MailSendException extends RuntimeException {

    /**
     * @param reason what went wrong with the server: never a recipient, an address or anything of the configuration
     */
    public MailSendException(String reason, @Nullable Throwable cause) {
        super(reason, cause);
    }

    public String reason() {
        return getMessage();
    }
}
