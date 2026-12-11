package io.github.ricardoord.opswatch.identity.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.aUser;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import io.github.ricardoord.opswatch.identity.PasswordChanged;
import io.github.ricardoord.opswatch.identity.PasswordResetRequested;
import io.github.ricardoord.opswatch.identity.domain.RevocationReason;
import io.github.ricardoord.opswatch.identity.domain.User;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import io.github.ricardoord.opswatch.shared.error.InvalidFieldException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionOperations;

/**
 * The rules of the password reset, with the collaborators replaced. Through the API, with PostgreSQL, the emails and
 * the real sessions, in PasswordResetApiIT.
 */
class PasswordResetServiceTest {

    private static final String NEW_PASSWORD = "another long passphrase";
    private static final String TOKEN = "ort_" + "A".repeat(43);
    private static final String ADDRESS = "203.0.113.7";

    private final PasswordEncoder passwordEncoder = mock(PasswordEncoder.class);
    private final UserRepository users = mock(UserRepository.class);
    private final AccountTokens accountTokens = mock(AccountTokens.class);
    private final RefreshTokenService refreshTokens = mock(RefreshTokenService.class);
    private final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    private final PasswordResetService service = new PasswordResetService(
            users,
            accountTokens,
            passwordEncoder,
            new CommonPasswords(List.of("qwertyqwerty")),
            refreshTokens,
            TransactionOperations.withoutTransaction(),
            Clock.fixed(Instant.parse("2026-12-11T12:00:00Z"), ZoneOffset.UTC),
            events);

    @Test
    void theRequestPublishesTheEventForAnActiveAccountVerifiedOrNot() {
        User unverified = aUser().build();
        User verified = aUser().verified().build();
        given(users.findByEmail(unverified.email())).willReturn(Optional.of(unverified));
        given(users.findByEmail(verified.email())).willReturn(Optional.of(verified));

        service.request(unverified.email(), ADDRESS);
        service.request(verified.email(), ADDRESS);

        verify(events).publishEvent(new PasswordResetRequested(unverified.id()));
        verify(events).publishEvent(new PasswordResetRequested(verified.id()));
    }

    @Test
    void theRequestLooksUpTheNormalizedEmail() {
        User user = aUser().withEmail("ana@example.com").build();
        given(users.findByEmail("ana@example.com")).willReturn(Optional.of(user));

        service.request("  ANA@Example.com ", ADDRESS);

        verify(events).publishEvent(new PasswordResetRequested(user.id()));
    }

    @Test
    void theRequestPublishesNothingForADisabledOrUnknownAccount() {
        User disabled = aUser().disabled().build();
        given(users.findByEmail(disabled.email())).willReturn(Optional.of(disabled));

        service.request(disabled.email(), ADDRESS);
        service.request("nobody@example.com", ADDRESS);

        verifyNoInteractions(events);
    }

    @Test
    void aMalformedTokenIsRejectedWithoutBcryptOrTheDatabase() {
        for (String token : List.of("not-a-token", "ort_", "ovt_" + "A".repeat(43), "A".repeat(43))) {
            assertThatThrownBy(() -> service.confirm(token, NEW_PASSWORD, ADDRESS))
                    .isInstanceOf(InvalidTokenException.class);
        }

        verifyNoInteractions(passwordEncoder, accountTokens, users, refreshTokens, events);
    }

    @Test
    void aCommonPasswordIsRejectedBeforeSpendingTheToken() {
        assertThatThrownBy(() -> service.confirm(TOKEN, "QwertyQwerty", ADDRESS))
                .isInstanceOfSatisfying(InvalidFieldException.class, ex -> {
                    assertThat(ex.getMessage()).isEqualTo(CommonPasswords.MESSAGE);
                });

        verifyNoInteractions(passwordEncoder, accountTokens, users, refreshTokens, events);
    }

    @Test
    void confirmingSetsThePasswordVerifiesTheEmailAndEndsEverySession() {
        User user = aUser().build();
        given(passwordEncoder.encode(NEW_PASSWORD)).willReturn("{bcrypt}new-hash");
        given(accountTokens.consume(TOKEN, AccountTokenPurpose.RESET_PASSWORD)).willReturn(user.id());
        given(users.findById(user.id())).willReturn(Optional.of(user));
        given(refreshTokens.revokeAllOf(user.id(), RevocationReason.PASSWORD_CHANGED))
                .willReturn(2);

        service.confirm(TOKEN, NEW_PASSWORD, ADDRESS);

        assertThat(user.passwordHash()).isEqualTo("{bcrypt}new-hash");
        assertThat(user.emailVerifiedAt()).isNotNull();
        verify(accountTokens).invalidateUnused(user.id(), AccountTokenPurpose.RESET_PASSWORD);
        verify(refreshTokens).revokeAllOf(user.id(), RevocationReason.PASSWORD_CHANGED);
        verify(events).publishEvent(new PasswordChanged(user.id()));
    }

    @Test
    void confirmingKeepsTheFirstVerificationMomentOfAVerifiedAccount() {
        User user = aUser().verified().build();
        Instant verifiedAt = user.emailVerifiedAt();
        given(passwordEncoder.encode(NEW_PASSWORD)).willReturn("{bcrypt}new-hash");
        given(accountTokens.consume(TOKEN, AccountTokenPurpose.RESET_PASSWORD)).willReturn(user.id());
        given(users.findById(user.id())).willReturn(Optional.of(user));

        service.confirm(TOKEN, NEW_PASSWORD, ADDRESS);

        assertThat(user.emailVerifiedAt()).isEqualTo(verifiedAt);
    }

    @Test
    void aDisabledOrMissingAccountIsAnInvalidTokenAndChangesNothing() {
        User disabled = aUser().disabled().build();
        String hash = disabled.passwordHash();
        given(passwordEncoder.encode(NEW_PASSWORD)).willReturn("{bcrypt}new-hash");
        given(accountTokens.consume(TOKEN, AccountTokenPurpose.RESET_PASSWORD)).willReturn(disabled.id());
        given(users.findById(disabled.id())).willReturn(Optional.of(disabled));

        assertThatThrownBy(() -> service.confirm(TOKEN, NEW_PASSWORD, ADDRESS))
                .isInstanceOf(InvalidTokenException.class);
        given(users.findById(disabled.id())).willReturn(Optional.empty());
        assertThatThrownBy(() -> service.confirm(TOKEN, NEW_PASSWORD, ADDRESS))
                .isInstanceOf(InvalidTokenException.class);

        assertThat(disabled.passwordHash()).isEqualTo(hash);
        assertThat(disabled.emailVerifiedAt()).isNull();
        verify(refreshTokens, never()).revokeAllOf(disabled.id(), RevocationReason.PASSWORD_CHANGED);
        verifyNoInteractions(events);
    }

    @Test
    void anInvalidTokenFromTheDatabaseIsPassedOn() {
        given(passwordEncoder.encode(NEW_PASSWORD)).willReturn("{bcrypt}new-hash");
        given(accountTokens.consume(TOKEN, AccountTokenPurpose.RESET_PASSWORD)).willThrow(new InvalidTokenException());

        assertThatThrownBy(() -> service.confirm(TOKEN, NEW_PASSWORD, ADDRESS))
                .isInstanceOf(InvalidTokenException.class);

        verifyNoInteractions(users, refreshTokens, events);
    }

    @Test
    void theHashIsOfTheRealEncoderNotTheMockWhenWiredWithBcrypt() {
        // A smoke test of the wiring with the real encoder, at the cost the tests use
        PasswordEncoder bcrypt = new BCryptPasswordEncoder(4);
        PasswordResetService real = new PasswordResetService(
                users,
                accountTokens,
                bcrypt,
                new CommonPasswords(List.of("qwertyqwerty")),
                refreshTokens,
                TransactionOperations.withoutTransaction(),
                Clock.fixed(Instant.parse("2026-12-11T12:00:00Z"), ZoneOffset.UTC),
                events);
        User user = aUser().build();
        given(accountTokens.consume(TOKEN, AccountTokenPurpose.RESET_PASSWORD)).willReturn(user.id());
        given(users.findById(user.id())).willReturn(Optional.of(user));

        real.confirm(TOKEN, NEW_PASSWORD, ADDRESS);

        assertThat(bcrypt.matches(NEW_PASSWORD, user.passwordHash())).isTrue();
    }
}
