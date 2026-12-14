package io.github.ricardoord.opswatch.monitoring.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/** The permits per host: never more than the limit, and nothing left behind. */
class HostPermitsTest {

    private final HostPermits permits = new HostPermits(2);

    @Test
    void grantsUpToTheLimitAndRefusesTheNext() {
        assertThat(permits.tryAcquire("a.example.com")).isTrue();
        assertThat(permits.tryAcquire("a.example.com")).isTrue();

        assertThat(permits.tryAcquire("a.example.com")).isFalse();
        assertThat(permits.taken("a.example.com")).isEqualTo(2);
    }

    @Test
    void grantsAgainOnceOneIsReleased() {
        permits.tryAcquire("a.example.com");
        permits.tryAcquire("a.example.com");

        permits.release("a.example.com");

        assertThat(permits.tryAcquire("a.example.com")).isTrue();
        assertThat(permits.tryAcquire("a.example.com")).isFalse();
    }

    @Test
    void forgetsAHostWhenItsLastPermitComesBack() {
        permits.tryAcquire("a.example.com");
        permits.tryAcquire("b.example.com");
        assertThat(permits.hosts()).isEqualTo(2);

        permits.release("a.example.com");
        permits.release("b.example.com");

        assertThat(permits.hosts()).isZero();
    }

    @Test
    void aFullHostDoesNotAffectAnother() {
        permits.tryAcquire("a.example.com");
        permits.tryAcquire("a.example.com");

        assertThat(permits.tryAcquire("b.example.com")).isTrue();
        assertThat(permits.taken("b.example.com")).isOne();
    }

    @Test
    void aRefusalTakesNothing() {
        permits.tryAcquire("a.example.com");
        permits.tryAcquire("a.example.com");

        permits.tryAcquire("a.example.com");
        permits.release("a.example.com");
        permits.release("a.example.com");

        assertThat(permits.hosts()).isZero();
    }

    @Test
    void releasingMoreThanWasTakenIsABug() {
        assertThatIllegalStateException().isThrownBy(() -> permits.release("a.example.com"));

        permits.tryAcquire("a.example.com");
        permits.release("a.example.com");
        assertThatIllegalStateException().isThrownBy(() -> permits.release("a.example.com"));
        assertThat(permits.hosts()).isZero();
    }

    @Test
    void theLimitMustBeAtLeastOne() {
        assertThatIllegalArgumentException().isThrownBy(() -> new HostPermits(0));
    }

    @Test
    void withManyThreadsAtOnceTheCountNeverPassesTheLimit() throws Exception {
        int limit = 7;
        int threads = 32;
        HostPermits shared = new HostPermits(limit);
        AtomicInteger holding = new AtomicInteger();
        AtomicInteger highest = new AtomicInteger();
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        try {
            List<Future<?>> done = new ArrayList<>();
            for (int t = 0; t < threads; t++) {
                done.add(pool.submit(() -> {
                    go.await();
                    for (int i = 0; i < 2_000; i++) {
                        if (shared.tryAcquire("a.example.com")) {
                            highest.accumulateAndGet(holding.incrementAndGet(), Math::max);
                            holding.decrementAndGet();
                            shared.release("a.example.com");
                        }
                    }
                    return null;
                }));
            }
            go.countDown();
            for (Future<?> each : done) {
                each.get(30, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }

        assertThat(highest.get()).isBetween(1, limit);
        assertThat(shared.hosts()).isZero();
    }
}
