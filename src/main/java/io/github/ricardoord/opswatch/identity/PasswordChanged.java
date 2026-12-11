package io.github.ricardoord.opswatch.identity;

import java.util.UUID;

/**
 * The password of an account changed, by a reset or by its owner from {@code POST /api/v1/me/password}. Published in
 * the transaction of the change; {@code AccountEmailListener} warns the owner after the commit, so that somebody who
 * did not do it knows (docs/architecture/events.md).
 *
 * <p>Carries only the account, so the registry of events keeps no email address, and never the password.
 *
 * @param userId the account whose password changed
 */
public record PasswordChanged(UUID userId) {}
