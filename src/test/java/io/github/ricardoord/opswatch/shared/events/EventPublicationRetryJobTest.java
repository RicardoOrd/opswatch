package io.github.ricardoord.opswatch.shared.events;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.modulith.events.EventPublication;
import org.springframework.modulith.events.EventPublication.Status;
import org.springframework.modulith.events.FailedEventPublications;

/** The waits and the filter of the retry, with no database: what the job decides to resubmit, and when. */
class EventPublicationRetryJobTest {

    private static final Instant NOW = Instant.parse("2026-12-11T10:00:00Z");

    private final EventPublicationRetryProperties defaults = new EventPublicationRetryProperties(
            List.of(Duration.ofMinutes(1), Duration.ofMinutes(5), Duration.ofMinutes(30), Duration.ofHours(2)),
            5,
            500,
            Duration.ofMinutes(5));

    private final EventPublicationRetryJob job = new EventPublicationRetryJob(
            mock(FailedEventPublications.class), mock(DataSource.class), defaults, Clock.fixed(NOW, ZoneOffset.UTC));

    @Test
    void theDefaultsWaitOneFiveThirtyMinutesAndTwoHoursAndTryFiveTimesInAll() {
        EventPublicationRetryProperties bound = new Binder(new MapConfigurationPropertySource(Map.of()))
                .bindOrCreate("opswatch.events.retry", EventPublicationRetryProperties.class);

        assertThat(bound.backoff())
                .containsExactly(
                        Duration.ofMinutes(1), Duration.ofMinutes(5), Duration.ofMinutes(30), Duration.ofHours(2));
        assertThat(bound.maxAttempts()).isEqualTo(5);
        assertThat(bound.batchSize()).isEqualTo(500);
        assertThat(bound.staleAfter()).isEqualTo(Duration.ofMinutes(5));
    }

    @Test
    void theWaitGrowsWithTheAttemptsAndTheLastOneHolds() {
        assertThat(defaults.waitAfter(1)).isEqualTo(Duration.ofMinutes(1));
        assertThat(defaults.waitAfter(2)).isEqualTo(Duration.ofMinutes(5));
        assertThat(defaults.waitAfter(3)).isEqualTo(Duration.ofMinutes(30));
        assertThat(defaults.waitAfter(4)).isEqualTo(Duration.ofHours(2));
        assertThat(defaults.waitAfter(9)).isEqualTo(Duration.ofHours(2));
        // Nothing below one attempt is stored, but it must not fail
        assertThat(defaults.waitAfter(0)).isEqualTo(Duration.ofMinutes(1));
    }

    @Test
    void theBackoffIsBoundFromACommaSeparatedList() {
        EventPublicationRetryProperties bound = new Binder(new MapConfigurationPropertySource(
                        Map.of("opswatch.events.retry.backoff", "10s,2m", "opswatch.events.retry.max-attempts", "3")))
                .bindOrCreate("opswatch.events.retry", EventPublicationRetryProperties.class);

        assertThat(bound.backoff()).containsExactly(Duration.ofSeconds(10), Duration.ofMinutes(2));
        assertThat(bound.maxAttempts()).isEqualTo(3);
    }

    @Test
    void staleAfterIsBoundFromADuration() {
        EventPublicationRetryProperties bound = new Binder(
                        new MapConfigurationPropertySource(Map.of("opswatch.events.retry.stale-after", "90s")))
                .bindOrCreate("opswatch.events.retry", EventPublicationRetryProperties.class);

        assertThat(bound.staleAfter()).isEqualTo(Duration.ofSeconds(90));
    }

    @Test
    void rejectsNonsenseConfiguration() {
        Duration stale = Duration.ofMinutes(5);
        assertThatThrownBy(() -> new EventPublicationRetryProperties(List.of(), 5, 500, stale))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new EventPublicationRetryProperties(List.of(Duration.ZERO), 5, 500, stale))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new EventPublicationRetryProperties(List.of(Duration.ofMinutes(1)), 0, 500, stale))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new EventPublicationRetryProperties(List.of(Duration.ofMinutes(1)), 5, 0, stale))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void staleAfterMustBePositive() {
        List<Duration> backoff = List.of(Duration.ofMinutes(1));

        assertThatThrownBy(() -> new EventPublicationRetryProperties(backoff, 5, 500, Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("stale-after");
        assertThatThrownBy(() -> new EventPublicationRetryProperties(backoff, 5, 500, Duration.ofSeconds(-1)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("stale-after");
    }

    @Test
    void aFailedPublicationIsDueOnceItsWaitHasPassed() {
        // One attempt so far: it waits a minute from that attempt
        assertThat(job.isDue(publication(Status.FAILED, 1, NOW.minusSeconds(61)), NOW))
                .isTrue();
        assertThat(job.isDue(publication(Status.FAILED, 1, NOW.minusSeconds(60)), NOW))
                .isTrue();
        assertThat(job.isDue(publication(Status.FAILED, 1, NOW.minusSeconds(59)), NOW))
                .isFalse();
        // The second wait is longer
        assertThat(job.isDue(publication(Status.FAILED, 2, NOW.minus(Duration.ofMinutes(4))), NOW))
                .isFalse();
        assertThat(job.isDue(publication(Status.FAILED, 2, NOW.minus(Duration.ofMinutes(5))), NOW))
                .isTrue();
    }

    @Test
    void aPublicationThatIsNotFailedIsNeverDue() {
        Instant longAgo = NOW.minus(Duration.ofDays(30));

        for (Status status : List.of(Status.PUBLISHED, Status.PROCESSING, Status.RESUBMITTED, Status.COMPLETED)) {
            assertThat(job.isDue(publication(status, 1, longAgo), NOW))
                    .as(status.name())
                    .isFalse();
        }
    }

    @Test
    void aPublicationThatUsedItsAttemptsStaysForTheOperator() {
        Instant longAgo = NOW.minus(Duration.ofDays(30));

        assertThat(job.isDue(publication(Status.FAILED, 4, longAgo), NOW)).isTrue();
        assertThat(job.isDue(publication(Status.FAILED, 5, longAgo), NOW)).isFalse();
        assertThat(job.isDue(publication(Status.FAILED, 6, longAgo), NOW)).isFalse();
    }

    @Test
    void withoutARetryDateTheWaitStartsAtTheDateOfPublication() {
        EventPublication neverRetried = mock(EventPublication.class);
        when(neverRetried.getStatus()).thenReturn(Status.FAILED);
        when(neverRetried.getCompletionAttempts()).thenReturn(1);
        when(neverRetried.getLastResubmissionDate()).thenReturn(null);
        when(neverRetried.getPublicationDate()).thenReturn(NOW.minusSeconds(90));

        assertThat(job.isDue(neverRetried, NOW)).isTrue();
    }

    private static EventPublication publication(Status status, int attempts, Instant lastAttempt) {
        EventPublication publication = mock(EventPublication.class);
        when(publication.getStatus()).thenReturn(status);
        when(publication.getCompletionAttempts()).thenReturn(attempts);
        when(publication.getLastResubmissionDate()).thenReturn(lastAttempt);
        when(publication.getPublicationDate()).thenReturn(lastAttempt.minusSeconds(10));
        return publication;
    }
}
