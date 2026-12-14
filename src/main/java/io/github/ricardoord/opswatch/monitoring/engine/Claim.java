package io.github.ricardoord.opswatch.monitoring.engine;

import java.util.List;

/**
 * What a committed claim left to this instance.
 *
 * @param checks ready to run, each with the permit of its host taken
 * @param deferred monitors taken but not run, because their host had no permit free: they stay scheduled, a few
 *     seconds from now
 */
record Claim(List<ClaimedCheck> checks, int deferred) {

    Claim {
        checks = List.copyOf(checks);
        if (deferred < 0) {
            throw new IllegalArgumentException("deferred must not be negative");
        }
    }
}
