package io.github.ricardoord.opswatch.shared.web;

import org.jspecify.annotations.Nullable;

/**
 * {@link CursorQuery} for a series where several rows can share an instant: the cursor carries the instant and the id
 * of the last row already returned. {@link KeysetQueryArgumentResolver} reads and checks {@code limit} and
 * {@code cursor}.
 *
 * @param limit from 1 to {@link CursorQuery#MAX_LIMIT}
 * @param after the position the cursor carries; null for the first page
 */
public record KeysetQuery(int limit, @Nullable Keyset after) {

    public KeysetQuery {
        if (limit < 1 || limit > CursorQuery.MAX_LIMIT) {
            throw new IllegalArgumentException("limit must be from 1 to " + CursorQuery.MAX_LIMIT);
        }
    }

    /** One more than the limit: the extra row, if it comes, says there is a next page ({@link CursorPage#of}). */
    public int rowsToFetch() {
        return limit + 1;
    }
}
