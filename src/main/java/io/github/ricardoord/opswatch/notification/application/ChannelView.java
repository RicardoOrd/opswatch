package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.notification.domain.NotificationChannel;
import java.util.Set;

/**
 * A channel with its configuration in clear, for the web layer, which masks it.
 *
 * @param showSecret true only in the response that creates the channel or rotates its secret: the only times the
 *     signing secret leaves
 * @param deliverable the recipients of an email channel that a notice may go to now: confirmed, or a member of the
 *     organization with a verified email, and not opted out. Empty for a webhook
 * @param optedOut the recipients that opted out of the organization (OW-049), a member's included. Empty for a webhook
 */
public record ChannelView(
        NotificationChannel channel,
        ChannelConfig config,
        boolean showSecret,
        Set<String> deliverable,
        Set<String> optedOut) {

    public ChannelView {
        deliverable = Set.copyOf(deliverable);
        optedOut = Set.copyOf(optedOut);
    }
}
