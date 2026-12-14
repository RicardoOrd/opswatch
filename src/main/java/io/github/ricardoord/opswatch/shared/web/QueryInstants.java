package io.github.ricardoord.opswatch.shared.web;

import io.github.ricardoord.opswatch.shared.error.InvalidParameterException;
import java.time.Instant;
import org.jspecify.annotations.Nullable;

/**
 * The one rule for an {@link Instant} that arrives as a query parameter ({@code from} and {@code to} of the listings).
 * Spring accepts any year {@link Instant#parse} does, but the application cannot keep or compare most of them: with
 * more than nine digits in the year {@code Instant.atOffset} throws, and beyond year 294276 PostgreSQL's
 * {@code timestamptz} fails with {@code timestamp out of range}. Either would be a 500 and an {@code ERROR} in the log
 * for something the client got wrong, so the services check it first and answer 400.
 */
public final class QueryInstants {

    /** The first instant of year 1. */
    public static final Instant EARLIEST = Instant.parse("0001-01-01T00:00:00Z");

    /** The last microsecond of year 9999: PostgreSQL keeps microseconds. */
    public static final Instant LATEST = Instant.parse("9999-12-31T23:59:59.999999Z");

    private QueryInstants() {}

    /**
     * @param parameter the name of the query parameter, for the message
     * @param value null for a filter that was not sent, which passes
     * @throws InvalidParameterException if the value is before {@link #EARLIEST} or after {@link #LATEST} (400)
     */
    public static void requireInRange(String parameter, @Nullable Instant value) {
        if (value != null && (value.isBefore(EARLIEST) || value.isAfter(LATEST))) {
            throw new InvalidParameterException(
                    "'" + parameter + "' must be between " + EARLIEST + " and " + LATEST + ".");
        }
    }
}
