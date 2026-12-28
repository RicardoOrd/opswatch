package io.github.ricardoord.opswatch.identity.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.aUser;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.ricardoord.opswatch.IntegrationTest;
import io.github.ricardoord.opswatch.identity.domain.User;
import io.github.ricardoord.opswatch.identity.domain.UserRepository;
import java.time.Clock;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The {@code UPDATE users} of the runbook against the application saving the same account at that moment (OW-061):
 * without {@code version = version + 1} the save of whoever loaded the account before writes {@code ACTIVE} back over
 * {@code DISABLED}, and the operator's decision is lost without a trace.
 */
@IntegrationTest
class AccountDisablingIT {

    private static final String RUNBOOK_UPDATE = """
            UPDATE users SET status = 'DISABLED', version = version + 1, updated_at = now()
            WHERE id = ? AND status = 'ACTIVE'""";

    /** The same statement without the version: what the runbook said before this issue. */
    private static final String UPDATE_WITHOUT_VERSION =
            "UPDATE users SET status = 'DISABLED', updated_at = now() WHERE id = ? AND status = 'ACTIVE'";

    @Autowired
    private UserRepository users;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private Clock clock;

    @Test
    void aSimultaneousSaveFailsInsteadOfEnablingTheAccountAgain() {
        UUID id = users.saveAndFlush(aUser().verified().build()).id();

        assertThatThrownBy(() -> saveWhileTheOperatorRuns(id, RUNBOOK_UPDATE))
                .isInstanceOf(ObjectOptimisticLockingFailureException.class);

        assertThat(statusOf(id)).isEqualTo("DISABLED");
    }

    /** The control of the test above: without the version the save goes through, and the account is active again. */
    @Test
    void withoutTheVersionTheSimultaneousSaveEnablesTheAccountAgain() {
        UUID id = users.saveAndFlush(aUser().verified().build()).id();

        saveWhileTheOperatorRuns(id, UPDATE_WITHOUT_VERSION);

        assertThat(statusOf(id)).isEqualTo("ACTIVE");
    }

    /** The application loads the account, the operator commits, and then the application saves what it changed. */
    private void saveWhileTheOperatorRuns(UUID id, String operatorUpdate) {
        TransactionTemplate application = new TransactionTemplate(transactionManager);
        TransactionTemplate operator = new TransactionTemplate(transactionManager);
        operator.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        application.executeWithoutResult(status -> {
            User user = users.findById(id).orElseThrow();
            operator.executeWithoutResult(
                    inner -> assertThat(jdbc.update(operatorUpdate, id)).isOne());
            // Any save of the account: a profile change, a verification, a new password
            user.rename("Ana María", clock);
            users.saveAndFlush(user);
        });
    }

    private String statusOf(UUID id) {
        return jdbc.queryForObject("SELECT status FROM users WHERE id = ?", String.class, id);
    }
}
