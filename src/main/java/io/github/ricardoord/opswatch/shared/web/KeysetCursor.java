package io.github.ricardoord.opswatch.shared.web;

import io.github.ricardoord.opswatch.shared.error.InvalidParameterException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.Base64;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The opaque cursor of a series ordered by instant and id: Base64URL of {@code {"c":"<instant>","i":"<uuid>"}}, the
 * position of the last row already returned. Like {@link TimeCursor}, it holds nothing else and anything that is not
 * exactly what {@link #encode} writes is rejected.
 */
final class KeysetCursor {

    /** Far longer than any cursor written here (108 characters at most): a huge value is rejected before decoding. */
    private static final int MAX_LENGTH = 150;

    private static final Pattern JSON =
            Pattern.compile("\\{\"c\":\"([0-9T:.\\-Z]{20,30})\",\"i\":\"([0-9a-f\\-]{36})\"}");

    static final String INVALID = TimeCursor.INVALID;

    private KeysetCursor() {}

    static String encode(Keyset position) {
        String json = "{\"c\":\"" + position.at() + "\",\"i\":\"" + position.id() + "\"}";
        return Base64.getUrlEncoder().withoutPadding().encodeToString(json.getBytes(StandardCharsets.UTF_8));
    }

    /** @throws InvalidParameterException if it is not a cursor written by {@link #encode} (400) */
    static Keyset decode(String cursor) {
        if (cursor.length() > MAX_LENGTH) {
            throw new InvalidParameterException(INVALID);
        }
        try {
            String json = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8);
            Matcher matcher = JSON.matcher(json);
            if (matcher.matches()) {
                UUID id = UUID.fromString(matcher.group(2));
                // fromString accepts shortened forms: only what toString writes is a cursor
                if (id.toString().equals(matcher.group(2))) {
                    return new Keyset(Instant.parse(matcher.group(1)), id);
                }
            }
        } catch (IllegalArgumentException | DateTimeParseException ex) {
            // Reported below, like any other cursor that was not written here
        }
        throw new InvalidParameterException(INVALID);
    }
}
