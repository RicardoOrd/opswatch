package io.github.ricardoord.opswatch.identity.web;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.jspecify.annotations.Nullable;

/**
 * Body of {@code POST /api/v1/auth/password-reset/confirm}. The token is only checked for shape, like at
 * {@code verify-email}: whether it works is always answered with the same {@code 400 invalid-token}. The new password
 * follows the policy of the registration and is kept exactly as sent.
 */
public record ConfirmPasswordResetRequest(
        @NotBlank @Size(max = MAX_TOKEN_LENGTH) @Nullable String token,
        @NotNull @PasswordPolicy @Nullable String newPassword) {

    static final int MAX_TOKEN_LENGTH = 256;

    public ConfirmPasswordResetRequest {
        token = token == null ? null : token.strip();
    }

    /** Never includes the token or the password: requests end up in logs and error reports. */
    @Override
    public String toString() {
        return "ConfirmPasswordResetRequest[token=<redacted>, newPassword=<redacted>]";
    }
}
