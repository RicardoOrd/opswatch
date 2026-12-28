package io.github.ricardoord.opswatch.identity.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import io.github.ricardoord.opswatch.shared.error.DomainException;
import io.github.ricardoord.opswatch.shared.error.ProblemCode;
import io.github.ricardoord.opswatch.shared.id.IdGenerator;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;

/** What the registration decides before it touches the account, the password or the database (OW-061). */
class RegistrationServiceTest {

    private static final String ADDRESS = "203.0.113.7";

    private final UserRepository users = mock(UserRepository.class);
    private final PasswordEncoder passwordEncoder = mock(PasswordEncoder.class);
    private final RegistrationSwitch registrationSwitch = mock(RegistrationSwitch.class);
    private final CommonPasswords commonPasswords = mock(CommonPasswords.class);
    private final RegistrationNotices notices = mock(RegistrationNotices.class);
    private final TransactionTemplate transactions = mock(TransactionTemplate.class);
    private final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    private final Clock clock = Clock.fixed(Instant.parse("2026-12-28T10:00:00Z"), ZoneOffset.UTC);
    private final RegistrationService registration = new RegistrationService(
            users,
            passwordEncoder,
            registrationSwitch,
            commonPasswords,
            notices,
            new IdGenerator(clock),
            clock,
            transactions,
            events);

    /** Neither the password rules, nor the hash, nor the email, nor a transaction: the answer costs nothing. */
    @Test
    void closedItRejectsBeforeLookingAtThePasswordTheEmailOrTheHash() {
        when(registrationSwitch.isOpen()).thenReturn(false);

        assertThatThrownBy(() -> registration.register("ana@example.com", "Ana", "qwertyqwerty", ADDRESS))
                .isInstanceOf(RegistrationClosedException.class)
                .hasMessage("Registration is closed.")
                .extracting(ex -> ((DomainException) ex).code())
                .isEqualTo(ProblemCode.REGISTRATION_CLOSED);

        verifyNoInteractions(passwordEncoder, commonPasswords, users, notices, transactions, events);
    }

    @Test
    void theRejectionLeavesASecurityEventWithTheAddressAndNeitherTheEmailNorItsHash() {
        when(registrationSwitch.isOpen()).thenReturn(false);
        Logger logger = (Logger) LoggerFactory.getLogger(RegistrationService.class);
        ListAppender<ILoggingEvent> logged = new ListAppender<>();
        logged.start();
        logger.addAppender(logged);
        try {
            assertThatThrownBy(
                            () -> registration.register("victim@example.com", "Ana", "correct horse battery", ADDRESS))
                    .isInstanceOf(RegistrationClosedException.class);
        } finally {
            logger.detachAppender(logged);
        }

        assertThat(logged.list).singleElement().satisfies(event -> {
            assertThat(event.getKeyValuePairs())
                    .extracting(pair -> pair.key, pair -> String.valueOf(pair.value))
                    .containsExactlyInAnyOrder(
                            tuple("event.category", "security"),
                            tuple("event.action", "auth.register.rejected"),
                            tuple("event.outcome", "closed"),
                            tuple("client.address", ADDRESS));
            assertThat(event.getFormattedMessage()).doesNotContain("victim");
        });
    }
}
