package io.github.ricardoord.opswatch.monitoring.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import io.github.ricardoord.opswatch.monitoring.MonitorPaused;
import io.github.ricardoord.opswatch.monitoring.domain.MonitorRepository;
import io.github.ricardoord.opswatch.organization.AccountSuspensions;
import io.github.ricardoord.opswatch.organization.Suspensions;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

/** The decisions of the job that need no database: when it looks, what a failure does and what an overlap does. */
class SuspendedMonitorsJobTest {

    private static final UUID ACCOUNT = UUID.randomUUID();
    private static final UUID ORGANIZATION = UUID.randomUUID();

    private final AccountSuspensions suspensions = mock(AccountSuspensions.class);
    private final MonitorRepository monitors = mock(MonitorRepository.class);
    private final MonitorService service = mock(MonitorService.class);
    private final SuspendedMonitorsJob job = new SuspendedMonitorsJob(suspensions, monitors, service);

    @Test
    void withoutSuspensionsItDoesNotLookAtTheMonitors() {
        when(suspensions.current()).thenReturn(Suspensions.none());

        assertThat(job.pauseSuspended()).isZero();

        verifyNoInteractions(monitors, service);
    }

    @Test
    void theAccountsAndTheOrganizationsGoToTheQueryAsArrays() {
        when(suspensions.current()).thenReturn(new Suspensions(Set.of(ACCOUNT), Set.of(ORGANIZATION)));
        when(monitors.findScheduledIdsSuspendedBy(any(), any())).thenReturn(List.of());

        assertThat(job.pauseSuspended()).isZero();

        verify(monitors).findScheduledIdsSuspendedBy(new UUID[] {ACCOUNT}, new UUID[] {ORGANIZATION});
    }

    @Test
    void aPauseThatFailsDoesNotStopTheOthersAndIsNotCounted() {
        UUID failing = UUID.randomUUID();
        UUID first = UUID.randomUUID();
        UUID last = UUID.randomUUID();
        when(suspensions.current()).thenReturn(new Suspensions(Set.of(ACCOUNT), Set.of()));
        when(monitors.findScheduledIdsSuspendedBy(any(), any())).thenReturn(List.of(first, failing, last));
        when(service.pauseSuspended(first)).thenReturn(Optional.of(paused(first)));
        when(service.pauseSuspended(failing)).thenThrow(new IllegalStateException("boom"));
        when(service.pauseSuspended(last)).thenReturn(Optional.of(paused(last)));

        assertThat(job.pauseSuspended()).isEqualTo(2);

        verify(service).pauseSuspended(first);
        verify(service).pauseSuspended(failing);
        verify(service).pauseSuspended(last);
    }

    @Test
    void aMonitorAlreadyPausedByAnotherInstanceIsNotCounted() {
        UUID taken = UUID.randomUUID();
        when(suspensions.current()).thenReturn(new Suspensions(Set.of(ACCOUNT), Set.of()));
        when(monitors.findScheduledIdsSuspendedBy(any(), any())).thenReturn(List.of(taken));
        when(service.pauseSuspended(taken)).thenReturn(Optional.empty());

        assertThat(job.pauseSuspended()).isZero();
    }

    /** {@code fixedRate} may start a run before the previous one ended: the late one leaves without doing anything. */
    @Test
    @Timeout(30)
    void aRunThatStartsWhileAnotherIsInProgressDoesNothing() throws Exception {
        UUID slow = UUID.randomUUID();
        CountDownLatch pausing = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        when(suspensions.current()).thenReturn(new Suspensions(Set.of(ACCOUNT), Set.of()));
        when(monitors.findScheduledIdsSuspendedBy(any(), any())).thenReturn(List.of(slow));
        when(service.pauseSuspended(slow)).thenAnswer(invocation -> {
            pausing.countDown();
            assertThat(release.await(20, TimeUnit.SECONDS)).isTrue();
            return Optional.of(paused(slow));
        });

        CompletableFuture<Integer> first = CompletableFuture.supplyAsync(job::pauseSuspended);
        assertThat(pausing.await(20, TimeUnit.SECONDS)).isTrue();

        assertThat(job.pauseSuspended()).isZero();
        // The late run did not even look at what is suspended: the one in progress has it
        verify(suspensions).current();

        release.countDown();
        assertThat(first.get(20, TimeUnit.SECONDS)).isOne();
        // Once the run ends the next one goes ahead
        when(service.pauseSuspended(slow)).thenReturn(Optional.empty());
        assertThat(job.pauseSuspended()).isZero();
    }

    private static MonitorPaused paused(UUID monitor) {
        return new MonitorPaused(
                monitor,
                ORGANIZATION,
                UUID.randomUUID(),
                Instant.parse("2026-12-28T10:00:00Z"),
                null,
                MonitorPaused.Cause.ACCOUNT_DISABLED);
    }
}
