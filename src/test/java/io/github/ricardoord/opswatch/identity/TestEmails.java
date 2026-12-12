package io.github.ricardoord.opswatch.identity;

import jakarta.mail.BodyPart;
import jakarta.mail.MessagingException;
import jakarta.mail.Multipart;
import jakarta.mail.Part;
import jakarta.mail.internet.MimeMessage;
import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Reads what the account emails say, in the tests that receive them through {@code TestMailServer}. */
public final class TestEmails {

    private static final Pattern VERIFY_TOKEN = Pattern.compile("ovt_[A-Za-z0-9_-]{43}");
    private static final Pattern RESET_TOKEN = Pattern.compile("ort_[A-Za-z0-9_-]{43}");
    private static final Pattern INVITATION_TOKEN = Pattern.compile("oit_[A-Za-z0-9_-]{43}");
    private static final Pattern RECIPIENT_TOKEN = Pattern.compile("oct_[A-Za-z0-9_-]{43}");
    private static final Pattern UNSUBSCRIBE_TOKEN = Pattern.compile("ous_[A-Za-z0-9_-]{64}");

    private TestEmails() {}

    /** The verification token of the email, from its text part: the way a person would copy it. */
    public static String verificationToken(MimeMessage message) {
        Matcher matcher = VERIFY_TOKEN.matcher(text(message));
        if (!matcher.find()) {
            throw new IllegalStateException("The email has no verification token: " + subject(message));
        }
        return matcher.group();
    }

    /** The password reset token of the email, from its text part. */
    public static String resetToken(MimeMessage message) {
        Matcher matcher = RESET_TOKEN.matcher(text(message));
        if (!matcher.find()) {
            throw new IllegalStateException("The email has no password reset token: " + subject(message));
        }
        return matcher.group();
    }

    /** The organization invitation token of the email, from its text part. */
    public static String invitationToken(MimeMessage message) {
        Matcher matcher = INVITATION_TOKEN.matcher(text(message));
        if (!matcher.find()) {
            throw new IllegalStateException("The email has no invitation token: " + subject(message));
        }
        return matcher.group();
    }

    /** The recipient confirmation token of the email, from its text part. */
    public static String recipientToken(MimeMessage message) {
        Matcher matcher = RECIPIENT_TOKEN.matcher(text(message));
        if (!matcher.find()) {
            throw new IllegalStateException("The email has no recipient confirmation token: " + subject(message));
        }
        return matcher.group();
    }

    /** The opt-out token ({@code ous_}) of the footer of a recipient email, from its text part. */
    public static String unsubscribeToken(MimeMessage message) {
        Matcher matcher = UNSUBSCRIBE_TOKEN.matcher(text(message));
        if (!matcher.find()) {
            throw new IllegalStateException("The email has no opt-out token: " + subject(message));
        }
        return matcher.group();
    }

    /** The plain text part, or the whole body of a message that is only text. */
    public static String text(MimeMessage message) {
        return part(message, "text/plain");
    }

    /** The HTML part, or an empty string without one. */
    public static String html(MimeMessage message) {
        return part(message, "text/html");
    }

    public static String subject(MimeMessage message) {
        try {
            return message.getSubject();
        } catch (MessagingException ex) {
            throw new IllegalStateException("Cannot read the subject", ex);
        }
    }

    private static String part(Part part, String mimeType) {
        try {
            if (part.isMimeType(mimeType)) {
                return (String) part.getContent();
            }
            if (part.getContent() instanceof Multipart multipart) {
                for (int i = 0; i < multipart.getCount(); i++) {
                    BodyPart child = multipart.getBodyPart(i);
                    String found = part(child, mimeType);
                    if (!found.isEmpty()) {
                        return found;
                    }
                }
            }
            return "";
        } catch (MessagingException | IOException ex) {
            throw new IllegalStateException("Cannot read the email", ex);
        }
    }
}
