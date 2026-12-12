package io.github.ricardoord.opswatch.monitoring;

import java.time.Instant;
import java.util.UUID;

/**
 * A paused monitor is checked again (docs/architecture/events.md). Published in the transaction of the resume and
 * heard synchronously by {@code audit}. Ids only: the payload of an event may end up in the registry tables.
 */
public record MonitorResumed(UUID monitorId, UUID organizationId, UUID projectId, Instant occurredAt, UUID resumedBy) {}
