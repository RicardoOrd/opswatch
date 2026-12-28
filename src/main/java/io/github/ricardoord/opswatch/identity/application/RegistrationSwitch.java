package io.github.ricardoord.opswatch.identity.application;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Whether registration is open: the single row of {@code registration_settings}, which the operator changes by SQL
 * (docs/devops/runbook.md). Read on every registration and never kept: closing it takes effect at once, in every
 * instance, with no restart. A missing row counts as closed: if the table was emptied, nobody can register until someone
 * says so.
 */
@Component
class RegistrationSwitch {

    private final JdbcClient jdbc;

    RegistrationSwitch(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    boolean isOpen() {
        return jdbc.sql("SELECT registration_open FROM registration_settings WHERE id = 1")
                .query(Boolean.class)
                .optional()
                .orElse(false);
    }
}
