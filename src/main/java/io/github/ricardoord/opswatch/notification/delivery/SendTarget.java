package io.github.ricardoord.opswatch.notification.delivery;

import io.github.ricardoord.opswatch.notification.application.ChannelConfig;
import io.github.ricardoord.opswatch.notification.application.DeliverableRecipient;
import java.util.List;

/**
 * Where one attempt of a delivery sends, worked out by {@link DeliveryWorker} right before sending. It is not the
 * {@link ChannelConfig} of the channel, which is what is stored (sealed) and has no confirmation ids: an email channel
 * sends only to the recipients that are deliverable now, each with the confirmation its opt-out token comes from.
 */
public sealed interface SendTarget {

    /** @param recipients the deliverable recipients, in the order of the channel; never empty */
    record Email(List<DeliverableRecipient> recipients) implements SendTarget {

        public Email {
            recipients = List.copyOf(recipients);
            if (recipients.isEmpty()) {
                throw new IllegalArgumentException("An email target needs at least one recipient");
            }
        }

        /** Never the addresses. */
        @Override
        public String toString() {
            return "Email[" + recipients.size() + " recipients]";
        }
    }

    /** @param config the webhook of the channel, as it is stored */
    record Webhook(ChannelConfig.Webhook config) implements SendTarget {

        /** Never the URL nor the secret. */
        @Override
        public String toString() {
            return "Webhook[…]";
        }
    }
}
