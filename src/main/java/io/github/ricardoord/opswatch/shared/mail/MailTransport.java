package io.github.ricardoord.opswatch.shared.mail;

/**
 * Sends an email through the SMTP server of {@code spring.mail.*}. Present in every instance: the modules that write
 * emails (the account emails of {@code identity}, the notices of {@code notification}) keep their templates and send
 * them here. Each call is one attempt, with no retry of its own: the caller decides what a failure means.
 */
public interface MailTransport {

    /**
     * Sends one message, multipart in text and in HTML when it has both, from {@code opswatch.mail.from}.
     *
     * @throws MailSendException if the server did not take it. The {@linkplain MailSendException#reason() reason} says
     *     what went wrong with the server and never names a recipient
     */
    void send(MailMessage message);
}
