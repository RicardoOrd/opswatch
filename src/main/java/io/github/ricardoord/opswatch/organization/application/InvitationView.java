package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.organization.domain.Invitation;
import io.github.ricardoord.opswatch.organization.domain.InvitationStatus;

/** An invitation with its status at the moment it was read ({@code PENDING} or {@code EXPIRED} for the API). */
public record InvitationView(Invitation invitation, InvitationStatus status) {}
