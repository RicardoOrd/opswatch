package io.github.ricardoord.opswatch.shared.web;

import io.github.ricardoord.opswatch.shared.security.CurrentUser;
import io.swagger.v3.oas.annotations.enums.SecuritySchemeType;
import io.swagger.v3.oas.annotations.security.SecurityScheme;
import org.springdoc.core.utils.SpringDocUtils;
import org.springframework.context.annotation.Configuration;

/**
 * API-wide OpenAPI settings. Endpoints that need an access token declare {@code @SecurityRequirement(name = BEARER)},
 * so Swagger UI can send it.
 */
@Configuration(proxyBeanMethods = false)
@SecurityScheme(
        name = OpenApiConfiguration.BEARER,
        type = SecuritySchemeType.HTTP,
        scheme = "bearer",
        bearerFormat = "JWT")
public class OpenApiConfiguration {

    public static final String BEARER = "bearer-jwt";

    static {
        // Resolved from the token, not sent by the client: it must not appear as a request parameter
        SpringDocUtils.getConfig().addRequestWrapperToIgnore(CurrentUser.class);
        // Read from page, size and sort by PageQueryArgumentResolver; each list documents those three itself
        SpringDocUtils.getConfig().addRequestWrapperToIgnore(PageQuery.class);
        // Read from limit and cursor by CursorQueryArgumentResolver; each list documents those two itself
        SpringDocUtils.getConfig().addRequestWrapperToIgnore(CursorQuery.class);
        // The same two, with the id of the row in the cursor, read by KeysetQueryArgumentResolver
        SpringDocUtils.getConfig().addRequestWrapperToIgnore(KeysetQuery.class);
    }
}
