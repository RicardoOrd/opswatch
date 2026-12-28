package io.github.ricardoord.opswatch.monitoring.application;

import static io.github.ricardoord.opswatch.identity.domain.UserBuilder.uniqueEmail;

import io.github.ricardoord.opswatch.TestHostResolver;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Accounts, organizations and monitors written straight into the tables, for the tests of the suspensions (OW-061):
 * what the operator and the API would leave there, without the cost of signing everybody in. Every call makes fresh ids,
 * so tests sharing the database never see each other's data.
 */
final class SuspendedMonitorsFixtures {

    private static final String URL = "https://" + TestHostResolver.PUBLIC_HOST + "/health";

    /** An organization and its only project. */
    record Org(UUID id, UUID project) {}

    private final JdbcTemplate jdbc;

    SuspendedMonitorsFixtures(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    UUID account(String status) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO users (id, email, display_name, password_hash, email_verified_at, status, created_at, updated_at)
                VALUES (?, ?, 'Ana', '{bcrypt}not-a-real-hash', now(), ?, now(), now())""", id, uniqueEmail(), status);
        return id;
    }

    /** What the operator does: with the {@code version} of the runbook. */
    void disable(UUID account) {
        jdbc.update("UPDATE users SET status = 'DISABLED', version = version + 1 WHERE id = ?", account);
    }

    void reactivate(UUID account) {
        jdbc.update("UPDATE users SET status = 'ACTIVE', version = version + 1 WHERE id = ?", account);
    }

    Org organization() {
        UUID id = UUID.randomUUID();
        UUID project = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO organizations (id, name, created_at, updated_at) VALUES (?, 'CharityLink', now(), now())",
                id);
        jdbc.update("""
                INSERT INTO projects (id, organization_id, name, created_at, updated_at)
                VALUES (?, ?, 'Production', now(), now())""", project, id);
        return new Org(id, project);
    }

    void member(Org org, UUID account, String role) {
        jdbc.update("""
                INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
                VALUES (?, ?, ?, now(), now())""", org.id(), account, role);
    }

    /** Scheduled an hour from now ({@code PENDING}), as a monitor that is running. */
    UUID monitor(Org org, UUID createdBy) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO monitors (id, organization_id, project_id, name, url, created_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, now(), now())""", id, org.id(), org.project(), "Monitor " + id, URL, createdBy);
        jdbc.update("""
                INSERT INTO monitor_state (monitor_id, status_changed_at, next_check_at, updated_at)
                VALUES (?, now(), now() + interval '1 hour', now())""", id);
        return id;
    }

    /** As a pause leaves it. */
    UUID pausedMonitor(Org org, UUID createdBy) {
        UUID id = monitor(org, createdBy);
        pause(id);
        return id;
    }

    void pause(UUID monitor) {
        jdbc.update(
                "UPDATE monitor_state SET status = 'PAUSED', next_check_at = NULL, updated_at = now() WHERE monitor_id = ?",
                monitor);
    }

    /** What a resume does when nobody stops it: {@code PENDING} and scheduled. */
    void forceResume(UUID monitor) {
        jdbc.update("""
                UPDATE monitor_state SET status = 'PENDING', next_check_at = now() + interval '1 hour', updated_at = now()
                WHERE monitor_id = ?""", monitor);
    }

    /** An incident that is open, as the engine leaves it when the monitor goes down. */
    UUID openIncident(Org org, UUID monitor) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO incidents (id, organization_id, project_id, monitor_id, monitor_name, status, cause,
                                       opened_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'Payments API', 'OPEN', 'TIMEOUT', now(), now(), now())""", id, org.id(), org.project(), monitor);
        jdbc.update("UPDATE monitor_state SET status = 'DOWN' WHERE monitor_id = ?", monitor);
        return id;
    }
}
