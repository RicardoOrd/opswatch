package io.github.ricardoord.opswatch.notification.application;

import java.util.UUID;

/**
 * An address that a channel may send to now, and the confirmation it belongs to: the notice carries the opt-out token
 * worked out from that id.
 *
 * @param address normalized, in clear
 */
public record DeliverableRecipient(String address, UUID confirmationId) {

    /** Never the address: logs and error reports carry the toString of what they hold. */
    @Override
    public String toString() {
        return "DeliverableRecipient[confirmationId=" + confirmationId + "]";
    }
}
