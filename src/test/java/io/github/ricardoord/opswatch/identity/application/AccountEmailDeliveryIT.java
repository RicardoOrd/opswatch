package io.github.ricardoord.opswatch.identity.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.TestMailServer;
import io.github.ricardoord.opswatch.identity.TestEmails;
import io.github.ricardoord.opswatch.shared.mail.MailMessage;
import io.github.ricardoord.opswatch.shared.mail.MailSendException;
import io.github.ricardoord.opswatch.shared.mail.MailTransport;
import jakarta.mail.internet.MimeMessage;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * The account emails inside the running application, with the SMTP server of {@code TestMailServer} behind a spy that
 * can fail (OW-037): they leave after the commit, on another thread and outside any transaction, and with the SMTP
 * server down the email arrives in the retry of the failed publication, with another token.
 *
 * <p>Its own Spring context, with the retry job on and short waits: the {@code test} profile turns the job off, because
 * it would resubmit the failed publications that other tests leave in the shared database. The context is closed after
 * the class for the same reason: a cached one would keep the job running during the next tests.
 */
@IntegrationTest
@TestPropertySource(
        properties = {
            "opswatch.events.retry.enabled=true",
            "opswatch.events.retry.interval=500ms",
            "opswatch.events.retry.backoff=1s"
        })
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class AccountEmailDeliveryIT {

    private static final String PASSWORD = "correct horse battery";
    private static final Duration WAIT = Duration.ofSeconds(90);

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @MockitoSpyBean
    private MailTransport mail;

    @Test
    void sendsAfterTheCommitOnAnotherThreadAndOutsideAnyTransaction() {
        String email = uniqueEmail();
        Thread test = Thread.currentThread();
        List<String> observations = new CopyOnWriteArrayList<>();
        doAnswer(invocation -> {
                    observations.add("transaction=" + TransactionSynchronizationManager.isActualTransactionActive());
                    observations.add("sameThread=" + (Thread.currentThread() == test));
                    // The account exists and is committed by the time the email goes out
                    observations.add("committed=" + accountExists(email));
                    return invocation.callRealMethod();
                })
                .when(mail)
                .send(any(MailMessage.class));

        assertThat(register(email)).hasStatus(202);

        TestMailServer.awaitMessageTo(email, WAIT);
        assertThat(observations).containsExactly("transaction=false", "sameThread=false", "committed=true");
        awaitCompleted(email);
    }

    /** The acceptance criterion: with the SMTP server down the email arrives when it is back, through the retry. */
    @Test
    void withTheSmtpServerDownTheEmailArrivesInTheRetryWithAnotherTokenAndTheFirstOneDies() {
        String email = uniqueEmail();
        AtomicBoolean down = new AtomicBoolean(true);
        List<MailMessage> failed = new CopyOnWriteArrayList<>();
        doAnswer(invocation -> {
                    MailMessage message = invocation.getArgument(0);
                    if (message.to().contains(email) && down.getAndSet(false)) {
                        failed.add(message);
                        throw new MailSendException("SMTP server unreachable", null);
                    }
                    return invocation.callRealMethod();
                })
                .when(mail)
                .send(any(MailMessage.class));

        assertThat(register(email)).hasStatus(202);

        MimeMessage delivered = TestMailServer.awaitMessageTo(email, WAIT);
        assertThat(TestMailServer.messagesTo(email)).hasSize(1);
        String lost = tokenOf(failed.getFirst());
        String received = TestEmails.verificationToken(delivered);
        assertThat(received).isNotEqualTo(lost);
        assertThat(verify(lost)).hasStatus(400);
        assertThat(verify(lost)).bodyJson().extractingPath("$.code").isEqualTo("invalid-token");
        assertThat(verify(received)).hasStatus(204);
        assertThat(login(email)).hasStatus(200);
        awaitCompleted(email);
    }

    /** The warning goes through the same registry: with the server down it arrives in the retry too, once. */
    @Test
    void theWarningToARegisteredEmailAlsoSurvivesTheServerBeingDown() {
        String email = uniqueEmail();
        assertThat(register(email)).hasStatus(202);
        Awaitility.await()
                .atMost(WAIT)
                .until(() -> !TestMailServer.messagesTo(email).isEmpty());
        AtomicBoolean down = new AtomicBoolean(true);
        doAnswer(invocation -> {
                    MailMessage message = invocation.getArgument(0);
                    if (message.to().contains(email) && down.getAndSet(false)) {
                        throw new MailSendException("SMTP server unreachable", null);
                    }
                    return invocation.callRealMethod();
                })
                .when(mail)
                .send(any(MailMessage.class));

        assertThat(register(email)).hasStatus(202);

        Awaitility.await()
                .atMost(WAIT)
                .until(() -> TestMailServer.messagesTo(email).size() == 2);
        assertThat(TestEmails.subject(TestMailServer.messagesTo(email).get(1)))
                .isEqualTo("Someone tried to register with your OpsWatch email address");
    }

    private static String tokenOf(MailMessage message) {
        Matcher matcher = Pattern.compile("ovt_[A-Za-z0-9_-]{43}").matcher(message.text());
        assertThat(matcher.find()).isTrue();
        return matcher.group();
    }

    private boolean accountExists(String email) {
        Integer count = jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, email);
        return count != null && count > 0;
    }

    /** The registry archives the publication once its listener completes, and leaves none of the account pending. */
    private void awaitCompleted(String email) {
        String userId = jdbc.queryForObject("SELECT id::text FROM users WHERE email = ?", String.class, email);
        Awaitility.await().atMost(WAIT).untilAsserted(() -> {
            assertThat(jdbc.queryForObject(
                            "SELECT count(*) FROM event_publication WHERE serialized_event LIKE ?",
                            Integer.class,
                            "%" + userId + "%"))
                    .isZero();
            assertThat(jdbc.queryForObject(
                            "SELECT count(*) FROM event_publication_archive WHERE serialized_event LIKE ?",
                            Integer.class,
                            "%" + userId + "%"))
                    .isPositive();
        });
    }

    private MvcTestResult register(String email) {
        return mvc.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "displayName": "Ana", "password": "%s"}
                        """.formatted(email, PASSWORD))
                .exchange();
    }

    private MvcTestResult verify(String token) {
        return mvc.post()
                .uri("/api/v1/auth/verify-email")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\": \"%s\"}".formatted(token))
                .exchange();
    }

    private MvcTestResult login(String email) {
        return mvc.post()
                .uri("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}
                        """.formatted(email, PASSWORD))
                .exchange();
    }
}
