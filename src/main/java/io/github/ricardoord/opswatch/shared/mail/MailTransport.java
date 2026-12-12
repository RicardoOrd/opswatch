package io.github.ricardoord.opswatch.shared.mail;

import java.util.List;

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

    /**
     * Sends each message in the same SMTP connection, so a notice for many people is one connection and one message
     * each. A message that the server did not take does not stop the others.
     *
     * <p>If the failure is not of one message (the connection, the authentication), every message fails with the
     * reason of that failure: it is not known which of them the server took, and a delivery is at least once.
     *
     * @return the result of each message, in the order of {@code messages}. The {@linkplain MailResult#failure()
     *     failure} says what went wrong with the server and never names a recipient
     */
    List<MailResult> sendEach(List<MailMessage> messages);
}
