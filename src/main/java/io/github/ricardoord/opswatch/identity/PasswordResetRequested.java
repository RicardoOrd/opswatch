package io.github.ricardoord.opswatch.identity;

import java.util.UUID;

/**
 * An active account asked to reset its password, or somebody asked for it with its email. Published in the transaction
 * of the request; {@code AccountEmailListener} issues the token and sends the email after the commit
 * (docs/architecture/events.md).
 *
 * <p>Carries only the account: the registry of events keeps a copy until the listener completes, and neither the email
 * address nor the token (which does not exist yet: the listener issues it just before sending) belong there.
 *
 * @param userId the account that gets the email with the token
 */
public record PasswordResetRequested(UUID userId) {}
