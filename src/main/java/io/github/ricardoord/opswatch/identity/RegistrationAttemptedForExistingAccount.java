package io.github.ricardoord.opswatch.identity;

import java.util.UUID;

/**
 * Someone tried to register with the email of an existing account. Published in the registration transaction, at most
 * once per account and hour; {@code AccountEmailListener} warns the owner after the commit (docs/architecture/events.md).
 *
 * <p>Carries only the account, so the registry of events keeps no email address.
 *
 * @param userId the account whose email was used
 */
public record RegistrationAttemptedForExistingAccount(UUID userId) {}
