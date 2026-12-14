package io.github.ricardoord.opswatch.audit.web;

import io.github.ricardoord.opswatch.audit.application.AuditLogQueries;
import io.github.ricardoord.opswatch.shared.security.CurrentUser;
import io.github.ricardoord.opswatch.shared.web.CursorPage;
import io.github.ricardoord.opswatch.shared.web.KeysetQuery;
import io.github.ricardoord.opswatch.shared.web.OpenApiConfiguration;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.enums.ParameterIn;
import io.swagger.v3.oas.annotations.media.ArraySchema;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The audit log of an organization (docs/api/endpoints-v1.md), read only: nothing through the API writes or deletes
 * entries. Someone who is not a member of the organization gets {@code 404}.
 */
@RestController
@RequestMapping("/api/v1/organizations/{orgId}/audit-log")
@Tag(name = "Audit log")
@SecurityRequirement(name = OpenApiConfiguration.BEARER)
@ApiResponse(
        responseCode = "401",
        description = "Missing, invalid or expired access token",
        content =
                @Content(
                        mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                        schema = @Schema(implementation = ProblemDetail.class)))
@ApiResponse(
        responseCode = "403",
        description = "The caller is a member of the organization without AUDIT_READ",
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
class AuditLogController {

    private final AuditLogQueries queries;

    AuditLogController(AuditLogQueries queries) {
        this.queries = queries;
    }

    @GetMapping
    @Operation(
            summary = "The audit log of an organization",
            description = "Needs AUDIT_READ (OWNER and ADMIN). Newest first, by cursor: pass the nextCursor of a page"
                    + " to get the next one. Entries are kept 365 days")
    @Parameter(
            in = ParameterIn.QUERY,
            name = "action",
            description = "Only these actions, as named in the catalog; repeat the parameter for several",
            array = @ArraySchema(schema = @Schema(type = "string", example = "member.role_changed")))
    @Parameter(
            in = ParameterIn.QUERY,
            name = "actorId",
            description = "Only what this user did",
            schema = @Schema(type = "string", format = "uuid"))
    @Parameter(
            in = ParameterIn.QUERY,
            name = "from",
            description = "Only the entries at or after this instant (ISO-8601)",
            schema = @Schema(type = "string", format = "date-time"))
    @Parameter(
            in = ParameterIn.QUERY,
            name = "to",
            description = "Only the entries before this instant (ISO-8601)",
            schema = @Schema(type = "string", format = "date-time"))
    @Parameter(
            in = ParameterIn.QUERY,
            name = "limit",
            description = "From 1 to 200",
            schema = @Schema(type = "integer", defaultValue = "50", minimum = "1", maximum = "200"))
    @Parameter(
            in = ParameterIn.QUERY,
            name = "cursor",
            description = "The nextCursor of the previous page, as it came",
            schema = @Schema(type = "string"))
    @ApiResponse(responseCode = "200", description = "A page of entries, and the cursor of the next one if any")
    @ApiResponse(
            responseCode = "400",
            description = "action outside the catalog, actorId that is not a UUID, from or to not an instant or outside"
                    + " years 1 to 9999, from not before to, or limit or cursor not allowed",
            content =
                    @Content(
                            mediaType = MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                            schema = @Schema(implementation = ProblemDetail.class)))
    CursorPage<AuditLogEntryResponse> entries(
            CurrentUser user,
            @PathVariable UUID orgId,
            @Parameter(hidden = true) @RequestParam(required = false) @Nullable List<String> action,
            @Parameter(hidden = true) @RequestParam(required = false) @Nullable String actorId,
            @Parameter(hidden = true) @RequestParam(required = false) @Nullable Instant from,
            @Parameter(hidden = true) @RequestParam(required = false) @Nullable Instant to,
            KeysetQuery page) {
        return queries.entriesOf(user.id(), orgId, action == null ? List.of() : action, actorId, from, to, page)
                .map(AuditLogEntryResponse::from);
    }
}
