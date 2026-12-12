package io.github.ricardoord.opswatch.notification.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.TestEncryptionKeys;
import io.github.ricardoord.opswatch.shared.crypto.FingerprintProperties;
import io.github.ricardoord.opswatch.shared.crypto.Fingerprints;
import io.github.ricardoord.opswatch.shared.web.ApiProperties;
import io.github.ricardoord.opswatch.shared.web.WebProperties;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class UnsubscribeLinksTest {

    private static final UUID ID = UUID.fromString("01926b3a-0000-7000-8000-0000000000c1");
    private static final UUID OTHER = UUID.fromString("01926b3a-0000-7000-8000-0000000000c2");

    private final UnsubscribeTokens tokens =
            new UnsubscribeTokens(new Fingerprints(new FingerprintProperties(TestEncryptionKeys.randomKey())));

    @Test
    void theFooterHasTheLinkTokenAndNoLinkWithoutAWebBaseUrl() {
        UnsubscribeLinks.Footer footer = links("", "").footer(ID);

        assertThat(footer.token()).isEqualTo(tokens.linkToken(ID)).startsWith("ous_");
        assertThat(footer.url()).isNull();
    }

    @Test
    void withAWebBaseUrlTheLinkCarriesTheTokenInTheFragmentOnly() {
        UnsubscribeLinks.Footer footer =
                links("https://opswatch.example.com/", "").footer(ID);

        assertThat(footer.url())
                .isEqualTo("https://opswatch.example.com/notification-recipients/unsubscribe#token="
                        + tokens.linkToken(ID));
    }

    @Test
    void withoutAnApiBaseUrlThereAreNoHeaders() {
        assertThat(links("https://opswatch.example.com", "").headers(ID)).isEmpty();
    }

    @Test
    void withAnApiBaseUrlTheHeadersAreThoseOfRfc8058WithTheOneClickToken() {
        var headers = links("", "https://api.example.com/").headers(ID);

        assertThat(headers)
                .containsOnlyKeys("List-Unsubscribe", "List-Unsubscribe-Post")
                .containsEntry(
                        "List-Unsubscribe",
                        "<https://api.example.com/api/v1/notification-recipients/one-click-unsubscribe?token="
                                + tokens.oneClickToken(ID) + ">")
                .containsEntry("List-Unsubscribe-Post", "List-Unsubscribe=One-Click");
        assertThat(headers.get("List-Unsubscribe")).contains("token=ouc_").doesNotContain(tokens.linkToken(ID));
    }

    @Test
    void eachConfirmationGetsItsOwnTokens() {
        UnsubscribeLinks links = links("https://opswatch.example.com", "https://api.example.com");

        assertThat(links.footer(ID).token()).isNotEqualTo(links.footer(OTHER).token());
        assertThat(links.headers(ID).get("List-Unsubscribe"))
                .isNotEqualTo(links.headers(OTHER).get("List-Unsubscribe"));
    }

    @Test
    void theFooterNeverPrintsItsToken() {
        UnsubscribeLinks.Footer footer =
                links("https://opswatch.example.com", "").footer(ID);

        assertThat(footer.toString()).doesNotContain(footer.token()).doesNotContain("opswatch.example.com");
    }

    private UnsubscribeLinks links(String web, String api) {
        return new UnsubscribeLinks(tokens, new WebProperties(web), new ApiProperties(api));
    }
}
