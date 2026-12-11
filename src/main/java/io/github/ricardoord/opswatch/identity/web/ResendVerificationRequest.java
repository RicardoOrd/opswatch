package io.github.ricardoord.opswatch.identity.web;

import io.github.ricardoord.opswatch.identity.domain.User;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.jspecify.annotations.Nullable;

/**
 * Body of {@code POST /api/v1/auth/verify-email/resend}. Only the shape of the email is validated, as in the registration:
 * whether an account exists for it is never part of the answer.
 */
public record ResendVerificationRequest(
        @NotBlank
        @Size(max = User.EMAIL_MAX_LENGTH)
        @Email(regexp = User.EMAIL_CHARACTERS_PATTERN, message = "must be a valid email address in ASCII")
        @Nullable
        String email) {

    public ResendVerificationRequest {
        email = email == null ? null : email.strip();
    }
}
