package io.github.ricardoord.opswatch.shared.mail;

import jakarta.mail.AuthenticationFailedException;
import jakarta.mail.MessagingException;
import jakarta.mail.SendFailedException;
import jakarta.mail.internet.MimeMessage;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Date;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.jspecify.annotations.Nullable;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;

/**
 * The {@link MailTransport} over Spring Mail: one message, multipart in text and in HTML, from
 * {@code opswatch.mail.from}. The SMTP server and its timeouts are {@code spring.mail.*}: without the timeouts, Jakarta
 * Mail would wait for a slow server forever (T-33).
 *
 * <p>The reason of a failure says what went wrong with the server, never which recipient: the API shows it, and the API
 * only shows the recipients masked.
 */
public class SmtpMailTransport implements MailTransport {

    /** RFC 3834: an automatic message, so that auto-replies and out-of-office answers are not sent back. */
    static final String AUTO_SUBMITTED = "Auto-Submitted";

    private final JavaMailSender mail;
    private final MailProperties properties;
    private final Clock clock;

    /** Built by {@link MailConfiguration}; public so that a test can build one over its own server. */
    public SmtpMailTransport(JavaMailSender mail, MailProperties properties, Clock clock) {
        this.mail = mail;
        this.properties = properties;
        this.clock = clock;
    }

    @Override
    public void send(MailMessage message) {
        MimeMessage mime = mimeOf(message);
        try {
            this.mail.send(mime);
        } catch (MailException ex) {
            throw new MailSendException(reasonOf(ex), ex);
        }
    }

    @Override
    public List<MailResult> sendEach(List<MailMessage> messages) {
        if (messages.isEmpty()) {
            return List.of();
        }
        // All built before the first send: an error of ours (IllegalStateException) must not leave half of them sent
        MimeMessage[] mimes = messages.stream().map(this::mimeOf).toArray(MimeMessage[]::new);
        MailResult[] results = new MailResult[mimes.length];
        try {
            // One connection for all of them: JavaMailSender opens the transport once and sends in order
            this.mail.send(mimes);
            Arrays.fill(results, MailResult.sent());
        } catch (org.springframework.mail.MailSendException ex) {
            Map<Object, Exception> failed = ex.getFailedMessages();
            if (failed.isEmpty()) {
                // Not the failure of a message, such as the end of the connection: which ones got through is unknown
                Arrays.fill(results, MailResult.failed(reasonOf(ex)));
            } else {
                for (int i = 0; i < mimes.length; i++) {
                    Exception failure = failed.get(mimes[i]);
                    results[i] = failure == null ? MailResult.sent() : MailResult.failed(reasonOf(failure));
                }
            }
        } catch (MailException ex) {
            // The authentication, or the preparation of a message: nothing was sent
            Arrays.fill(results, MailResult.failed(reasonOf(ex)));
        }
        return List.of(results);
    }

    private MimeMessage mimeOf(MailMessage message) {
        MimeMessage mime = this.mail.createMimeMessage();
        try {
            boolean multipart = message.html() != null;
            MimeMessageHelper helper = new MimeMessageHelper(mime, multipart, StandardCharsets.UTF_8.name());
            helper.setFrom(properties.fromAddress());
            helper.setTo(message.to().toArray(String[]::new));
            helper.setSubject(message.subject());
            if (message.html() != null) {
                helper.setText(message.text(), message.html());
            } else {
                helper.setText(message.text());
            }
            helper.setSentDate(Date.from(clock.instant()));
            for (var header : message.headers().entrySet()) {
                mime.setHeader(header.getKey(), header.getValue());
            }
            mime.setHeader(AUTO_SUBMITTED, "auto-generated");
        } catch (MessagingException ex) {
            throw new IllegalStateException("The email \"" + message.subject() + "\" could not be built", ex);
        }
        return mime;
    }

    /** What went wrong, from an exception of Spring Mail and the ones under it: the same reasons for any of them. */
    public static String reasonOf(Throwable failure) {
        if (failure instanceof MailAuthenticationException) {
            return "SMTP authentication failed";
        }
        Set<Throwable> seen = new HashSet<>();
        Deque<Throwable> pending = new ArrayDeque<>();
        pending.add(failure);
        @Nullable String reason = null;
        while (!pending.isEmpty() && reason == null) {
            Throwable current = pending.poll();
            if (!seen.add(current)) {
                continue;
            }
            reason = classify(current);
            if (current.getCause() != null) {
                pending.add(current.getCause());
            }
            if (current instanceof MessagingException messaging && messaging.getNextException() != null) {
                pending.add(messaging.getNextException());
            }
            if (current instanceof org.springframework.mail.MailSendException send) {
                pending.addAll(send.getFailedMessages().values());
            }
        }
        return reason != null ? reason : "SMTP send failed";
    }

    private static @Nullable String classify(Throwable failure) {
        return switch (failure) {
            case AuthenticationFailedException _ -> "SMTP authentication failed";
            case SocketTimeoutException _ -> "SMTP server timed out";
            case ConnectException _ -> "SMTP server unreachable";
            case NoRouteToHostException _ -> "SMTP server unreachable";
            case UnknownHostException _ -> "SMTP server not found";
            case SendFailedException _ -> "SMTP server rejected the message or a recipient";
            default -> null;
        };
    }
}
