package io.github.ricardoord.opswatch.shared.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.fail;

import io.github.ricardoord.opswatch.IntegrationTest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import tools.jackson.core.util.DefaultIndenter;
import tools.jackson.core.util.DefaultPrettyPrinter;
import tools.jackson.core.util.Separators;
import tools.jackson.databind.json.JsonMapper;

/**
 * {@code docs/api/openapi.json} is the specification the application serves at {@code /v3/api-docs}, normalised so
 * that two runs give the same bytes. The {@code openapi-diff} job compares it with the one in the base branch, so a
 * change to an endpoint that does not regenerate it fails here, in the same PR.
 */
@IntegrationTest
class OpenApiSpecIT {

    private static final Path SPEC = Path.of("docs", "api", "openapi.json");
    private static final String WRITE_PROPERTY = "openapi.write";
    private static final String REGENERATE_COMMAND =
            "./mvnw -B test-compile failsafe:integration-test failsafe:verify -Dit.test=OpenApiSpecIT -Dopenapi.write=true";

    private final JsonMapper mapper = JsonMapper.builder().build();

    @Autowired
    private MockMvcTester mvc;

    @Test
    void docsApiOpenapiJsonIsTheSpecificationTheApplicationServes() throws IOException {
        String served = normalize(servedSpecification());

        if (Boolean.getBoolean(WRITE_PROPERTY)) {
            Files.createDirectories(SPEC.getParent());
            Files.writeString(SPEC, served, StandardCharsets.UTF_8);
            return;
        }

        if (!Files.exists(SPEC)) {
            fail("%s does not exist. Generate it with:%n    %s", SPEC, REGENERATE_COMMAND);
        }
        assertThat(Files.readString(SPEC, StandardCharsets.UTF_8))
                .withFailMessage(
                        "%s is not the specification the application serves. Regenerate it with:%n    %s",
                        SPEC, REGENERATE_COMMAND)
                .isEqualTo(served);
    }

    private String servedSpecification() throws IOException {
        return mvc.get().uri("/v3/api-docs").exchange().getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    /** Object keys sorted at every level, two-space indent, LF line ends and a final newline. */
    private String normalize(String json) {
        Object sorted = sortKeys(mapper.readValue(json, Object.class));
        DefaultPrettyPrinter printer = new DefaultPrettyPrinter(
                        Separators.createDefaultInstance().withObjectNameValueSpacing(Separators.Spacing.AFTER))
                .withObjectIndenter(new DefaultIndenter("  ", "\n"))
                .withArrayIndenter(new DefaultIndenter("  ", "\n"));
        return mapper.writer().with(printer).writeValueAsString(sorted) + "\n";
    }

    private static Object sortKeys(Object node) {
        if (node instanceof Map<?, ?> map) {
            Map<String, Object> sorted = new TreeMap<>();
            map.forEach((key, value) -> sorted.put((String) key, sortKeys(value)));
            return sorted;
        }
        if (node instanceof List<?> list) {
            List<Object> copy = new ArrayList<>(list.size());
            list.forEach(item -> copy.add(sortKeys(item)));
            return copy;
        }
        return node;
    }
}
