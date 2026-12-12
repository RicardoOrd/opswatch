package io.github.ricardoord.opswatch.organization.application;

import io.github.ricardoord.opswatch.identity.UserDirectory;
import io.github.ricardoord.opswatch.identity.UserSummary;
import io.github.ricardoord.opswatch.organization.InvitationEmailRequested;
import io.github.ricardoord.opswatch.organization.domain.InvitationRepository;
import io.github.ricardoord.opswatch.organization.domain.InvitationRepository.Dispatch;
import io.github.ricardoord.opswatch.shared.mail.MailTransport;
import io.github.ricardoord.opswatch.shared.token.OpaqueTokens;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Sends the invitation email after the transaction that created or resent it has committed (docs/architecture/events.md),
 * with the publication in the registry: if the application stops before this finishes, the next start runs it again.
 *
 * <p>The token is made here, when the email goes out, and only its hash is stored, by an {@code UPDATE} that applies
 * to an invitation that is still pending, not expired and of an organization that is not deleted. Without a row there
 * is nothing to send: a retried publication that finds it accepted, revoked, expired or gone ends quietly. Each run
 * makes a new token and replaces the hash, so of the emails that may have gone out, only the last one works.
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
class InvitationEmailListener {

    private final InvitationRepository invitations;
    private final UserDirectory users;
    private final InvitationEmails emails;
    private final MailTransport mail;
    private final Clock clock;

    InvitationEmailListener(
            InvitationRepository invitations,
            UserDirectory users,
            InvitationEmails emails,
            MailTransport mail,
            Clock clock) {
        this.invitations = invitations;
        this.users = users;
        this.emails = emails;
        this.mail = mail;
        this.clock = clock;
    }

    @ApplicationModuleListener
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void on(InvitationEmailRequested event) {
        String token = OpaqueTokens.newValue(InvitationEmails.TOKEN_PREFIX);
        Optional<Dispatch> dispatch = invitations.attachToken(
                event.invitationId(),
                OpaqueTokens.sha256(token),
                clock.instant().truncatedTo(ChronoUnit.MICROS));
        if (dispatch.isEmpty()) {
            return;
        }
        Dispatch invitation = dispatch.get();
        Optional<UserSummary> inviter = users.findById(invitation.invitedBy());
        if (inviter.isEmpty()) {
            // The account was deleted, and the invitation went with it (ON DELETE CASCADE) or is about to
            return;
        }
        mail.send(emails.invitation(
                invitation.email(),
                inviter.get().displayName(),
                invitation.organizationName(),
                invitation.role(),
                invitation.expiresAt(),
                token));
    }
}
