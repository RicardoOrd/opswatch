package io.github.ricardoord.opswatch.identity.security;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.aUser;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * The web interface (OW-051) against the real security configuration: the CSP with a nonce per request on
 * {@code index.html}, the cache policy of the static files and the prefixes that never fall back to HTML. The files are
 * stand-ins from {@code src/test/resources/static}, so the tests do not depend on the Angular build.
 */
@IntegrationTest
class UiSecurityIT {

    private static final Pattern NONCE_IN_CSP = Pattern.compile("style-src 'self' 'nonce-([^']+)'");
    // The Angular build copies the nonce of <app-root> to its scripts and styles: four places, the attribute in
    // lowercase
    private static final Pattern NONCE_IN_BODY = Pattern.compile("nonce=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE);

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private UserRepository users;

    @Autowired
    private AccessTokenIssuer issuer;

    @ParameterizedTest
    @ValueSource(strings = {"/", "/monitors/x", "/notification-recipients/confirm", "/index.html"})
    void routesOfTheInterfaceGetIndexWithCspNonceAndNoStore(String path) {
        MvcTestResult result = mvc.get().uri(path).exchange();

        assertThat(result).hasStatus(200).hasContentTypeCompatibleWith(MediaType.TEXT_HTML);
        String nonce = nonceOf(result);
        String body = body(result);
        assertThat(body).doesNotContain("__CSP_NONCE__");
        assertThat(noncesIn(body)).hasSize(4).containsOnly(nonce);
        assertThat(result.getResponse().getHeader("Content-Security-Policy"))
                .isEqualTo("default-src 'self'; script-src 'self'; style-src 'self' 'nonce-" + nonce + "'; "
                        + "img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; "
                        + "base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
        assertThat(result).headers().hasValue(HttpHeaders.CACHE_CONTROL, "no-store");
    }

    @Test
    void indexCarriesTheSecurityHeadersOfTheApi() {
        MvcTestResult result = mvc.get().uri("/").exchange();

        assertThat(result).headers().hasValue("X-Content-Type-Options", "nosniff");
        assertThat(result).headers().hasValue("X-Frame-Options", "DENY");
        assertThat(result).headers().hasValue("Referrer-Policy", "no-referrer");
        assertThat(result).headers().hasValue("Cross-Origin-Resource-Policy", "same-origin");
    }

    @Test
    void theNonceInTheBodyIsTheOneInTheHeader() {
        MvcTestResult result = mvc.get().uri("/").exchange();

        String body = body(result);
        assertThat(body).contains("<app-root ngcspnonce=\"" + nonceOf(result) + "\">");
        assertThat(noncesIn(body)).hasSize(4).containsOnly(nonceOf(result));
    }

    @Test
    void eachRequestGetsANewNonceOfSixteenRandomBytes() {
        String first = nonceOf(mvc.get().uri("/").exchange());
        String second = nonceOf(mvc.get().uri("/").exchange());
        String deepLink = nonceOf(mvc.get().uri("/monitors/x").exchange());

        assertThat(first).isNotEqualTo(second).isNotEqualTo(deepLink);
        assertThat(Base64.getDecoder().decode(first)).hasSize(16);
    }

    @Test
    void headAnswersLikeGetWithoutBody() {
        MvcTestResult result = mvc.head().uri("/").exchange();

        assertThat(result).hasStatus(200).hasContentTypeCompatibleWith(MediaType.TEXT_HTML);
        assertThat(result.getResponse().getHeader("Content-Security-Policy")).contains("'nonce-");
        assertThat(result).headers().hasValue(HttpHeaders.CACHE_CONTROL, "no-store");
        assertThat(body(result)).isEmpty();
    }

    @Test
    void filesWithAHashAreCachedForAYear() {
        MvcTestResult result = mvc.get().uri("/main-ABCD1234.js").exchange();

        assertThat(result).hasStatus(200);
        assertThat(result).headers().hasValue(HttpHeaders.CACHE_CONTROL, "public, max-age=31536000, immutable");
        assertThat(body(result)).contains("console.log");
    }

    @Test
    void filesWithoutAHashAreRevalidated() {
        MvcTestResult result = mvc.get().uri("/theme-init.js").exchange();

        assertThat(result).hasStatus(200);
        assertThat(result).headers().hasValue(HttpHeaders.CACHE_CONTROL, "no-cache");
        assertThat(body(result)).contains("dataset.theme");
    }

    @Test
    void filesWithoutAHashHaveAnEtagOfTheirContentAndNoLastModified() {
        MvcTestResult result = mvc.get().uri("/theme-init.js").exchange();

        String etag = result.getResponse().getHeader(HttpHeaders.ETAG);
        assertThat(etag).isNotBlank();
        // The jar's entries share one date, so a date cannot tell two releases apart
        assertThat(result).headers().doesNotContainHeader(HttpHeaders.LAST_MODIFIED);

        MvcTestResult sameVersion = mvc.get()
                .uri("/theme-init.js")
                .header(HttpHeaders.IF_NONE_MATCH, etag)
                .exchange();
        assertThat(sameVersion).hasStatus(304);
        assertThat(sameVersion).headers().hasValue(HttpHeaders.ETAG, etag);

        MvcTestResult otherVersion = mvc.get()
                .uri("/theme-init.js")
                .header(HttpHeaders.IF_NONE_MATCH, "\"another-version\"")
                .exchange();
        assertThat(otherVersion).hasStatus(200);
        assertThat(body(otherVersion)).contains("dataset.theme");
    }

    @Test
    void anOldIfModifiedSinceDoesNotAnswerNotModified() {
        MvcTestResult result = mvc.get()
                .uri("/theme-init.js")
                .header(HttpHeaders.IF_MODIFIED_SINCE, "Fri, 01 Feb 1980 00:00:00 GMT")
                .exchange();

        assertThat(result).hasStatus(200);
        assertThat(body(result)).contains("dataset.theme");
    }

    @Test
    void theInterfaceNeverSetsCookiesNorCreatesASession() {
        // CSRF protection is on in this chain, but it is stateless and defers its token: nothing is stored
        for (String path : new String[] {"/", "/monitors/x", "/theme-init.js", "/main-ABCD1234.js"}) {
            MvcTestResult result = mvc.get().uri(path).exchange();

            assertThat(result).hasStatus(200);
            assertThat(result).headers().doesNotContainHeader(HttpHeaders.SET_COOKIE);
            assertThat(result.getRequest().getSession(false)).isNull();
        }
    }

    @Test
    void indexHasNoEtag() {
        assertThat(mvc.get().uri("/").exchange()).headers().doesNotContainHeader(HttpHeaders.ETAG);
    }

    @Test
    void reservedPrefixesInUpperCaseStillGoToTheApi() {
        // A client that expects JSON never gets HTML because of the case of the path
        MvcTestResult result = mvc.get().uri("/API/v1/me").exchange();

        assertThat(result).hasStatus(401).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(result).headers().hasValue("Content-Security-Policy", SecurityConfiguration.API_CSP);
    }

    @Test
    void licenseFilesOfTheBuildAreRevalidated() {
        MvcTestResult result = mvc.get().uri("/licenses/some-package.txt").exchange();

        assertThat(result).hasStatus(200);
        assertThat(result).headers().hasValue(HttpHeaders.CACHE_CONTROL, "no-cache");
    }

    @Test
    void aPathWithAnExtensionThatDoesNotExistIsA404NotHtml() {
        MvcTestResult result = mvc.get().uri("/nope.js").exchange();

        assertThat(result).hasStatus(404);
        assertThat(result).headers().doesNotContainHeader("Content-Security-Policy-Report-Only");
        assertThat(result.getResponse().getContentType()).doesNotContain("html");
        assertThat(body(result)).doesNotContain("app-root");
    }

    @Test
    void theRoutesOfTheApiNeverFallBackToHtml() {
        MvcTestResult unauthenticated = mvc.get().uri("/api/v1/nope").exchange();
        assertThat(unauthenticated).hasStatus(401).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(unauthenticated).headers().hasValue("Content-Security-Policy", SecurityConfiguration.API_CSP);

        String token = issuer.issue(users.saveAndFlush(aUser().build()).id()).value();
        MvcTestResult authenticated = mvc.get()
                .uri("/api/v1/nope")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .exchange();
        assertThat(authenticated).hasStatus(404).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(authenticated).headers().hasValue("Content-Security-Policy", SecurityConfiguration.API_CSP);
        assertThat(authenticated).bodyJson().extractingPath("$.code").isEqualTo("resource-not-found");
    }

    @Test
    void theApiKeepsItsOwnPolicyAndCacheControl() {
        MvcTestResult result = mvc.get().uri("/api/v1/me").exchange();

        assertThat(result).headers().hasValue("Content-Security-Policy", SecurityConfiguration.API_CSP);
        assertThat(result.getResponse().getHeader(HttpHeaders.CACHE_CONTROL)).contains("no-store");
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api", "/actuator/health", "/error", "/v3/api-docs/swagger-config"})
    void reservedPrefixesAreNotTheInterface(String path) {
        MvcTestResult result = mvc.get().uri(path).exchange();

        assertThat(body(result)).doesNotContain("app-root");
        assertThat(result.getResponse().getContentType()).doesNotContain("html");
    }

    @Test
    void theActuatorKeepsTheStrictPolicyOnThisPort() {
        // The actuator lives on the management port; here it is a route nobody maps, as before the interface existed
        MvcTestResult result = mvc.get().uri("/actuator/health").exchange();

        assertThat(result).hasStatus(404).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(result).headers().hasValue("Content-Security-Policy", SecurityConfiguration.API_CSP);
    }

    @Test
    void onlyGetAndHeadFallBackToTheInterface() {
        // Deny by default still holds for any other method on a path outside the API
        assertThat(mvc.post().uri("/").exchange()).hasStatus(401);
        assertThat(mvc.post().uri("/monitors/x").exchange()).hasStatus(401);
        assertThat(mvc.delete().uri("/monitors/x").exchange()).hasStatus(401);
    }

    private static String nonceOf(MvcTestResult result) {
        String csp = result.getResponse().getHeader("Content-Security-Policy");
        assertThat(csp).isNotNull();
        Matcher matcher = NONCE_IN_CSP.matcher(csp);
        assertThat(matcher.find()).as("nonce in %s", csp).isTrue();
        return matcher.group(1);
    }

    private static List<String> noncesIn(String html) {
        Matcher matcher = NONCE_IN_BODY.matcher(html);
        List<String> nonces = new ArrayList<>();
        while (matcher.find()) {
            nonces.add(matcher.group(1));
        }
        return nonces;
    }

    private static String body(MvcTestResult result) {
        try {
            return result.getResponse().getContentAsString();
        } catch (java.io.UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }
}
