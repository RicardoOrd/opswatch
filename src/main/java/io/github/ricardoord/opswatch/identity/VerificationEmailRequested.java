package io.github.ricardoord.opswatch.identity;

import java.util.UUID;

/**
 * An account has to receive an email with a token to verify its address: after a registration with a new email, or
 * when its owner asks for another one. Published in the transaction of the request; {@code AccountEmailListener}
 * sends after the commit (docs/architecture/events.md).
 *
 * <p>Carries only the account: the registry of events keeps a copy until the listener completes, and neither the email
 * address nor the token (which does not exist yet: the listener issues it just before sending) belong there.
 *
 * @param userId the account that has to verify its email
 */
public record VerificationEmailRequested(UUID userId) {}
