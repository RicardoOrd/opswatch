package io.github.ricardoord.opswatch.notification.web;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.notification.application.ChannelConfig;
import io.github.ricardoord.opswatch.notification.application.ChannelView;
import io.github.ricardoord.opswatch.notification.domain.ChannelType;
import io.github.ricardoord.opswatch.notification.domain.NotificationChannel;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class ChannelResponseTest {

    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-11T12:00:00Z"), ZoneOffset.UTC);

    @Test
    void eachRecipientIsMaskedAndSaysWhetherNoticesGoToIt() {
        ChannelView view = emailChannel(
                List.of("oncall@example.com", "ana@charitylink.org", "luis@example.com"),
                Set.of("ana@charitylink.org"));

        ChannelResponse response = ChannelResponse.from(view);

        assertThat(response.email()).isNotNull();
        assertThat(response.email().recipients())
                .containsExactly(
                        new ChannelResponse.RecipientResponse("o***@example.com", false),
                        new ChannelResponse.RecipientResponse("a***@charitylink.org", true),
                        new ChannelResponse.RecipientResponse("l***@example.com", false));
        assertThat(response.webhook()).isNull();
    }

    @Test
    void anAddressThatIsDeliverableForAnotherChannelOnlyCountsIfThisOneListsIt() {
        ChannelView view = emailChannel(List.of("oncall@example.com"), Set.of("someone-else@example.com"));

        assertThat(ChannelResponse.from(view).email().recipients())
                .containsExactly(new ChannelResponse.RecipientResponse("o***@example.com", false));
    }

    private static ChannelView emailChannel(List<String> recipients, Set<String> deliverable) {
        NotificationChannel channel = NotificationChannel.create(
                UUID.randomUUID(), UUID.randomUUID(), null, "On call", ChannelType.EMAIL, new byte[] {1}, CLOCK);
        ReflectionTestUtils.setField(channel, "version", 0L);
        return new ChannelView(channel, new ChannelConfig.Email(recipients), false, deliverable);
    }
}
