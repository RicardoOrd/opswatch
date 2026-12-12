package io.github.ricardoord.opswatch.notification.web;

import io.github.ricardoord.opswatch.notification.application.RecipientConfirmations;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeTokens;
import io.github.ricardoord.opswatch.shared.error.InvalidFieldException;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.Objects;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Where the owner of a mailbox confirms that it wants the notices of an email channel, opts out of every email of an
 * organization, or undoes it (OW-049). Public: whoever holds the token of the email is who it was sent to, and needs no
 * account. The tokens travel in the body, never in the path, so they stay out of the access logs. The one exception is
 * the one-click opt-out of {@code List-Unsubscribe} (RFC 8058), which carries its own token in the query because a mail
 * provider calls a fixed URL: that token ({@code ouc_}) can only opt out.
 */
@RestController
@RequestMapping("/api/v1/notification-recipients")
@Tag(name = "Notification channels")
class RecipientConfirmationController {

    /** What RFC 8058 puts in the body of the one-click request. */
    private static final String ONE_CLICK_FIELD = "List-Unsubscribe";

    private static final String ONE_CLICK_VALUE = "One-Click";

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

    @PostMapping("/unsubscribe")
    @Operation(
            summary = "Opt an address out of every email of an organization",
            description = "With the `ous_` token of the footer of an email, in the body. No sign-in needed. From then"
                    + " on the organization sends nothing to the address: no notices, tests or confirmation requests,"
                    + " even if it belongs to a member. Repeating it changes nothing and answers alike. The token does not"
                    + " expire. `resubscribe` undoes it")
    @ApiResponse(responseCode = "204", description = "Opted out, now or before")
    @ApiResponse(
            responseCode = "400",
            description = "Missing token or malformed JSON (validation-error), or a token that is malformed, forged,"
                    + " of another kind, or of a confirmation that no longer exists (invalid-token)",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "More than 10 attempts in a minute from the same address, between this endpoint and"
                    + " resubscribe",
            headers =
                    @Header(
                            name = HttpHeaders.RETRY_AFTER,
                            description = "Seconds until the next attempt is allowed",
                            schema = @Schema(type = "integer")),
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    ResponseEntity<Void> unsubscribe(
            @Valid @RequestBody ConfirmRecipientRequest request, HttpServletRequest httpRequest) {
        // Bean Validation has already rejected a missing token
        confirmations.unsubscribe(
                Objects.requireNonNull(request.token()), UnsubscribeTokens.Kind.LINK, httpRequest.getRemoteAddr());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/resubscribe")
    @Operation(
            summary = "Undo the opt-out of an address",
            description = "With the same `ous_` token, in the body. No sign-in needed. An address that opted out is"
                    + " confirmed again and the channels of the organization that list it send to it. Any other address"
                    + " stays as it is and the answer is the same, so the token does not confirm an address that never"
                    + " opted out. The `ouc_` token of the one-click opt-out does not work here")
    @ApiResponse(responseCode = "204", description = "Done, or there was nothing to undo")
    @ApiResponse(
            responseCode = "400",
            description = "Missing token or malformed JSON (validation-error), or a token that is malformed, forged,"
                    + " of another kind, or of a confirmation that no longer exists (invalid-token)",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "More than 10 attempts in a minute from the same address, between this endpoint and"
                    + " unsubscribe",
            headers =
                    @Header(
                            name = HttpHeaders.RETRY_AFTER,
                            description = "Seconds until the next attempt is allowed",
                            schema = @Schema(type = "integer")),
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    ResponseEntity<Void> resubscribe(
            @Valid @RequestBody ConfirmRecipientRequest request, HttpServletRequest httpRequest) {
        // Bean Validation has already rejected a missing token
        confirmations.resubscribe(Objects.requireNonNull(request.token()), httpRequest.getRemoteAddr());
        return ResponseEntity.noContent().build();
    }

    @PostMapping(path = "/one-click-unsubscribe", consumes = MediaType.APPLICATION_FORM_URLENCODED_VALUE)
    @Operation(
            summary = "Opt an address out with one click (RFC 8058)",
            description = "The URL of the `List-Unsubscribe` header of the notices, which the mail provider calls with"
                    + " a POST of `List-Unsubscribe=One-Click` (form-urlencoded) when the reader clicks \"Unsubscribe\"."
                    + " The `ouc_` token goes in the query, because the URL is fixed; it can only opt out. A GET"
                    + " answers 405, so a preview or an antivirus that opens the URL opts nobody out. Repeating it changes"
                    + " nothing and answers alike")
    @ApiResponse(responseCode = "204", description = "Opted out, now or before")
    @ApiResponse(
            responseCode = "400",
            description = "Missing token, or the body without `List-Unsubscribe=One-Click` (validation-error), or a"
                    + " token that is malformed, forged, of another kind, or of a confirmation that no longer exists"
                    + " (invalid-token)",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "415",
            description = "Not application/x-www-form-urlencoded",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "More than 60 attempts in a minute from the same address",
            headers =
                    @Header(
                            name = HttpHeaders.RETRY_AFTER,
                            description = "Seconds until the next attempt is allowed",
                            schema = @Schema(type = "integer")),
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    ResponseEntity<Void> oneClickUnsubscribe(
            @Parameter(description = "The ouc_ token of the List-Unsubscribe URL")
                    @RequestParam(name = "token", required = false)
                    @Nullable
                    String token,
            @Parameter(description = "Must be One-Click, as RFC 8058 says")
                    @RequestParam(name = ONE_CLICK_FIELD, required = false)
                    @Nullable
                    String oneClick,
            HttpServletRequest httpRequest) {
        // Missing parameters answer like the JSON endpoints do: validation-error, whose message says nothing of tokens
        String stripped = token == null ? "" : token.strip();
        if (stripped.isEmpty()) {
            throw new InvalidFieldException("token", "not-blank", "must not be blank");
        }
        if (stripped.length() > ConfirmRecipientRequest.MAX_TOKEN_LENGTH) {
            throw new InvalidFieldException(
                    "token", "size", "size must be at most " + ConfirmRecipientRequest.MAX_TOKEN_LENGTH);
        }
        if (!ONE_CLICK_VALUE.equals(oneClick)) {
            throw new InvalidFieldException(ONE_CLICK_FIELD, "one-click", "must be " + ONE_CLICK_VALUE);
        }
        confirmations.unsubscribe(stripped, UnsubscribeTokens.Kind.ONE_CLICK, httpRequest.getRemoteAddr());
        return ResponseEntity.noContent().build();
    }
}
