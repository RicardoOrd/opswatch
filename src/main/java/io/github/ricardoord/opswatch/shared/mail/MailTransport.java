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
     * <p>If the connection or the authentication fails, every message fails with the reason of that failure. A failure
     * to close the connection after the server took all of them is not a failure of any message: all are sent. Any other
     * failure that is of no message fails them all, because a delivery is at least once: the worst case is a duplicate.
     *
     * @return the result of each message, in the order of {@code messages}. The {@linkplain MailResult#failure()
     *     failure} says what went wrong with the server and never names a recipient
     */
    List<MailResult> sendEach(List<MailMessage> messages);
}
