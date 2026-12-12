package io.github.ricardoord.opswatch.notification.application;

import io.github.ricardoord.opswatch.notification.application.RecipientConfirmations.Dispatch;
import io.github.ricardoord.opswatch.organization.OrganizationDirectory;
import io.github.ricardoord.opswatch.shared.mail.MailTransport;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.util.Optional;
import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Sends the confirmation email after the transaction that asked for it has committed (docs/architecture/events.md), with
 * the publication in the registry: if the application stops before this finishes, the next start runs it again.
 *
 * <p>The token is made here, when the email goes out, and only its hash is stored, by an {@code UPDATE} that applies to
 * a confirmation that is still pending, was asked for at the instant of the event, and is still referenced by the channel
 * of the event. Without a row there is nothing to send: a retried publication of a request that a later one replaced,
 * of an address that was confirmed or of a channel that is gone ends quietly. A retry of the current request makes a new
 * token and replaces the hash, so of the emails that may have gone out, only the last one works. Nothing goes out for an
 * organization that was deleted.
 *
 * <p>If the SMTP server does not take the message, the exception goes up and {@code EventPublicationRetryJob} runs the
 * listener again (at least once). {@code NOT_SUPPORTED} takes away the transaction that {@code @ApplicationModuleListener}
 * opens: sending is an SMTP exchange of seconds that must not hold a database connection; the hash is stored in its own
 * short transaction.
 *
 * <p>Renaming this class or its method leaves the pending publications without a listener: Spring Modulith marks them
 * {@code FAILED} on the next start. Complete or migrate them first.
 */
@Component
class RecipientConfirmationListener {

    private final RecipientConfirmations confirmations;
    private final OrganizationDirectory organizations;
    private final RecipientConfirmationEmails emails;
    private final UnsubscribeTokens unsubscribeTokens;
    private final MailTransport mail;

    RecipientConfirmationListener(
            RecipientConfirmations confirmations,
            OrganizationDirectory organizations,
            RecipientConfirmationEmails emails,
            UnsubscribeTokens unsubscribeTokens,
            MailTransport mail) {
        this.confirmations = confirmations;
        this.organizations = organizations;
        this.emails = emails;
        this.unsubscribeTokens = unsubscribeTokens;
        this.mail = mail;
    }

    @ApplicationModuleListener
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void on(RecipientConfirmationRequested event) {
        String token = OpaqueTokens.newValue(RecipientConfirmationEmails.TOKEN_PREFIX);
        Optional<Dispatch> dispatch = confirmations.attachToken(event, token);
        if (dispatch.isEmpty()) {
            return;
        }
        Dispatch confirmation = dispatch.get();
        Optional<String> organizationName = organizations.nameOf(confirmation.organizationId());
        if (organizationName.isEmpty()) {
            return;
        }
        mail.send(emails.confirmation(
                confirmation.address(),
                organizationName.get(),
                confirmation.channelName(),
                confirmation.expiresAt(),
                token,
                unsubscribeTokens.linkToken(event.confirmationId())));
    }
}
