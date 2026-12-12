package io.github.ricardoord.opswatch.organization.web;

import io.github.ricardoord.opswatch.organization.application.InvitationService;
import io.github.ricardoord.opswatch.organization.application.InvitationView;
import io.github.ricardoord.opswatch.shared.security.CurrentUser;
import io.github.ricardoord.opswatch.shared.web.OpenApiConfiguration;
import io.github.ricardoord.opswatch.shared.web.PageQuery;
import io.github.ricardoord.opswatch.shared.web.PageResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.enums.ParameterIn;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.domain.Sort;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Invitations to an organization: created and listed under it, read, resent and revoked by their own id, and accepted
 * by whoever they were sent to. The token travels in the body, never in the path, so it stays out of the access logs.
 * Someone who is not a member of the organization gets {@code 404} for any invitation of it.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Invitations")
@SecurityRequirement(name = OpenApiConfiguration.BEARER)
@ApiResponse(
        responseCode = "401",
        description = "Missing, invalid or expired access token",
        content =
                @Content(
                        mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                        schema = @Schema(implementation = ProblemDetail.class)))
class InvitationController {

    static final Set<String> SORTABLE = Set.of("createdAt", "expiresAt", "email");
    private static final Sort DEFAULT_SORT = Sort.by("createdAt");

    private final InvitationService invitations;

    InvitationController(InvitationService invitations) {
        this.invitations = invitations;
    }

    @PostMapping("/organizations/{orgId}/invitations")
    @Operation(
            summary = "Invite someone to the organization",
            description = "By email, whether or not it has an account: the answer is the same. MEMBER and VIEWER need "
                    + "MEMBER_MANAGE_BASIC; ADMIN and OWNER, MEMBER_MANAGE_PRIVILEGED. The email with the token goes "
                    + "out after the response")
    @ApiResponse(responseCode = "201", description = "Created, without its token. Location points to the invitation")
    @ApiResponse(
            responseCode = "400",
            description = "Invalid email or role, or unknown properties",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "403",
            description = "The caller's role cannot give that role",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "The organization does not exist, is deleted or the caller is not a member",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The email belongs to a member, or already has a pending invitation (resend or revoke it)",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "422",
            description = "The members and the pending invitations fill the organization (50)",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "The caller or the organization sent too many invitations; see Retry-After",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    ResponseEntity<InvitationResponse> create(
            CurrentUser user, @PathVariable UUID orgId, @Valid @RequestBody CreateInvitationRequest request) {
        // Bean Validation has already rejected null fields
        InvitationView created = invitations.create(
                user.id(), orgId, Objects.requireNonNull(request.email()), Objects.requireNonNull(request.role()));
        return ResponseEntity.created(
                        URI.create("/api/v1/invitations/" + created.invitation().id()))
                .body(InvitationResponse.from(created));
    }

    @GetMapping("/organizations/{orgId}/invitations")
    @Operation(
            summary = "The pending invitations of an organization",
            description = "Needs MEMBER_MANAGE_BASIC. Includes the expired ones, with their status")
    @Parameter(
            in = ParameterIn.QUERY,
            name = "page",
            description = "From 0",
            schema = @Schema(type = "integer", defaultValue = "0", minimum = "0"))
    @Parameter(
            in = ParameterIn.QUERY,
            name = "size",
            description = "From 1 to 100",
            schema = @Schema(type = "integer", defaultValue = "20", minimum = "1", maximum = "100"))
    @Parameter(
            in = ParameterIn.QUERY,
            name = "sort",
            description = "createdAt, expiresAt or email, with ,asc or ,desc. By createdAt if absent",
            schema = @Schema(type = "string", example = "createdAt,desc"))
    @ApiResponse(responseCode = "200", description = "A page of invitations")
    @ApiResponse(
            responseCode = "400",
            description = "page, size or sort not allowed",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "403",
            description = "The caller's role cannot manage members",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description = "The organization does not exist, is deleted or the caller is not a member",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    PageResponse<InvitationResponse> list(CurrentUser user, @PathVariable UUID orgId, PageQuery page) {
        return PageResponse.from(
                invitations.list(user.id(), orgId, page.toPageable(SORTABLE, DEFAULT_SORT)), InvitationResponse::from);
    }

    @GetMapping("/invitations/{invitationId}")
    @Operation(
            summary = "An invitation",
            description = "Pending or expired. Needs the permission to manage its role, as creating it did")
    @ApiResponse(responseCode = "200", description = "The invitation, without its token")
    @ApiResponse(
            responseCode = "403",
            description = "The caller's role cannot manage the invitation's role",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description =
                    "It does not exist, was accepted or revoked, or the caller is not a member of its organization",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    InvitationResponse get(CurrentUser user, @PathVariable UUID invitationId) {
        return InvitationResponse.from(invitations.get(user.id(), invitationId));
    }

    @PostMapping("/invitations/{invitationId}/resend")
    @Operation(
            summary = "Resend an invitation",
            description = "Starts a new expiry and sends a new token; the one of the earlier email stops working at "
                    + "once. Needs the permission to manage the invitation's role")
    @ApiResponse(responseCode = "202", description = "Accepted: the email goes out after the response")
    @ApiResponse(
            responseCode = "403",
            description = "The caller's role cannot manage the invitation's role",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description =
                    "It does not exist, was accepted or revoked, or the caller is not a member of its organization",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "422",
            description = "The invitation had expired and the members and the pending invitations fill the "
                    + "organization (50)",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "429",
            description = "The caller or the organization sent too many invitations; see Retry-After",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    ResponseEntity<Void> resend(CurrentUser user, @PathVariable UUID invitationId) {
        invitations.resend(user.id(), invitationId);
        return ResponseEntity.accepted().build();
    }

    @DeleteMapping("/invitations/{invitationId}")
    @Operation(
            summary = "Revoke an invitation",
            description =
                    "Pending or expired. Its token stops working at once. Needs the permission to manage its role")
    @ApiResponse(responseCode = "204", description = "Revoked")
    @ApiResponse(
            responseCode = "403",
            description = "The caller's role cannot manage the invitation's role",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "404",
            description =
                    "It does not exist, was accepted or revoked, or the caller is not a member of its organization",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    ResponseEntity<Void> revoke(CurrentUser user, @PathVariable UUID invitationId) {
        invitations.revoke(user.id(), invitationId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/invitations/accept")
    @Operation(
            summary = "Accept an invitation",
            description = "With the token of the email, in the body. The caller's email must be verified and the one "
                    + "invited; any other case, like a token that is unknown, expired, revoked or used, answers "
                    + "invalid-token")
    @ApiResponse(responseCode = "200", description = "The membership the invitation created")
    @ApiResponse(
            responseCode = "400",
            description = "Missing token (validation-error), or a token that cannot be used (invalid-token)",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "409",
            description = "The caller is already a member of the organization",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(
            responseCode = "422",
            description = "The organization has the most members allowed (50)",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    AcceptedInvitationResponse accept(CurrentUser user, @Valid @RequestBody AcceptInvitationRequest request) {
        // Bean Validation has already rejected a null token
        return AcceptedInvitationResponse.from(invitations.accept(user.id(), Objects.requireNonNull(request.token())));
    }
}
