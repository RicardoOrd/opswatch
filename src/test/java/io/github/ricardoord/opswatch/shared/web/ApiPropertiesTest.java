package io.github.ricardoord.opswatch.shared.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

class ApiPropertiesTest {

    @Test
    void withoutABaseUrlThereAreNoUrls() {
        ApiProperties properties = bind(Map.of());

        assertThat(properties.baseUrl()).isEmpty();
        assertThat(properties.urlOf("/api/v1/x")).isNull();
    }

    @Test
    void joinsThePathToTheBaseUrlWithoutDoubleSlashes() {
        assertThat(new ApiProperties("https://api.example.com/").urlOf("/api/v1/x"))
                .isEqualTo("https://api.example.com/api/v1/x");
        assertThat(new ApiProperties(" http://localhost:8080 ").urlOf("/api/v1/x"))
                .isEqualTo("http://localhost:8080/api/v1/x");
    }

    @Test
    void bindsFromThePropertyAndLeavesTheOtherPropertiesOfThePrefixAlone() {
        ApiProperties properties =
                bind(Map.of("opswatch.api.base-url", "https://api.example.com", "opswatch.api.docs-public", "true"));

        assertThat(properties.baseUrl()).isEqualTo("https://api.example.com");
    }

    @Test
    void rejectsAValueThatIsNotAWebUrlOrCarriesAQueryOrAFragment() {
        for (String invalid : new String[] {
            "api.example.com",
            "ftp://example.com",
            "javascript:alert(1)",
            "https://",
            "https://a.com/?x=1",
            "https://a.com/#x"
        }) {
            assertThatThrownBy(() -> new ApiProperties(invalid))
                    .as(invalid)
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("opswatch.api.base-url");
        }
    }

    private static ApiProperties bind(Map<String, String> values) {
        return new Binder(new MapConfigurationPropertySource(values)).bindOrCreate("opswatch.api", ApiProperties.class);
    }
}
