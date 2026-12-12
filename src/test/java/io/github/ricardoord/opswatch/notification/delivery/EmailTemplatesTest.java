package io.github.ricardoord.opswatch.notification.delivery;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.ricardoord.opswatch.incident.IncidentSummary;
import io.github.ricardoord.opswatch.incident.Resolution;
import io.github.ricardoord.opswatch.notification.application.UnsubscribeLinks;
import io.github.ricardoord.opswatch.notification.domain.DeliveryEventType;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;

class EmailTemplatesTest {

    private static final Instant OPENED_AT = Instant.parse("2026-09-28T10:03:00Z");
    private static final UUID INCIDENT = UUID.fromString("01926b3a-0000-7000-8000-000000000001");

    private static final String LINK_TOKEN = "ous_" + "B".repeat(64);

    private final EmailTemplates templates = new EmailTemplates();

    @Test
    void theOpeningSaysWhichMonitorIsDownSinceWhenAndWhy() {
        EmailTemplates.EmailContent email =
                render(notice(DeliveryEventType.INCIDENT_OPENED, incident("Payments API", 503, null, null)));

        assertThat(email.subject()).isEqualTo("[OpsWatch] DOWN: Payments API");
        assertThat(email.text())
                .contains("DOWN: Payments API")
                .contains("Since:       2026-09-28 10:03:00 UTC")
                .contains("Cause:       UNEXPECTED_STATUS")
                .contains("HTTP status: 503")
                .contains("Incident:    " + INCIDENT)
                .contains("the channel On call");
        assertThat(email.html())
                .contains("<strong>Payments API</strong>")
                .contains("2026-09-28 10:03:00 UTC")
                .contains("<td>503</td>");
    }

    @Test
    void anOpeningWithoutAResponseHasNoHttpStatus() {
        EmailTemplates.EmailContent email =
                render(notice(DeliveryEventType.INCIDENT_OPENED, incident("Payments API", null, null, null)));

        assertThat(email.text()).doesNotContain("HTTP status");
        assertThat(email.html()).doesNotContain("HTTP status");
    }

    @Test
    void theResolutionSaysWhyAndHowLongItLasted() {
        EmailTemplates.EmailContent email = render(notice(
                DeliveryEventType.INCIDENT_RESOLVED,
                incident("Payments API", 503, OPENED_AT.plusSeconds(603), Resolution.MONITOR_PAUSED)));

        assertThat(email.subject()).isEqualTo("[OpsWatch] RESOLVED: Payments API");
        assertThat(email.text())
                .contains("Resolved because the monitor was paused.")
                .contains("Resolved at: 2026-09-28 10:13:03 UTC")
                .contains("Duration:    10 min 3 s");
        assertThat(email.html()).contains("the monitor was paused").contains("10 min 3 s");
    }

    @Test
    void theTestNamesTheChannel() {
        EmailTemplates.EmailContent email = render(notice(DeliveryEventType.TEST, null));

        assertThat(email.subject()).isEqualTo("[OpsWatch] Test notification: On call");
        assertThat(email.text()).contains("test the channel On call");
        assertThat(email.html()).contains("<strong>On call</strong>");
    }

    /** T-34: a monitor name is typed by a user, and a subject is a header. */
    @Test
    void aMonitorNameWithHtmlAndLineBreaksIsEscapedInTheBodyAndKeptOnOneLineInTheSubject() {
        String name = "<img src=x onerror=alert(1)>\r\nBcc: victim@example.com";

        EmailTemplates.EmailContent email =
                render(notice(DeliveryEventType.INCIDENT_OPENED, incident(name, null, null, null)));

        assertThat(email.subject())
                .isEqualTo("[OpsWatch] DOWN: <img src=x onerror=alert(1)> Bcc: victim@example.com")
                .doesNotContain("\r")
                .doesNotContain("\n");
        assertThat(email.html()).doesNotContain("<img").contains("&lt;img src=x onerror=alert(1)&gt;");
    }

    /** The footer is the one of the confirmation email: the same words for the same thing (OW-049). */
    @ParameterizedTest
    @EnumSource(DeliveryEventType.class)
    void everyNoticeEndsWithTheOptOutFooterWithoutALinkWhenThereIsNoWebClient(DeliveryEventType type) {
        IncidentSummary incident = type == DeliveryEventType.TEST ? null : incident("Payments API", 503, null, null);
        Notice notice = type == DeliveryEventType.INCIDENT_RESOLVED
                ? notice(type, incident("Payments API", 503, OPENED_AT.plusSeconds(60), Resolution.AUTO_RECOVERED))
                : notice(type, incident);

        EmailTemplates.EmailContent email = render(notice);

        assertThat(email.text())
                .contains("To stop every email that OpsWatch sends to this address for this organization")
                .contains("notices, tests and requests to confirm")
                .contains(LINK_TOKEN)
                .contains("POST /api/v1/notification-recipients/unsubscribe")
                .contains("POST /api/v1/notification-recipients/resubscribe")
                .doesNotContain("http");
        // Once as the token and once in the example of the request body
        assertThat(email.text().split(LINK_TOKEN, -1)).hasSize(3);
        assertThat(email.html())
                .contains(LINK_TOKEN)
                .contains("POST /api/v1/notification-recipients/unsubscribe")
                .contains("POST /api/v1/notification-recipients/resubscribe")
                .doesNotContain("<a ")
                .doesNotContain("href=\"http");
    }

    @Test
    void withAWebClientTheFooterLinksToItWithTheTokenInTheFragmentOnly() {
        String url = "https://opswatch.example.com/notification-recipients/unsubscribe#token=" + LINK_TOKEN;

        EmailTemplates.EmailContent email =
                templates.render(notice(DeliveryEventType.TEST, null), new UnsubscribeLinks.Footer(LINK_TOKEN, url));

        assertThat(email.text()).contains(url).contains("or with the same link");
        assertThat(email.html()).contains("href=\"" + url + "\"").contains("or with the");
        assertThat(email.text().replace(url, "")).doesNotContain("?token").doesNotContain("/" + LINK_TOKEN);
        assertThat(email.html().replace(url, "")).doesNotContain("?token").doesNotContain("/" + LINK_TOKEN);
    }

    /** T-34: the footer writes the token and the link with th:text and th:href, which escape them. */
    @Test
    void theFooterValuesAreEscapedInTheHtml() {
        String url = "https://opswatch.example.com/x#token=\"><script>alert(1)</script>";

        EmailTemplates.EmailContent email = templates.render(
                notice(DeliveryEventType.TEST, null), new UnsubscribeLinks.Footer("<img src=x onerror=alert(1)>", url));

        assertThat(email.html()).doesNotContain("<img").doesNotContain("<script>");
        assertThat(email.html()).contains("&lt;img src=x onerror=alert(1)&gt;");
    }

    @ParameterizedTest
    @CsvSource({"0, 0 s", "45, 45 s", "603, 10 min 3 s", "7500, 2 h 5 min", "273600, 3 d 4 h"})
    void durationsShowTheTwoLargestUnits(long seconds, String expected) {
        assertThat(EmailTemplates.duration(Duration.ofSeconds(seconds))).isEqualTo(expected);
    }

    private EmailTemplates.EmailContent render(Notice notice) {
        return templates.render(notice, new UnsubscribeLinks.Footer(LINK_TOKEN, null));
    }

    private static Notice notice(DeliveryEventType type, @Nullable IncidentSummary incident) {
        return new Notice(UUID.randomUUID(), type, OPENED_AT, "On call", incident);
    }

    private static IncidentSummary incident(
            String monitorName,
            @Nullable Integer httpStatus,
            @Nullable Instant resolvedAt,
            @Nullable Resolution resolution) {
        return new IncidentSummary(
                INCIDENT,
                UUID.randomUUID(),
                UUID.randomUUID(),
                UUID.randomUUID(),
                monitorName,
                resolvedAt == null ? "OPEN" : "RESOLVED",
                "UNEXPECTED_STATUS",
                httpStatus,
                OPENED_AT,
                resolvedAt,
                resolution);
    }
}
