package io.github.ricardoord.opswatch.monitoring.engine;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The checks in flight against each target host, in this instance: a counter per host that goes away when it reaches
 * zero, so the map holds only hosts with checks running. Only {@link CheckDispatcher} asks for permits, under its
 * lock; each check returns its own when it ends, from its own thread.
 */
final class HostPermits {

    private final int limit;
    private final ConcurrentHashMap<String, Integer> held = new ConcurrentHashMap<>();

    /** @param limit permits per host, at least 1 */
    HostPermits(int limit) {
        if (limit < 1) {
            throw new IllegalArgumentException("limit must be at least 1");
        }
        this.limit = limit;
    }

    /** @return false if the host already has {@code limit} permits taken */
    boolean tryAcquire(String host) {
        AtomicBoolean granted = new AtomicBoolean();
        held.compute(host, (key, taken) -> {
            int current = taken == null ? 0 : taken;
            if (current >= limit) {
                return taken;
            }
            granted.set(true);
            return current + 1;
        });
        return granted.get();
    }

    /** @throws IllegalStateException if the host has none taken: a bug of the caller, not a state to absorb */
    void release(String host) {
        held.compute(host, (key, taken) -> {
            if (taken == null) {
                throw new IllegalStateException("No permit taken for the host " + host);
            }
            return taken == 1 ? null : taken - 1;
        });
    }

    /** Permits taken for one host. */
    int taken(String host) {
        return held.getOrDefault(host, 0);
    }

    /** Hosts with at least one permit taken. */
    int hosts() {
        return held.size();
    }
}
