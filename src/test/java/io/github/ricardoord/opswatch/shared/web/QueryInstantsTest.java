package io.github.ricardoord.opswatch.shared.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.shared.error.InvalidParameterException;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The range of a {@code from} or a {@code to}: years 1 to 9999, both ends included. */
class QueryInstantsTest {

    private static final String MESSAGE_FROM =
            "'from' must be between 0001-01-01T00:00:00Z and 9999-12-31T23:59:59.999999Z.";

    @Test
    void theLimitsAreTheFirstInstantOfYearOneAndTheLastMicrosecondOfYear9999() {
        assertThat(QueryInstants.EARLIEST).isEqualTo(Instant.parse("0001-01-01T00:00:00Z"));
        assertThat(QueryInstants.LATEST).isEqualTo(Instant.parse("9999-12-31T23:59:59.999999Z"));
    }

    @Test
    void acceptsBothLimits() {
        assertThatCode(() -> QueryInstants.requireInRange("from", QueryInstants.EARLIEST))
                .doesNotThrowAnyException();
        assertThatCode(() -> QueryInstants.requireInRange("to", QueryInstants.LATEST))
                .doesNotThrowAnyException();
    }

    @Test
    void acceptsAnInstantInsideAndANullFilter() {
        assertThatCode(() -> QueryInstants.requireInRange("from", Instant.parse("2026-12-14T10:00:00Z")))
                .doesNotThrowAnyException();
        assertThatCode(() -> QueryInstants.requireInRange("from", null)).doesNotThrowAnyException();
    }

    @Test
    void rejectsTheNanosecondBeforeTheEarliestWithTheRangeInTheMessage() {
        assertThatThrownBy(() -> QueryInstants.requireInRange("from", QueryInstants.EARLIEST.minusNanos(1)))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessage(MESSAGE_FROM);
    }

    @Test
    void rejectsTheNanosecondAfterTheLatest() {
        assertThatThrownBy(() -> QueryInstants.requireInRange("from", QueryInstants.LATEST.plusNanos(1)))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessage(MESSAGE_FROM);
    }

    @Test
    void namesTheParameterThatFailed() {
        assertThatThrownBy(() -> QueryInstants.requireInRange("to", Instant.MAX))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessage("'to' must be between 0001-01-01T00:00:00Z and 9999-12-31T23:59:59.999999Z.");
    }

    /** What the integration tests send: neither {@code OffsetDateTime} nor {@code timestamptz} can hold them. */
    @ParameterizedTest
    @ValueSource(
            strings = {
                "+300000-01-01T00:00:00Z",
                "+1000000000-01-01T00:00:00Z",
                "+10000-01-01T00:00:00Z",
                "-0001-12-31T23:59:59Z"
            })
    void rejectsYearsOutsideTheRange(String instant) {
        assertThatThrownBy(() -> QueryInstants.requireInRange("from", Instant.parse(instant)))
                .isInstanceOf(InvalidParameterException.class)
                .hasMessage(MESSAGE_FROM);
    }
}
