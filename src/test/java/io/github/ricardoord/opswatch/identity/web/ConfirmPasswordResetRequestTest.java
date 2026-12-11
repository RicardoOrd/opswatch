package io.github.ricardoord.opswatch.identity.web;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ConfirmPasswordResetRequestTest {

    @Test
    void toStringNeverShowsTheTokenOrThePassword() {
        var request = new ConfirmPasswordResetRequest("ort_" + "A".repeat(43), "another long passphrase");

        assertThat(request.toString()).doesNotContain("ort_").doesNotContain("another long passphrase");
    }

    @Test
    void stripsTheTokenAndKeepsThePasswordExactlyAsSent() {
        var request = new ConfirmPasswordResetRequest("  ort_abc \n", "  with spaces  ");

        assertThat(request.token()).isEqualTo("ort_abc");
        assertThat(request.newPassword()).isEqualTo("  with spaces  ");
    }
}
