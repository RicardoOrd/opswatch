package io.github.ricardoord.opswatch.organization;

import java.util.UUID;

/**
 * An invitation was created or resent, and its email has to go out. Published in the transaction that did it and
 * handled after the commit. It carries the id only: the token does not exist yet, the listener makes it when it
 * sends, and it would stay in {@code event_publication} if it travelled here. See docs/architecture/events.md.
 */
public record InvitationEmailRequested(UUID invitationId) {}
