package io.github.ricardoord.opswatch.identity.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.shared.error.RateLimitExceededException;
import io.github.ricardoord.opswatch.shared.ratelimit.RateLimit;
import io.github.ricardoord.opswatch.shared.security.EmailHash;
import io.github.ricardoord.opswatch.shared.time.MutableClock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.function.Executable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.slf4j.LoggerFactory;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** The limiter alone, with the catalog limits. {@code AuthRateLimitIT} checks them through the real server. */
@ExtendWith(OutputCaptureExtension.class)
class AuthRateLimiterTest {

    private static final String ADDRESS = "203.0.113.10";

    private final MutableClock clock = new MutableClock(Instant.parse("2026-09-29T10:00:00Z"));
    private final AuthRateLimiter limiter = new AuthRateLimiter(
            new RateLimitProperties(
                    RateLimit.valueOf("10/1m"),
                    RateLimit.valueOf("5/1m"),
                    RateLimit.valueOf("5/1h"),
                    RateLimit.valueOf("30/1m"),
                    RateLimit.valueOf("5/15m"),
                    RateLimit.valueOf("10/1m"),
                    RateLimit.valueOf("5/1h"),
                    RateLimit.valueOf("3/1h"),
                    RateLimit.valueOf("5/1h"),
                    RateLimit.valueOf("3/1h"),
                    RateLimit.valueOf("10/1m")),
            clock);

    @Test
    void theEleventhLoginInAMinuteFromOneAddressIsRejectedUntilATokenRefills() {
        for (int i = 0; i < 10; i++) {
            limiter.checkLogin(ADDRESS, "user" + i + "@example.com");
        }

        // A token every 6 s: 10 per minute
        assertRejected(() -> limiter.checkLogin(ADDRESS, "another@example.com"), 6);
        clock.advance(Duration.ofSeconds(6));
        assertAllowed(() -> limiter.checkLogin(ADDRESS, "another@example.com"));
        assertRejected(() -> limiter.checkLogin(ADDRESS, "another@example.com"), 6);
    }

    @Test
    void theSixthLoginInAMinuteAgainstOneEmailIsRejectedFromAnyAddressAndInAnyCase() {
        for (int i = 0; i < 5; i++) {
            limiter.checkLogin("203.0.113." + i, i % 2 == 0 ? "victim@example.com" : "  VICTIM@Example.com ");
        }

        assertRejected(() -> limiter.checkLogin("198.51.100.1", "Victim@example.com"), 12);
    }

    @Test
    void anAttemptRejectedByTheAddressLimitDoesNotCountAgainstTheAccount() {
        for (int i = 0; i < 10; i++) {
            limiter.checkLogin(ADDRESS, "other" + i + "@example.com");
        }
        for (int i = 0; i < 20; i++) {
            assertRejected(() -> limiter.checkLogin(ADDRESS, "victim@example.com"), 6);
        }

        // Otherwise an attacker blocked by address would still lock the victim out
        assertAllowed(() -> limiter.checkLogin("198.51.100.1", "victim@example.com"));
    }

    @Test
    void theSixthRegistrationInAnHourFromOneAddressIsRejected() {
        for (int i = 0; i < 5; i++) {
            limiter.checkRegistration(ADDRESS);
        }

        assertRejected(() -> limiter.checkRegistration(ADDRESS), 720);
        assertAllowed(() -> limiter.checkRegistration("198.51.100.1"));
    }

    @Test
    void theThirtyFirstRefreshInAMinuteFromOneAddressIsRejected() {
        for (int i = 0; i < 30; i++) {
            limiter.checkRefresh(ADDRESS);
        }

        assertRejected(() -> limiter.checkRefresh(ADDRESS), 2);
    }

    @Test
    void theSixthPasswordChangeInFifteenMinutesForOneUserIsRejectedFromAnyAddress() {
        UUID user = UUID.randomUUID();
        for (int i = 0; i < 5; i++) {
            limiter.checkPasswordChange(user, "203.0.113." + i);
        }

        // A token every 3 minutes
        assertRejected(() -> limiter.checkPasswordChange(user, "198.51.100.1"), 180);
        assertAllowed(() -> limiter.checkPasswordChange(UUID.randomUUID(), ADDRESS));
    }

    @Test
    void theEleventhEmailVerificationInAMinuteFromOneAddressIsRejected() {
        for (int i = 0; i < 10; i++) {
            limiter.checkVerifyEmail(ADDRESS);
        }

        assertRejected(() -> limiter.checkVerifyEmail(ADDRESS), 6);
        assertAllowed(() -> limiter.checkVerifyEmail("198.51.100.1"));
    }

    @Test
    void theSixthVerificationResendInAnHourFromOneAddressIsRejected() {
        for (int i = 0; i < 5; i++) {
            limiter.checkResendVerification(ADDRESS, "user" + i + "@example.com");
        }

        // A token every 12 minutes: 5 per hour
        assertRejected(() -> limiter.checkResendVerification(ADDRESS, "another@example.com"), 720);
        assertAllowed(() -> limiter.checkResendVerification("198.51.100.1", "another@example.com"));
    }

    @Test
    void theFourthVerificationResendInAnHourForOneEmailIsRejectedFromAnyAddressAndInAnyCase(CapturedOutput output) {
        for (int i = 0; i < 3; i++) {
            limiter.checkResendVerification(
                    "203.0.113." + i, i % 2 == 0 ? "victim@example.com" : "  VICTIM@Example.com ");
        }

        // The hash travels as a key-value pair of the event, which the plain console pattern does not print: read the
        // event itself
        Logger logger = (Logger) LoggerFactory.getLogger(AuthRateLimiter.class);
        ListAppender<ILoggingEvent> events = new ListAppender<>();
        events.start();
        logger.addAppender(events);
        try {
            // A token every 20 minutes: 3 per hour
            assertRejected(() -> limiter.checkResendVerification("198.51.100.1", "Victim@example.com"), 1200);
        } finally {
            logger.detachAppender(events);
        }

        assertThat(events.list)
                .singleElement()
                .satisfies(event -> assertThat(event.getKeyValuePairs())
                        .anySatisfy(pair -> {
                            assertThat(pair.key).isEqualTo("event.reason");
                            assertThat(pair.value).isEqualTo("resend-verification-per-email");
                        })
                        .anySatisfy(pair -> {
                            assertThat(pair.key).isEqualTo("user.email.hash");
                            assertThat(pair.value).isEqualTo(EmailHash.of("victim@example.com"));
                        }));
        assertThat(output).contains("resend-verification-per-email").doesNotContain("victim@example.com");
    }

    @Test
    void theSixthPasswordResetRequestInAnHourFromOneAddressIsRejected() {
        for (int i = 0; i < 5; i++) {
            limiter.checkPasswordReset(ADDRESS, "user" + i + "@example.com");
        }

        // A token every 12 minutes: 5 per hour
        assertRejected(() -> limiter.checkPasswordReset(ADDRESS, "another@example.com"), 720);
        assertAllowed(() -> limiter.checkPasswordReset("198.51.100.1", "another@example.com"));
    }

    @Test
    void theFourthPasswordResetRequestInAnHourForOneEmailIsRejectedFromAnyAddressAndInAnyCase(CapturedOutput output) {
        for (int i = 0; i < 3; i++) {
            limiter.checkPasswordReset("203.0.113." + i, i % 2 == 0 ? "victim@example.com" : "  VICTIM@Example.com ");
        }

        Logger logger = (Logger) LoggerFactory.getLogger(AuthRateLimiter.class);
        ListAppender<ILoggingEvent> events = new ListAppender<>();
        events.start();
        logger.addAppender(events);
        try {
            // A token every 20 minutes: 3 per hour
            assertRejected(() -> limiter.checkPasswordReset("198.51.100.1", "Victim@example.com"), 1200);
        } finally {
            logger.detachAppender(events);
        }

        assertThat(events.list)
                .singleElement()
                .satisfies(event -> assertThat(event.getKeyValuePairs())
                        .anySatisfy(pair -> {
                            assertThat(pair.key).isEqualTo("event.reason");
                            assertThat(pair.value).isEqualTo("password-reset-per-email");
                        })
                        .anySatisfy(pair -> {
                            assertThat(pair.key).isEqualTo("user.email.hash");
                            assertThat(pair.value).isEqualTo(EmailHash.of("victim@example.com"));
                        }));
        assertThat(output).contains("password-reset-per-email").doesNotContain("victim@example.com");
    }

    @Test
    void aPasswordResetRequestRejectedByTheAddressLimitDoesNotCountAgainstTheEmail() {
        for (int i = 0; i < 5; i++) {
            limiter.checkPasswordReset(ADDRESS, "other" + i + "@example.com");
        }
        for (int i = 0; i < 20; i++) {
            assertRejected(() -> limiter.checkPasswordReset(ADDRESS, "victim@example.com"), 720);
        }

        assertAllowed(() -> limiter.checkPasswordReset("198.51.100.1", "victim@example.com"));
    }

    @Test
    void theEleventhPasswordResetConfirmationInAMinuteFromOneAddressIsRejected() {
        for (int i = 0; i < 10; i++) {
            limiter.checkPasswordResetConfirm(ADDRESS);
        }

        assertRejected(() -> limiter.checkPasswordResetConfirm(ADDRESS), 6);
        assertAllowed(() -> limiter.checkPasswordResetConfirm("198.51.100.1"));
        // The request and the confirmation are different limits
        assertAllowed(() -> limiter.checkPasswordReset(ADDRESS, "ana@example.com"));
    }

    @Test
    void theLimitsAreIndependent() {
        for (int i = 0; i < 5; i++) {
            limiter.checkRegistration(ADDRESS);
        }

        assertAllowed(() -> limiter.checkLogin(ADDRESS, "ana@example.com"));
        assertAllowed(() -> limiter.checkRefresh(ADDRESS));
    }

    @Test
    void anIpv6ClientIsLimitedByItsSlash64() {
        for (int i = 1; i <= 10; i++) {
            limiter.checkLogin("2001:db8:1:2::" + Integer.toHexString(i), "user" + i + "@example.com");
        }

        assertRejected(() -> limiter.checkLogin("2001:db8:1:2:ffff:ffff:ffff:ffff", "user@example.com"), 6);
        assertAllowed(() -> limiter.checkLogin("2001:db8:1:3::1", "user@example.com"));
    }

    @ParameterizedTest
    @CsvSource({
        "203.0.113.10,                   203.0.113.10",
        "::ffff:203.0.113.10,            203.0.113.10",
        "2001:db8:1:2::1,                20010db800010002/64",
        "2001:0db8:0001:0002:aaaa::ffff, 20010db800010002/64",
        "0:0:0:0:0:0:0:1,                0000000000000000/64",
        "not-an-address,                 not-an-address"
    })
    void keysAddresses(String address, String key) {
        assertThat(AuthRateLimiter.addressKey(address)).isEqualTo(key);
    }

    @Test
    void logsOneSecurityEventPerBurstWithoutTheEmail(CapturedOutput output) {
        for (int i = 0; i < 5; i++) {
            limiter.checkLogin("203.0.113." + i, "victim@example.com");
        }
        for (int i = 0; i < 3; i++) {
            assertRejected(() -> limiter.checkLogin("198.51.100.1", "victim@example.com"), 12);
        }

        assertThat(output.getAll().lines().filter(line -> line.contains("Rate limit login-per-email reached")))
                .hasSize(1);
        assertThat(output).doesNotContain("victim@example.com");

        clock.advance(Duration.ofSeconds(12));
        assertAllowed(() -> limiter.checkLogin("198.51.100.1", "victim@example.com"));
        assertRejected(() -> limiter.checkLogin("198.51.100.1", "victim@example.com"), 12);

        assertThat(output.getAll().lines().filter(line -> line.contains("Rate limit login-per-email reached")))
                .hasSize(2);
    }

    @Test
    void forgetsIdleKeysOnlyOnceTheirBucketIsFullAgain() {
        for (int i = 0; i < 5; i++) {
            limiter.checkRegistration(ADDRESS);
        }

        // A token every 12 minutes: after 59 the bucket holds 4 and is 1 minute away from the fifth. A bucket forgotten
        // too early would come back full, with 5
        clock.advance(Duration.ofMinutes(59));
        for (int i = 0; i < 4; i++) {
            limiter.checkRegistration(ADDRESS);
        }
        assertRejected(() -> limiter.checkRegistration(ADDRESS), 60);
    }

    private static void assertRejected(Executable check, long retryAfterSeconds) {
        assertThatThrownBy(check::execute)
                .isInstanceOfSatisfying(
                        RateLimitExceededException.class,
                        ex -> assertThat(ex.retryAfterSeconds()).isEqualTo(retryAfterSeconds));
    }

    private static void assertAllowed(Executable check) {
        assertThatCode(check::execute).doesNotThrowAnyException();
    }
}
