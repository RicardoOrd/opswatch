package io.github.ricardoord.opswatch.shared.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.shared.error.InvalidParameterException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The page of a series with repeated instants and its opaque cursor: what is written comes back, and nothing else. */
class KeysetPageTest {

    private static final Instant NEWEST = Instant.parse("2026-09-28T10:03:00.123456Z");
    private static final UUID ID = UUID.fromString("0192f3a4-5b6c-7d8e-9fa0-b1c2d3e4f5a6");

    @Test
    void aCursorCarriesTheInstantAndTheIdExactly() {
        Keyset position = new Keyset(NEWEST, ID);

        assertThat(KeysetCursor.decode(KeysetCursor.encode(position))).isEqualTo(position);
        Keyset whole = new Keyset(Instant.parse("2026-09-28T10:03:00Z"), UUID.nameUUIDFromBytes(new byte[] {1}));
        assertThat(KeysetCursor.decode(KeysetCursor.encode(whole))).isEqualTo(whole);
    }

    /** URL-safe and without padding: it goes in a query string as it is. */
    @Test
    void aCursorIsUrlSafeAndShorterThanTheLimit() {
        String cursor = KeysetCursor.encode(new Keyset(NEWEST, ID));

        assertThat(cursor).matches("[A-Za-z0-9_-]{1,150}");
    }

    @Test
    void theCursorIsTheBase64UrlOfTheDocumentedJson() {
        String json = new String(
                Base64.getUrlDecoder().decode(KeysetCursor.encode(new Keyset(NEWEST, ID))), StandardCharsets.UTF_8);

        assertThat(json).isEqualTo("{\"c\":\"2026-09-28T10:03:00.123456Z\",\"i\":\"" + ID + "\"}");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "not-a-cursor", "eyJjIjoi", "%%%"})
    void rejectsWhatIsNotACursor(String cursor) {
        assertThatThrownBy(() -> KeysetCursor.decode(cursor))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessage(KeysetCursor.INVALID);
    }

    /** Well-formed Base64URL of something that is not exactly what {@link KeysetCursor#encode} writes. */
    @ParameterizedTest
    @ValueSource(
            strings = {
                // No id: the cursor of a time series is not one of a keyset
                "{\"c\":\"2026-09-28T10:03:00Z\"}",
                "{\"c\":\"2026-09-28T10:03:00Z\",\"i\":\"not-a-uuid\"}",
                "{\"c\":\"2026-09-28T10:03:00Z\",\"i\":\"0192f3a4-5b6c-7d8e-9fa0-b1c2d3e4f5zz\"}",
                "{\"c\":\"2026-09-28T10:03:00Z\",\"i\":\"0192F3A4-5B6C-7D8E-9FA0-B1C2D3E4F5A6\"}",
                "{\"c\":\"2026-09-28T10:03:00Z\",\"i\":\"0192f3a4-5b6c-7d8e-9fa0-b1c2d3e4f5a6\",\"m\":\"1\"}",
                "{\"i\":\"0192f3a4-5b6c-7d8e-9fa0-b1c2d3e4f5a6\",\"c\":\"2026-09-28T10:03:00Z\"}",
                "{\"c\":\"yesterday\",\"i\":\"0192f3a4-5b6c-7d8e-9fa0-b1c2d3e4f5a6\"}",
                "{\"c\":\"2026-13-28T10:03:00Z\",\"i\":\"0192f3a4-5b6c-7d8e-9fa0-b1c2d3e4f5a6\"}",
                // 36 characters of hex and dashes that UUID.fromString would read: only what toString writes is valid
                "{\"c\":\"2026-09-28T10:03:00Z\",\"i\":\"0192f3a4-5b6c-7d8e-9fa0-b1c2d3e4f5a-\"}",
                "{\"c\":\"2026-09-28T10:03:00Z\",\"i\":\"0192f3a4-5b6c-7d8e-9fa0-b1c2d3e4f5a6\"} ",
                "[\"2026-09-28T10:03:00Z\"]"
            })
    void rejectsACursorChangedByHand(String json) {
        String cursor = Base64.getUrlEncoder().encodeToString(json.getBytes(StandardCharsets.UTF_8));

        assertThatThrownBy(() -> KeysetCursor.decode(cursor)).isInstanceOf(InvalidParameterException.class);
    }

    @Test
    void rejectsAHugeCursorBeforeDecodingIt() {
        assertThatThrownBy(() -> KeysetCursor.decode("A".repeat(10_000))).isInstanceOf(InvalidParameterException.class);
    }

    @Test
    void aPageWithNoMoreRowsThanTheLimitIsTheLast() {
        CursorPage<Keyset> page = CursorPage.ofKeyset(List.of(new Keyset(NEWEST, ID)), 1, row -> row);

        assertThat(page.items()).hasSize(1);
        assertThat(page.nextCursor()).isNull();
    }

    /** Two rows of one instant: the cursor says which of them the page ended with. */
    @Test
    void oneRowMoreThanTheLimitGivesTheKeysetOfTheLastItemShown() {
        UUID higher = new UUID(2, 0);
        UUID lower = new UUID(1, 0);
        List<Keyset> rows = List.of(new Keyset(NEWEST, higher), new Keyset(NEWEST, lower));

        CursorPage<Keyset> page = CursorPage.ofKeyset(rows, 1, row -> row);

        assertThat(page.items()).containsExactly(new Keyset(NEWEST, higher));
        assertThat(KeysetCursor.decode(page.nextCursor())).isEqualTo(new Keyset(NEWEST, higher));
    }

    @Test
    void theLimitGoesFromOneToTwoHundred() {
        assertThat(new KeysetQuery(200, null).rowsToFetch()).isEqualTo(201);
        assertThatThrownBy(() -> new KeysetQuery(0, null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new KeysetQuery(201, null)).isInstanceOf(IllegalArgumentException.class);
    }
}
