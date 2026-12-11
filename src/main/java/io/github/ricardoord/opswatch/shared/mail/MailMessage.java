package io.github.ricardoord.opswatch.shared.mail;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;

/**
 * One email, as a module hands it to the {@link MailTransport}: the transport adds the sender and the date.
 *
 * @param to at least one recipient, one address each
 * @param subject one line: a line break would end the header
 * @param text the plain text part
 * @param html the HTML part, or null for a message in plain text only
 * @param headers extra headers by name, such as {@code X-OpsWatch-Delivery-Id}; the names and values cannot carry a line
 *     break
 */
public record MailMessage(
        List<String> to,
        String subject,
        String text,
        @Nullable String html,
        Map<String, String> headers) {

    private static final Pattern LINE_BREAK = Pattern.compile("[\\r\\n]");

    public MailMessage {
        Objects.requireNonNull(subject, "subject");
        Objects.requireNonNull(text, "text");
        to = List.copyOf(to);
        headers = Map.copyOf(headers);
        if (to.isEmpty()) {
            throw new IllegalArgumentException("A message needs at least one recipient");
        }
        if (LINE_BREAK.matcher(subject).find()) {
            throw new IllegalArgumentException("The subject cannot have a line break");
        }
        headers.forEach((name, value) -> {
            if (name.isBlank()
                    || LINE_BREAK.matcher(name).find()
                    || LINE_BREAK.matcher(value).find()) {
                throw new IllegalArgumentException("A header needs a name and cannot have a line break: " + name);
            }
        });
    }

    /** A message with no extra headers. */
    public MailMessage(List<String> to, String subject, String text, @Nullable String html) {
        this(to, subject, text, html, Map.of());
    }

    /** Never the recipients nor the body: an account email carries a single-use token. */
    @Override
    public String toString() {
        return "MailMessage[to=<" + to.size() + " recipients>, subject=" + subject
                + ", text=<redacted>, html=<redacted>]";
    }
}
