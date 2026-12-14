package io.github.ricardoord.opswatch.monitoring.engine;

/**
 * Who lets the claim run a check against a host: {@link CheckClaimer} asks for a permit for each monitor it takes,
 * inside its transaction, and returns it if it cannot build the request after all.
 */
interface HostAdmission {

    /** Admits everything: no limit per host. */
    HostAdmission ALL = new HostAdmission() {
        @Override
        public boolean tryAcquire(String host) {
            return true;
        }

        @Override
        public void release(String host) {}
    };

    /** @return false if the host has no permit free: the monitor is deferred, not run */
    boolean tryAcquire(String host);

    void release(String host);
}
