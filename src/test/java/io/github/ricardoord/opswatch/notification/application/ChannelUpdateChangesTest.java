package io.github.ricardoord.opswatch.notification.application;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.notification.ChannelUpdated.Field;
import io.github.ricardoord.opswatch.notification.domain.ChannelType;
import io.github.ricardoord.opswatch.notification.domain.NotificationChannel;
import io.github.ricardoord.opswatch.shared.time.MutableClock;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** What {@code ChannelService.update} tells the audit log changed: the fields whose value is another one now. */
class ChannelUpdateChangesTest {

    private final MutableClock clock = new MutableClock(Instant.parse("2026-12-12T10:00:00Z"));
    private final UUID project = UUID.randomUUID();

    @Test
    void nothingChangedIsAnEmptySet() {
        NotificationChannel channel = channel(ChannelType.EMAIL, null);
        ChannelService.Snapshot before = ChannelService.Snapshot.of(channel);

        channel.rename("On call", clock);
        channel.enable(true, clock);
        channel.limitTo(null, clock);

        assertThat(before.changesTo(channel, false)).isEmpty();
    }

    @Test
    void aRenameToTheSameNameIsNotAChangeEvenWithSurroundingSpaces() {
        NotificationChannel channel = channel(ChannelType.EMAIL, null);
        ChannelService.Snapshot before = ChannelService.Snapshot.of(channel);

        channel.rename("  On call ", clock);

        assertThat(before.changesTo(channel, false)).isEmpty();
    }

    @Test
    void eachFieldThatChangedIsNamed() {
        NotificationChannel channel = channel(ChannelType.EMAIL, null);
        ChannelService.Snapshot before = ChannelService.Snapshot.of(channel);

        channel.rename("Night shift", clock);
        assertThat(before.changesTo(channel, false)).containsExactly(Field.NAME);

        channel.enable(false, clock);
        assertThat(before.changesTo(channel, false)).containsExactly(Field.NAME, Field.ENABLED);

        channel.limitTo(project, clock);
        assertThat(before.changesTo(channel, false)).containsExactly(Field.NAME, Field.ENABLED, Field.PROJECT_ID);
    }

    @Test
    void goingBackToTheOriginalValueIsNotAChange() {
        NotificationChannel channel = channel(ChannelType.EMAIL, project);
        ChannelService.Snapshot before = ChannelService.Snapshot.of(channel);

        channel.limitTo(null, clock);
        channel.limitTo(project, clock);

        assertThat(before.changesTo(channel, false)).isEmpty();
    }

    @Test
    void aNewDestinationIsTheEmailOrTheWebhookFieldAccordingToTheType() {
        NotificationChannel email = channel(ChannelType.EMAIL, null);
        NotificationChannel webhook = channel(ChannelType.WEBHOOK, null);

        assertThat(ChannelService.Snapshot.of(email).changesTo(email, true)).isEqualTo(Set.of(Field.EMAIL));
        assertThat(ChannelService.Snapshot.of(webhook).changesTo(webhook, true)).isEqualTo(Set.of(Field.WEBHOOK));
    }

    private NotificationChannel channel(ChannelType type, UUID projectId) {
        return NotificationChannel.create(
                UUID.randomUUID(), UUID.randomUUID(), projectId, "On call", type, new byte[] {1}, clock);
    }
}
