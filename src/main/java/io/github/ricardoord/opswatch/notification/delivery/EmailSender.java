package io.github.ricardoord.opswatch.notification.delivery;

import io.github.ricardoord.opswatch.notification.application.ChannelConfig;
import io.github.ricardoord.opswatch.notification.domain.ChannelType;
import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.mail.MailSendException;
import io.github.ricardoord.opswatch.shared.mail.MailTransport;
import io.github.ricardoord.opswatch.shared.mail.SmtpMailTransport;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.mail.MailException;
import org.springframework.stereotype.Component;

/**
 * Sends a notice to the recipients of an email channel: the templates of {@link EmailTemplates} through the
 * {@link MailTransport} of {@code shared.mail}, which owns the sender ({@code opswatch.mail.from}), the headers and the
 * SMTP server (T-33).
 *
 * <p>It sends to the recipients it receives, all of them: {@link DeliveryWorker} has already left out those that are not
 * deliverable.
 *
 * <p>The reason of a failure says what went wrong with the server, never which recipient: the API shows it, and the API
 * only shows the recipients masked.
 */
@Component
@ConditionalOnBooleanProperty(name = "opswatch.notification.delivery.enabled", matchIfMissing = true)
class EmailSender implements ChannelSender {

    /** The id of the delivery, the same on every attempt: a reader can tell a repeated message by it. */
    static final String DELIVERY_HEADER = "X-OpsWatch-Delivery-Id";

    private final MailTransport transport;
    private final EmailTemplates templates;

    EmailSender(MailTransport transport, EmailTemplates templates) {
        this.transport = transport;
        this.templates = templates;
    }

    @Override
    public ChannelType type() {
        return ChannelType.EMAIL;
    }

    @Override
    public void send(Notice notice, ChannelConfig config) {
        if (!(config instanceof ChannelConfig.Email email)) {
            throw new IllegalArgumentException("Not the configuration of an email channel: " + config);
        }
        EmailTemplates.EmailContent content = templates.render(notice);
        try {
            transport.send(new MailMessage(
                    email.recipients(),
                    content.subject(),
                    content.text(),
                    content.html(),
                    Map.of(DELIVERY_HEADER, notice.deliveryId().toString())));
        } catch (MailSendException ex) {
            throw new DeliveryFailedException(ex.reason(), ex);
        }
    }

    /** What went wrong, from the exceptions under the one of Spring Mail: the classification of the transport. */
    static String reasonOf(MailException failure) {
        return SmtpMailTransport.reasonOf(failure);
    }
}
