package io.github.ricardoord.opswatch.identity.web;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.jspecify.annotations.Nullable;

/**
 * Body of {@code POST /api/v1/auth/verify-email}. Only the shape is validated: whether the token works is always
 * answered with the same {@code 400 invalid-token}. The size limit only keeps huge bodies away from the lookup.
 */
public record VerifyEmailRequest(
        @NotBlank @Size(max = MAX_TOKEN_LENGTH) @Nullable String token) {

    static final int MAX_TOKEN_LENGTH = 256;

    public VerifyEmailRequest {
        token = token == null ? null : token.strip();
    }

    /** Never includes the token: requests end up in logs and error reports. */
    @Override
    public String toString() {
        return "VerifyEmailRequest[token=<redacted>]";
    }
}
