package io.github.ricardoord.opswatch.identity.security;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class SpaFilterTest {

    @ParameterizedTest
    @ValueSource(strings = {"main-ABCD1234.js", "styles-WXYZ5678.css", "chunk-A1B2C3D4.js", "inter-Q7R8S9T0.woff2"})
    void namesWithTheEightCharacterBuildHashAreHashed(String name) {
        assertThat(SpaFilter.isHashed(name)).isTrue();
        assertThat(SpaFilter.cacheControlOf(name)).isEqualTo("public, max-age=31536000, immutable");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "index.html",
                "theme-init.js",
                "favicon.ico",
                "3rdpartylicenses.txt",
                "main-abcd1234.js",
                "main-ABCD123.js",
                "main-ABCD12345.js",
                "main-ABCD1234",
                "ABCD1234.js"
            })
    void everythingElseIsRevalidated(String name) {
        assertThat(SpaFilter.isHashed(name)).isFalse();
        assertThat(SpaFilter.cacheControlOf(name)).isEqualTo("no-cache");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "/api",
                "/api/v1/nope",
                "/actuator",
                "/actuator/health",
                "/error",
                "/v3/api-docs",
                "/v3/api-docs/swagger-config",
                "/swagger-ui.html",
                "/swagger-ui/index.html",
                "/API/v1/me",
                "/Api",
                "/ACTUATOR/health",
                "/Error",
                "/V3/API-DOCS",
                "/Swagger-UI.html"
            })
    void reservedPathsAreNotTheInterface(String path) {
        assertThat(SpaRoutes.isReserved(path)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"/", "/monitors/x", "/apixyz", "/errors", "/actuators", "/verify-email", "/nope.js"})
    void otherPathsAre(String path) {
        assertThat(SpaRoutes.isReserved(path)).isFalse();
    }
}
