package io.github.ricardoord.opswatch.organization.web;

import io.github.ricardoord.opswatch.organization.Role;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.jspecify.annotations.Nullable;

/**
 * Body of {@code POST /api/v1/organizations/{orgId}/invitations}. The email gets the same checks as at registration
 * (ASCII, 254 characters at most): an invitation sends an email to it, whether or not it has an account.
 */
public record CreateInvitationRequest(
        @NotBlank
        @Size(max = EMAIL_MAX_LENGTH)
        @Email(regexp = EMAIL_CHARACTERS_PATTERN, message = "must be a valid email address in ASCII")
        @Nullable
        String email,

        @NotNull @Nullable Role role) {

    /** The same as {@code User.EMAIL_MAX_LENGTH}, which belongs to another module. */
    static final int EMAIL_MAX_LENGTH = 254;

    /** The same as {@code User.EMAIL_CHARACTERS_PATTERN}: printable ASCII. */
    static final String EMAIL_CHARACTERS_PATTERN = "[\\x21-\\x7E]+";

    /** Surrounding spaces are a typing slip, not part of the value. */
    public CreateInvitationRequest {
        email = email == null ? null : email.strip();
    }
}
