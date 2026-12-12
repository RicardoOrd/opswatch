package io.github.ricardoord.opswatch.audit.application;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The audit log part of {@code opswatch.retention} (docs/devops/environments.md#retención). The schedule is
 * {@code opswatch.retention.cron}, read by {@link AuditLogRetentionJob}.
 *
 * @param auditLog how long an entry is kept
 * @param batchSize rows deleted per transaction
 */
@ConfigurationProperties("opswatch.retention")
public record AuditLogRetentionProperties(
        @DefaultValue("365d") Duration auditLog,
        @DefaultValue("10000") int batchSize) {

    public AuditLogRetentionProperties {
        if (auditLog.isNegative() || auditLog.isZero()) {
            throw new IllegalArgumentException("opswatch.retention.audit-log must be positive");
        }
        if (batchSize < 1) {
            throw new IllegalArgumentException("opswatch.retention.batch-size must be positive");
        }
    }
}
