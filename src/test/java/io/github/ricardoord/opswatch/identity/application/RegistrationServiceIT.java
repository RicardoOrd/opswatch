package io.github.ricardoord.opswatch.identity.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.IntegrationTest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.RepeatedTest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

@IntegrationTest
class RegistrationServiceIT {

    @Autowired
    private RegistrationService registration;

    @Autowired
    private JdbcTemplate jdbc;

    /**
     * Both requests can pass the existence check before either inserts. The unique index then rejects the second
     * INSERT, and the loser takes the path of a registered email: neither throws, one account exists, and the owner
     * gets one warning.
     */
    @RepeatedTest(20)
    void simultaneousRegistrationsWithTheSameEmailCreateOneAccountAndNeitherFails() throws Exception {
        String email = uniqueEmail();
        CountDownLatch start = new CountDownLatch(1);
        List<Future<RegistrationOutcome>> outcomes = new ArrayList<>();

        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            for (String variant : List.of(email, email.toUpperCase(Locale.ROOT))) {
                outcomes.add(executor.submit(() -> {
                    start.await();
                    return registration.register(variant, "Ana", "correct horse battery", "203.0.113.1");
                }));
            }
            start.countDown();
        }

        assertThat(results(outcomes)).containsExactlyInAnyOrder(RegistrationOutcome.NEW, RegistrationOutcome.EXISTING);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, email))
                .isOne();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM registration_notices WHERE user_id = (SELECT id FROM users WHERE email = ?)",
                        Integer.class,
                        email))
                .isOne();
    }

    /** Eight attempts on one registered email at once: the claim of the hour is atomic, so one warning is published. */
    @RepeatedTest(5)
    void simultaneousAttemptsOnARegisteredEmailPublishOneWarning() throws Exception {
        String email = uniqueEmail();
        assertThat(registration.register(email, "Ana", "correct horse battery", "203.0.113.1"))
                .isEqualTo(RegistrationOutcome.NEW);
        String userId = jdbc.queryForObject("SELECT id::text FROM users WHERE email = ?", String.class, email);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<RegistrationOutcome>> outcomes = new ArrayList<>();

        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 8; i++) {
                outcomes.add(executor.submit(() -> {
                    start.await();
                    return registration.register(email, "Ana", "correct horse battery", "203.0.113.1");
                }));
            }
            start.countDown();
        }

        assertThat(results(outcomes)).containsOnly(RegistrationOutcome.EXISTING);
        int warnings = 0;
        for (String table : List.of("event_publication", "event_publication_archive")) {
            Integer rows = jdbc.queryForObject(
                    "SELECT count(*) FROM " + table + " WHERE event_type LIKE ? AND serialized_event LIKE ?",
                    Integer.class,
                    "%RegistrationAttemptedForExistingAccount",
                    "%" + userId + "%");
            warnings += rows == null ? 0 : rows;
        }
        assertThat(warnings).isOne();
    }

    private static List<RegistrationOutcome> results(List<Future<RegistrationOutcome>> outcomes)
            throws InterruptedException, ExecutionException {
        List<RegistrationOutcome> results = new ArrayList<>();
        for (Future<RegistrationOutcome> outcome : outcomes) {
            results.add(outcome.get());
        }
        return results;
    }
}
