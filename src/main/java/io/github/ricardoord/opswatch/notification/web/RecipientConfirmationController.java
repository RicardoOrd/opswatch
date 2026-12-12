package io.github.ricardoord.opswatch.notification.web;

import io.github.ricardoord.opswatch.notification.application.RecipientConfirmations;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.Objects;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Where the owner of a mailbox confirms that it wants the notices of an email channel. Public: whoever holds the token
 * of the email is who it was sent to, and needs no account. The token travels in the body, never in the path, so it
 * stays out of the access logs.
 */
@RestController
@RequestMapping("/api/v1/notification-recipients")
@Tag(name = "Notification channels")
class RecipientConfirmationController {

    private final RecipientConfirmations confirmations;

    RecipientConfirmationController(RecipientConfirmations confirmations) {
        this.confirmations = confirmations;
    }

    @PostMapping("/confirm")
    @Operation(
            summary = "Confirm that an address wants the notices of a channel",
            description = "With the token of the confirmation email, in the body. No sign-in needed. The token works"
                    + " once and expires after 7 days; a newer request replaces it. Every channel of the organization"
                    + " that lists the address sends to it from then on")
    @ApiResponse(responseCode = "204", description = "Confirmed")
    @ApiResponse(
            responseCode = "400",
            description = "Missing token or malformed JSON (validation-error), or a token that is malformed, unknown,"
                    + " used, expired or replaced by a newer one (invalid-token)",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "More than 10 attempts in a minute from the same address",
            headers =
                    @Header(
                            name = HttpHeaders.RETRY_AFTER,
                            description = "Seconds until the next attempt is allowed",
                            schema = @Schema(type = "integer")),
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    ResponseEntity<Void> confirm(@Valid @RequestBody ConfirmRecipientRequest request, HttpServletRequest httpRequest) {
        // Bean Validation has already rejected a missing token
        confirmations.confirm(Objects.requireNonNull(request.token()), httpRequest.getRemoteAddr());
        return ResponseEntity.noContent().build();
    }
}
