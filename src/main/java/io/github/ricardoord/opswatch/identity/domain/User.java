package io.github.ricardoord.opswatch.identity.domain;

import io.github.ricardoord.opswatch.shared.text.VisibleText;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;

/**
 * A person who can sign in. Invariants mirror the CHECK constraints of the {@code users} table, so a bug in the layers
 * above fails here with a clear message instead of as a constraint violation. See docs/architecture/domain-model.md.
 */
@Entity
@Table(name = "users")
public class User {

    public static final int EMAIL_MAX_LENGTH = 254;
    public static final int DISPLAY_NAME_MAX_LENGTH = 100;

    /**
     * Display names are shown to other members of an organization, so they cannot carry control characters, line or
     * paragraph separators, or bidirectional overrides that would disguise them.
     */
    public static final String DISPLAY_NAME_PATTERN = VisibleText.PATTERN;

    /** Visible US-ASCII only: lower-casing then means the same in Java and in PostgreSQL's {@code lower()}. */
    public static final String EMAIL_CHARACTERS_PATTERN = "[\\x21-\\x7E]+";

    private static final Pattern EMAIL_CHARACTERS = Pattern.compile(EMAIL_CHARACTERS_PATTERN);

    @Id
    private UUID id;

    private String email;

    private String displayName;

    private String passwordHash;

    @Enumerated(EnumType.STRING)
    private UserStatus status;

    private @Nullable Instant emailVerifiedAt;

    private Instant createdAt;

    private Instant updatedAt;

    /** Null until the first save: with the id assigned up front, this is how Spring Data knows the entity is new. */
    @Version
    private @Nullable Long version;

    /** For JPA, which populates the fields. */
    protected User() {}

    private User(UUID id, String email, String displayName, String passwordHash, Instant now) {
        this.id = id;
        this.email = email;
        this.displayName = displayName;
        this.passwordHash = passwordHash;
        this.status = UserStatus.ACTIVE;
        this.createdAt = now;
        this.updatedAt = now;
    }

    /**
     * A new active account. The email is normalized here; the password must already be hashed.
     *
     * @throws IllegalArgumentException if a value breaks an invariant (the request validation should have caught it)
     */
    public static User register(UUID id, String email, String displayName, String passwordHash, Clock clock) {
        String normalizedEmail = normalizeEmail(email);
        requireValidEmail(normalizedEmail);
        String cleanDisplayName = displayName.strip();
        requireValidDisplayName(cleanDisplayName);
        if (passwordHash.isBlank()) {
            throw new IllegalArgumentException("The password hash is required");
        }
        return new User(id, normalizedEmail, cleanDisplayName, passwordHash, now(clock));
    }

    /**
     * @throws IllegalArgumentException if the name breaks an invariant (the request validation should have caught it)
     */
    public void rename(String displayName, Clock clock) {
        String cleanDisplayName = displayName.strip();
        requireValidDisplayName(cleanDisplayName);
        if (!cleanDisplayName.equals(this.displayName)) {
            this.displayName = cleanDisplayName;
            this.updatedAt = now(clock);
        }
    }

    /** The password must already be hashed. Ending the sessions opened with the old one is up to the caller. */
    public void changePassword(String passwordHash, Clock clock) {
        if (passwordHash.isBlank()) {
            throw new IllegalArgumentException("The password hash is required");
        }
        this.passwordHash = passwordHash;
        this.updatedAt = now(clock);
    }

    /** The owner proved that they control the email. Idempotent: a second call keeps the first moment. */
    public void verifyEmail(Clock clock) {
        if (emailVerifiedAt == null) {
            Instant now = now(clock);
            this.emailVerifiedAt = now;
            this.updatedAt = now;
        }
    }

    /** PostgreSQL keeps microseconds: truncating here makes the returned value match what a later read returns. */
    private static Instant now(Clock clock) {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    /** The form in which emails are stored and compared: without surrounding spaces and in lower case. */
    public static String normalizeEmail(String email) {
        return email.strip().toLowerCase(Locale.ROOT);
    }

    private static void requireValidEmail(String email) {
        if (email.length() > EMAIL_MAX_LENGTH
                || !EMAIL_CHARACTERS.matcher(email).matches()
                || email.indexOf('@') <= 0) {
            throw new IllegalArgumentException("Invalid email address");
        }
    }

    private static void requireValidDisplayName(String displayName) {
        int length = displayName.codePointCount(0, displayName.length());
        if (length < 1 || length > DISPLAY_NAME_MAX_LENGTH || !VisibleText.isValid(displayName)) {
            throw new IllegalArgumentException("Invalid display name");
        }
    }

    public UUID id() {
        return id;
    }

    public String email() {
        return email;
    }

    public String displayName() {
        return displayName;
    }

    public String passwordHash() {
        return passwordHash;
    }

    public UserStatus status() {
        return status;
    }

    /** Null until the owner verifies the email (OW-037). */
    public @Nullable Instant emailVerifiedAt() {
        return emailVerifiedAt;
    }

    public Instant createdAt() {
        return createdAt;
    }

    public Instant updatedAt() {
        return updatedAt;
    }

    /**
     * The version of the saved row, for {@code ETag} and {@code If-Match}. Not called {@code version()}: Spring Data
     * would read it to tell whether the entity is new, and it throws before the first save.
     */
    public long savedVersion() {
        return Objects.requireNonNull(version, "The user has not been saved yet");
    }

    @Override
    public boolean equals(@Nullable Object other) {
        return this == other || (other instanceof User user && id.equals(user.id()));
    }

    @Override
    public int hashCode() {
        return id.hashCode();
    }

    /** Never includes the password hash. */
    @Override
    public String toString() {
        return "User[id=" + id + ", status=" + status + "]";
    }
}
