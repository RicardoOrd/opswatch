package io.github.ricardoord.opswatch.shared.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.shared.error.InvalidParameterException;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.ServletWebRequest;

/** The {@code limit} and {@code cursor} of a keyset list: the same limits and errors as those of a time series. */
class KeysetQueryArgumentResolverTest {

    private final KeysetQueryArgumentResolver resolver = new KeysetQueryArgumentResolver();

    @Test
    void defaultsToTheFirstPageOf50() {
        KeysetQuery query = resolve(new MockHttpServletRequest());

        assertThat(query.limit()).isEqualTo(50);
        assertThat(query.after()).isNull();
        assertThat(query.rowsToFetch()).isEqualTo(51);
    }

    @Test
    void readsTheLimitAndTheCursorItself() {
        Keyset position = new Keyset(Instant.parse("2026-09-28T10:03:00.123456Z"), UUID.randomUUID());
        var request = new MockHttpServletRequest();
        request.addParameter("limit", " 200 ");
        request.addParameter("cursor", KeysetCursor.encode(position));

        KeysetQuery query = resolve(request);

        assertThat(query.limit()).isEqualTo(200);
        assertThat(query.after()).isEqualTo(position);
    }

    @ParameterizedTest
    @ValueSource(strings = {"201", "0", "-1", "many", "1.5", ""})
    void rejectsALimitOutOfRangeInsteadOfCorrectingIt(String limit) {
        var request = new MockHttpServletRequest();
        request.addParameter("limit", limit);

        assertThatThrownBy(() -> resolve(request))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessage("'limit' must be a whole number from 1 to 200.");
    }

    @Test
    void rejectsACursorThatWasNotWrittenHere() {
        var request = new MockHttpServletRequest();
        request.addParameter("cursor", TimeCursor.encode(Instant.parse("2026-09-28T10:03:00Z")));

        assertThatThrownBy(() -> resolve(request))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessage(KeysetCursor.INVALID);
    }

    @Test
    void supportsOnlyItsOwnParameterType() throws NoSuchMethodException {
        var supported = new org.springframework.core.MethodParameter(
                KeysetQueryArgumentResolverTest.class.getDeclaredMethod("takes", KeysetQuery.class), 0);
        var other = new org.springframework.core.MethodParameter(
                KeysetQueryArgumentResolverTest.class.getDeclaredMethod("takes", CursorQuery.class), 0);

        assertThat(resolver.supportsParameter(supported)).isTrue();
        assertThat(resolver.supportsParameter(other)).isFalse();
    }

    @SuppressWarnings("unused")
    private static void takes(KeysetQuery query) {}

    @SuppressWarnings("unused")
    private static void takes(CursorQuery query) {}

    private KeysetQuery resolve(MockHttpServletRequest request) {
        return resolver.resolveArgument(null, null, new ServletWebRequest(request), null);
    }
}
