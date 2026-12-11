package io.github.ricardoord.opswatch.shared.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

class WebPropertiesTest {

    @Test
    void withoutABaseUrlThereAreNoLinks() {
        WebProperties properties = bind(Map.of());

        assertThat(properties.baseUrl()).isEmpty();
        assertThat(properties.urlOf("/verify-email")).isNull();
    }

    @Test
    void joinsThePathToTheBaseUrlWithoutDoubleSlashes() {
        assertThat(new WebProperties("https://opswatch.example.com/").urlOf("/verify-email"))
                .isEqualTo("https://opswatch.example.com/verify-email");
        assertThat(new WebProperties(" http://localhost:4200 ").urlOf("/verify-email"))
                .isEqualTo("http://localhost:4200/verify-email");
        assertThat(new WebProperties("https://example.com/app").urlOf("/verify-email"))
                .isEqualTo("https://example.com/app/verify-email");
    }

    @Test
    void bindsFromTheProperty() {
        assertThat(bind(Map.of("opswatch.web.base-url", "https://opswatch.example.com"))
                        .baseUrl())
                .isEqualTo("https://opswatch.example.com");
    }

    @Test
    void rejectsAValueThatIsNotAWebUrlOrCarriesAQueryOrAFragment() {
        for (String invalid : new String[] {
            "opswatch.example.com",
            "ftp://example.com",
            "javascript:alert(1)",
            "https://",
            "https://a.com/?x=1",
            "https://a.com/#x"
        }) {
            assertThatThrownBy(() -> new WebProperties(invalid))
                    .as(invalid)
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("opswatch.web.base-url");
        }
    }

    private static WebProperties bind(Map<String, String> values) {
        return new Binder(new MapConfigurationPropertySource(values)).bindOrCreate("opswatch.web", WebProperties.class);
    }
}
