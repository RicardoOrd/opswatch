package io.github.ricardoord.opswatch.monitoring.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import io.github.ricardoord.opswatch.monitoring.application.CheckResultRecorder;
import io.github.ricardoord.opswatch.monitoring.domain.MonitorSettings;
import io.github.ricardoord.opswatch.monitoring.domain.MonitorSnapshot;
import io.github.ricardoord.opswatch.monitoring.domain.ProbeMethod;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;

/** How much the dispatcher asks the claim for, and when it asks nothing. */
class CheckDispatcherTest {

    private static final String HOST = "api.example.com";

    private final CheckClaimer claimer = mock(CheckClaimer.class);
    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private CheckDispatcher dispatcher = dispatcher(10, 3);

    @AfterEach
    void stop() {
        dispatcher.destroy();
    }

    @Test
    void asksForAsManyAsItHasPermitsFreeUpToTheBatchSize() {
        dispatcher = dispatcher(2, 500);
        dispatcher.start();
        given(claimer.claim(anyInt(), any(HostAdmission.class))).willReturn(new Claim(List.of(), 0));

        dispatcher.dispatch();

        verify(claimer).claim(eq(2), any(HostAdmission.class));
    }

    @Test
    void neverAsksForMoreThanTheBatchSize() {
        dispatcher.start();
        given(claimer.claim(anyInt(), any(HostAdmission.class))).willReturn(new Claim(List.of(), 0));

        dispatcher.dispatch();

        verify(claimer).claim(eq(3), any(HostAdmission.class));
    }

    @Test
    void claimsNothingBeforeItStartsNorAfterItStops() {
        assertThat(dispatcher.dispatch()).isZero();
        dispatcher.start();
        dispatcher.stop();

        assertThat(dispatcher.dispatch()).isZero();
        verify(claimer, never()).claim(anyInt(), any(HostAdmission.class));
    }

    /** The database down: nothing is lost, what is due stays due, and the next dispatch tries again. */
    @Test
    void aClaimThatFailsIsTriedAgainInTheNextDispatch() {
        dispatcher.start();
        given(claimer.claim(anyInt(), any(HostAdmission.class)))
                .willThrow(new DataAccessResourceFailureException("Connection refused"))
                .willReturn(new Claim(List.of(), 0));

        assertThat(dispatcher.dispatch()).isZero();
        assertThat(dispatcher.dispatch()).isZero();

        verify(claimer, times(2)).claim(eq(3), any(HostAdmission.class));
        assertThat(dispatcher.isRunning()).isTrue();
    }

    /** Whatever the check does, its host is free again once it ends: with one permit per host, the next one is granted. */
    @Test
    void theHostPermitComesBackWhenTheCheckEndsWell() {
        dispatcher = dispatcher(10, 3, 1, request -> new HttpObservation.Response(200, Duration.ofMillis(5), 0));
        dispatcher.start();
        List<Boolean> granted = claimsOneCheckOf(HOST);

        dispatcher.dispatch();
        awaitIdle();
        dispatcher.dispatch();
        awaitIdle();

        assertThat(granted).containsExactly(true, true);
    }

    @Test
    void theHostPermitComesBackWhenTheCheckFails() {
        dispatcher = dispatcher(10, 3, 1, request -> {
            throw new IllegalStateException("A bug in the client");
        });
        dispatcher.start();
        List<Boolean> granted = claimsOneCheckOf(HOST);

        dispatcher.dispatch();
        awaitIdle();
        dispatcher.dispatch();
        awaitIdle();

        assertThat(granted).containsExactly(true, true);
    }

    @Test
    void aHostWithItsPermitInUseIsRefusedUntilTheCheckEnds() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        dispatcher = dispatcher(10, 3, 1, request -> {
            awaitQuietly(release);
            return new HttpObservation.Response(200, Duration.ofMillis(5), 0);
        });
        dispatcher.start();
        List<Boolean> granted = claimsOneCheckOf(HOST);

        dispatcher.dispatch();
        dispatcher.dispatch();
        release.countDown();
        awaitIdle();
        dispatcher.dispatch();
        awaitIdle();

        assertThat(granted).containsExactly(true, false, true);
    }

    /** The transaction of the claim rolled back: nothing was claimed, so no host stays held for it. */
    @Test
    void ifTheClaimFailsItGivesBackThePermitsItAskedFor() {
        dispatcher = dispatcher(10, 3, 1, request -> new HttpObservation.Response(200, Duration.ofMillis(5), 0));
        dispatcher.start();
        List<Boolean> granted = new CopyOnWriteArrayList<>();
        given(claimer.claim(anyInt(), any(HostAdmission.class)))
                .willAnswer(invocation -> {
                    HostAdmission admission = invocation.getArgument(1);
                    admission.tryAcquire(HOST);
                    throw new DataAccessResourceFailureException("Connection lost on commit");
                })
                .willAnswer(invocation -> {
                    HostAdmission admission = invocation.getArgument(1);
                    granted.add(admission.tryAcquire(HOST));
                    return new Claim(List.of(), 0);
                });

        assertThat(dispatcher.dispatch()).isZero();
        dispatcher.dispatch();

        assertThat(granted).containsExactly(true);
    }

    /** What the claim itself gives back (a monitor whose request it could not build) is free at once. */
    @Test
    void aPermitTheClaimGivesBackIsFreeAgain() {
        dispatcher = dispatcher(10, 3, 1, request -> {
            throw new AssertionError("No check runs here");
        });
        dispatcher.start();
        List<Boolean> granted = new CopyOnWriteArrayList<>();
        given(claimer.claim(anyInt(), any(HostAdmission.class))).willAnswer(invocation -> {
            HostAdmission admission = invocation.getArgument(1);
            granted.add(admission.tryAcquire(HOST));
            admission.release(HOST);
            granted.add(admission.tryAcquire(HOST));
            admission.release(HOST);
            return new Claim(List.of(), 0);
        });

        dispatcher.dispatch();
        dispatcher.dispatch();

        assertThat(granted).containsExactly(true, true, true, true);
    }

    @Test
    void countsTheMonitorsTheClaimDeferredFromZero() {
        dispatcher.start();
        assertThat(meters.get(EngineMetrics.CHECKS_DEFERRED).counter().count()).isZero();
        given(claimer.claim(anyInt(), any(HostAdmission.class))).willReturn(new Claim(List.of(), 4));

        dispatcher.dispatch();
        dispatcher.dispatch();

        assertThat(meters.get(EngineMetrics.CHECKS_DEFERRED).counter().count()).isEqualTo(8);
    }

    /** A claim that fails deferred nothing: it is rolled back with the rest. */
    @Test
    void doesNotCountDeferralsOfAClaimThatFailed() {
        dispatcher.start();
        given(claimer.claim(anyInt(), any(HostAdmission.class)))
                .willThrow(new DataAccessResourceFailureException("Connection refused"));

        dispatcher.dispatch();

        assertThat(meters.get(EngineMetrics.CHECKS_DEFERRED).counter().count()).isZero();
    }

    /** The claim of one check against {@link #HOST}, if the dispatcher grants its permit; what it granted, in order. */
    private List<Boolean> claimsOneCheckOf(String host) {
        List<Boolean> granted = new CopyOnWriteArrayList<>();
        given(claimer.claim(anyInt(), any(HostAdmission.class))).willAnswer(invocation -> {
            HostAdmission admission = invocation.getArgument(1);
            boolean permit = admission.tryAcquire(host);
            granted.add(permit);
            return permit ? new Claim(List.of(check(host)), 0) : new Claim(List.of(), 1);
        });
        return granted;
    }

    private static ClaimedCheck check(String host) {
        MonitorSnapshot monitor = new MonitorSnapshot(
                UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), "Payments API", MonitorSettings.DEFAULTS);
        ProbeRequest request = new ProbeRequest(
                URI.create("https://" + host + "/health"), ProbeMethod.GET, List.of(), Duration.ofSeconds(5), true);
        return new ClaimedCheck(monitor, request, Instant.now(), host);
    }

    private void awaitIdle() {
        await().atMost(Duration.ofSeconds(10)).until(() -> dispatcher.inFlight() == 0);
    }

    private static void awaitQuietly(CountDownLatch latch) {
        try {
            latch.await(10, TimeUnit.SECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
    }

    private CheckDispatcher dispatcher(int maxConcurrentChecks, int maxBatchSize) {
        return dispatcher(maxConcurrentChecks, maxBatchSize, maxConcurrentChecks, request -> {
            throw new AssertionError("No check runs here");
        });
    }

    private CheckDispatcher dispatcher(
            int maxConcurrentChecks, int maxBatchSize, int maxConcurrentPerHost, HttpMonitorClient client) {
        MonitoringEngineProperties properties = new MonitoringEngineProperties(
                true,
                Duration.ofSeconds(1),
                maxConcurrentChecks,
                maxBatchSize,
                5,
                Duration.ofMillis(200),
                Duration.ofSeconds(5),
                Duration.ofSeconds(5),
                maxConcurrentPerHost,
                Duration.ofSeconds(5),
                50,
                "OpsWatch-Test/0");
        return new CheckDispatcher(
                claimer, client, mock(CheckResultRecorder.class), properties, meters, Clock.systemUTC());
    }
}
