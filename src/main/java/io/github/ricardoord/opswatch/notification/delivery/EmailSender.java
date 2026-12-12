package io.github.ricardoord.opswatch.notification.delivery;

import io.github.ricardoord.opswatch.notification.application.DeliverableRecipient;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeLinks;
import io.github.ricardoord.opswatch.notification.domain.ChannelType;
import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.mail.MailResult;
import io.github.ricardoord.opswatch.shared.mail.MailTransport;
import io.github.ricardoord.opswatch.shared.mail.SmtpMailTransport;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.stereotype.Component;

/**
 * Sends a notice to the recipients of an email channel: the templates of {@link EmailTemplates} through the
 * {@link MailTransport} of {@code shared.mail}, which owns the sender ({@code opswatch.mail.from}), the headers and the
 * SMTP server (T-33).
 *
 * <p>One message per recipient, in a single SMTP connection (OW-049): each has one address in {@code To}, so nobody sees
 * the others, and its own opt-out footer and {@code List-Unsubscribe} headers ({@link UnsubscribeLinks}).
 *
 * <p>It sends to the recipients it receives, all of them: {@link DeliveryWorker} has already left out those that are not
 * deliverable. The attempt succeeds if the server takes at least one message: the others are logged, with how many and
 * why, and not retried, because a retry would send again to those that already got it. If it takes none, the attempt
 * fails and the retry sends to everyone.
 *
 * <p>The reason of a failure says what went wrong with the server, never which recipient: the API shows it, and the API
 * only shows the recipients masked. No log names an address or carries a token either.
 */
@Component
@ConditionalOnBooleanProperty(name = "opswatch.notification.delivery.enabled", matchIfMissing = true)
class EmailSender implements ChannelSender {

    /** The id of the delivery, the same on every attempt: a reader can tell a repeated message by it. */
    static final String DELIVERY_HEADER = "X-OpsWatch-Delivery-Id";

    private static final Logger log = LoggerFactory.getLogger(EmailSender.class);

    private final MailTransport transport;
    private final EmailTemplates templates;
    private final UnsubscribeLinks unsubscribe;

    EmailSender(MailTransport transport, EmailTemplates templates, UnsubscribeLinks unsubscribe) {
        this.transport = transport;
        this.templates = templates;
        this.unsubscribe = unsubscribe;
    }

    @Override
    public ChannelType type() {
        return ChannelType.EMAIL;
    }

    @Override
    public void send(Notice notice, SendTarget target) {
        if (!(target instanceof SendTarget.Email email)) {
            throw new IllegalArgumentException("Not the target of an email channel: " + target);
        }
        List<MailMessage> messages = email.recipients().stream()
                .map(recipient -> messageTo(notice, recipient))
                .toList();
        List<MailResult> results = transport.sendEach(messages);
        if (results.size() != messages.size()) {
            throw new IllegalStateException(
                    "The transport answered " + results.size() + " results for " + messages.size() + " messages");
        }
        List<String> failures = results.stream()
                .map(MailResult::failure)
                .filter(Objects::nonNull)
                .toList();
        if (failures.size() == results.size()) {
            throw new DeliveryFailedException(failures.getFirst(), null);
        }
        if (!failures.isEmpty()) {
            log.atWarn()
                    .addKeyValue("delivery.id", notice.deliveryId())
                    .log(
                            "Delivery {} reached {} of {} recipients; the first failure: {}",
                            notice.deliveryId(),
                            results.size() - failures.size(),
                            results.size(),
                            failures.getFirst());
        }
    }

    private MailMessage messageTo(Notice notice, DeliverableRecipient recipient) {
        EmailTemplates.EmailContent content = templates.render(notice, unsubscribe.footer(recipient.confirmationId()));
        Map<String, String> headers = new HashMap<>(unsubscribe.headers(recipient.confirmationId()));
        headers.put(DELIVERY_HEADER, notice.deliveryId().toString());
        return new MailMessage(
                List.of(recipient.address()), content.subject(), content.text(), content.html(), headers);
    }

    /** What went wrong, from the exceptions under the one of Spring Mail: the classification of the transport. */
    static String reasonOf(Throwable failure) {
        return SmtpMailTransport.reasonOf(failure);
    }
}
