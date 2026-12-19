package io.github.ricardoord.opswatch.identity.security;

import jakarta.servlet.DispatcherType;
import java.time.Clock;
import java.util.List;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.header.writers.CrossOriginResourcePolicyHeaderWriter.CrossOriginResourcePolicy;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.ShallowEtagHeaderFilter;
import org.springframework.web.servlet.HandlerExceptionResolver;

/**
 * Deny by default: every request needs authentication except an explicit public list. See
 * docs/security/security-architecture.md.
 *
 * <p>Authentication is a Bearer access token validated by Spring Security's Resource Server with the decoder of
 * {@link JwtConfiguration}. A missing or invalid token gets {@code 401} in Problem Details format.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties({CorsProperties.class, RefreshTokenProperties.class, RateLimitProperties.class})
public class SecurityConfiguration {

    static final String API_CSP = "default-src 'none'; frame-ancestors 'none'";
    static final String[] API_DOCS = {"/v3/api-docs", "/v3/api-docs/**", "/swagger-ui.html", "/swagger-ui/**"};

    /**
     * OpenAPI and Swagger UI. A separate chain because Swagger UI needs scripts and styles that the strict API
     * Content-Security-Policy forbids. Production disables springdoc entirely (application-production.yml).
     */
    @Bean
    @Order(1)
    SecurityFilterChain apiDocsSecurityFilterChain(HttpSecurity http) throws Exception {
        http.securityMatcher(API_DOCS)
                .authorizeHttpRequests(auth -> auth.anyRequest().permitAll())
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .headers(headers -> headers.referrerPolicy(referrer -> referrer.policy(ReferrerPolicy.NO_REFERRER))
                        .crossOriginResourcePolicy(corp -> corp.policy(CrossOriginResourcePolicy.SAME_ORIGIN)));
        return http.build();
    }

    /**
     * The web interface (OW-051, ADR-014): the single-page application served from the jar. It takes the {@code GET}
     * and {@code HEAD} requests that are not for a reserved prefix (the API, the actuator, the documentation,
     * {@code /error}); every other request still reaches the API chain and is denied by default. Everything it serves is
     * public: the application is code, and its data comes from the API with its own token.
     *
     * <p>No Content-Security-Policy is configured here: {@link SpaFilter} sets the one of {@code index.html}, whose
     * nonce is different on every response. The other security headers are the ones of the API.
     */
    @Bean
    @Order(2)
    SecurityFilterChain uiSecurityFilterChain(HttpSecurity http) throws Exception {
        http.securityMatcher(new SpaRoutes())
                .authorizeHttpRequests(auth -> auth.anyRequest().permitAll())
                .addFilterAfter(new SpaFilter(), AuthorizationFilter.class)
                // Static files without a hash are revalidated (no-cache), and the jar's entries all carry the same
                // date (reproducible build), so Last-Modified cannot tell two releases apart: the validator is an ETag
                // of the content. After SpaFilter, so it only wraps what reaches the resource handler and never
                // index.html (no-store, never eligible for an ETag)
                .addFilterAfter(new ShallowEtagHeaderFilter(), SpaFilter.class)
                // CSRF stays on as defense in depth. This chain only sees GET and HEAD, which CSRF does not guard, and
                // it is stateless: the deferred token never creates a session or a cookie (UiSecurityIT)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .headers(headers -> headers.referrerPolicy(referrer -> referrer.policy(ReferrerPolicy.NO_REFERRER))
                        .crossOriginResourcePolicy(corp -> corp.policy(CrossOriginResourcePolicy.SAME_ORIGIN))
                        .frameOptions(frame -> frame.deny()));
        return http.build();
    }

    @Bean
    @Order(3)
    SecurityFilterChain apiSecurityFilterChain(
            HttpSecurity http,
            AuthenticationEntryPoint entryPoint,
            AccessDeniedHandler accessDeniedHandler,
            RateLimitProperties rateLimits,
            Clock clock,
            @Qualifier("handlerExceptionResolver") HandlerExceptionResolver resolver)
            throws Exception {
        http.authorizeHttpRequests(auth -> auth
                        // Error dispatches render Problem Details for errors raised before the controller
                        .dispatcherTypeMatchers(DispatcherType.ERROR)
                        .permitAll()
                        // Only health, info and prometheus are exposed, on the management port (8081), which is never
                        // published: Prometheus reaches it through the internal network
                        .requestMatchers("/actuator/**")
                        .permitAll()
                        .requestMatchers("/api/v1/auth/**")
                        .permitAll()
                        // Whoever holds the token of a confirmation email confirms its address, with no account
                        .requestMatchers(HttpMethod.POST, "/api/v1/notification-recipients/confirm")
                        .permitAll()
                        // The same for the opt-out of a recipient (OW-049): the token of the footer opts out and undoes
                        // it
                        .requestMatchers(
                                HttpMethod.POST,
                                "/api/v1/notification-recipients/unsubscribe",
                                "/api/v1/notification-recipients/resubscribe")
                        .permitAll()
                        // The one-click opt-out (RFC 8058) is a POST made by the mail provider, but the method is left
                        // open on purpose: a GET (an antivirus or a preview opening the URL) must reach MVC and get its
                        // 405 Problem Details instead of the 401 of an unauthenticated request. Nothing else is mapped
                        // on this path, and only the POST with List-Unsubscribe=One-Click opts anyone out
                        .requestMatchers("/api/v1/notification-recipients/one-click-unsubscribe")
                        .permitAll()
                        .anyRequest()
                        .authenticated())
                // Rejected tokens go through the same entry point, so they also get Problem Details
                .oauth2ResourceServer(
                        oauth2 -> oauth2.jwt(Customizer.withDefaults()).authenticationEntryPoint(entryPoint))
                // The general limit of the API (OW-041): right after the token is authenticated, and in the chain, not
                // as a Filter bean
                .addFilterAfter(
                        new ApiRateLimitFilter(rateLimits.apiPerUser(), clock, resolver),
                        BearerTokenAuthenticationFilter.class)
                // The API authenticates with a Bearer token that browsers never attach on their own, so CSRF does
                // not apply. The only cookie (the refresh token, OW-014) is protected with SameSite=Strict and an
                // Origin check on its two endpoints.
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .exceptionHandling(exceptions ->
                        exceptions.authenticationEntryPoint(entryPoint).accessDeniedHandler(accessDeniedHandler))
                .headers(headers -> headers.contentSecurityPolicy(csp -> csp.policyDirectives(API_CSP))
                        .referrerPolicy(referrer -> referrer.policy(ReferrerPolicy.NO_REFERRER))
                        // The frontend is served from the same site as the API (ADR-004), so no other origin needs to
                        // load these responses as a subresource. Navigation and CORS requests are not affected
                        .crossOriginResourcePolicy(corp -> corp.policy(CrossOriginResourcePolicy.SAME_ORIGIN))
                        .frameOptions(frame -> frame.deny()));
        return http.build();
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(CorsProperties properties) {
        var source = new UrlBasedCorsConfigurationSource();
        if (properties.allowedOrigins().isEmpty()) {
            return source; // no CORS configuration: cross-origin browser requests are rejected
        }
        var configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(properties.allowedOrigins());
        configuration.setAllowedMethods(List.of("GET", "POST", "PATCH", "DELETE"));
        configuration.setAllowedHeaders(
                List.of(HttpHeaders.AUTHORIZATION, HttpHeaders.CONTENT_TYPE, HttpHeaders.IF_MATCH, "X-Request-Id"));
        configuration.setExposedHeaders(
                List.of(HttpHeaders.ETAG, HttpHeaders.LOCATION, HttpHeaders.RETRY_AFTER, "X-Request-Id"));
        // Lets a listed origin send the refresh token cookie; only ever combined with an explicit origin list
        configuration.setAllowCredentials(true);
        source.registerCorsConfiguration("/api/**", configuration);
        return source;
    }
}
